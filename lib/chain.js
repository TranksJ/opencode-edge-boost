// opencode-edge-boost / 全链路延迟体检
// 一次点按，把「本机 → 边缘 IP → Cloudflare 边缘」逐段拆开计时；
// 全检额外通过 DSH 的模型路由发 1 条极小请求，量首 token 与总耗时。
// 快检不带密钥、不消耗 token；全检只在用户点按时发一次约 8 token 的请求。
import https from 'node:https'
import tls from 'node:tls'

const LIMIT = { dial: 8000, trace: 6000 }

function now() { return Number(process.hrtime.bigint()) / 1e6 }

export function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function coloOf(headers) {
  const ray = String((headers && headers['cf-ray']) || '')
  return ray.includes('-') ? ray.split('-').pop().toUpperCase() : ''
}

function makeAgent(ip, host, onStage, onSocket) {
  const agent = new https.Agent({ keepAlive: false, maxSockets: 1 })
  agent.createConnection = (opts, cb) => {
    const socket = tls.connect({
      host,
      port: 443,
      servername: host,
      rejectUnauthorized: true,
      lookup: (hostname, options, done) => {
        if (typeof options === 'function') { done = options; options = {} }
        if (options && options.all) done(null, [{ address: ip, family: 4 }])
        else done(null, ip, 4)
      },
    })
    onSocket?.(socket)
    socket.once('connect', () => onStage('tcp', now()))
    socket.once('secureConnect', () => onStage('tls', now()))
    socket.setTimeout(LIMIT.dial, () => {
      const err = new Error('dial-timeout')
      err.code = 'dial-timeout'
      try { socket.destroy(err) } catch {}
    })
    cb(null, socket)
  }
  return agent
}

function requestOnce(agent, host, path, timeoutMs, startedAt) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve({ ...value, totalMs: Math.round(now() - startedAt) })
    }
    let req
    let remoteAddress = ''
    try {
      req = https.request({
        hostname: host,
        port: 443,
        method: 'GET',
        path,
        agent,
        headers: { host, 'user-agent': 'dsh/opencode-edge-boost', accept: '*/*' },
      }, (res) => {
        const headersMs = Math.round(now() - startedAt)
        remoteAddress = res.socket?.remoteAddress || remoteAddress
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => finish({
          ok: res.statusCode >= 200 && res.statusCode < 400,
          status: res.statusCode,
          headers: res.headers,
          headersMs,
          remoteAddress,
          body: Buffer.concat(chunks).toString('utf8').slice(0, 512),
        }))
        res.on('error', (e) => finish({ ok: false, status: res.statusCode, headersMs, remoteAddress, err: e.code || 'stream-error' }))
      })
    } catch (e) {
      return finish({ ok: false, err: e.code || 'request-error' })
    }
    req.setTimeout(timeoutMs, () => { try { req.destroy(new Error('timeout')) } catch {} })
    req.on('error', (e) => finish({ ok: false, remoteAddress: remoteAddress || req.socket?.remoteAddress || '', err: e.code || (String(e.message) === 'timeout' ? 'timeout' : 'request-error') }))
    req.end()
  })
}

async function runLane(key, ip, host) {
  const lane = {
    key, ip, host, ok: false, firstByteMs: null, colo: '',
    remoteAddress: '', remoteMatchesPin: null,
    stages: { tcp: null, tls: null }, err: '', status: 0,
  }
  if (!ip) { lane.err = 'no-ip'; return lane }
  const t0 = now()
  let tcpAt = null
  let tlsAt = null
  let socketRemote = ''
  let stageDone = false
  const onStage = (kind, at) => {
    if (stageDone) return
    if (kind === 'tcp') tcpAt = at
    if (kind === 'tls') {
      tlsAt = at
      stageDone = true
      lane.stages.tcp = Math.round((tcpAt == null ? at : tcpAt) - t0)
      lane.stages.tls = Math.round(at - (tcpAt == null ? at : tcpAt))
    }
  }
  const agent = makeAgent(ip, host, onStage, (socket) => {
    socket.once('connect', () => { socketRemote = socket.remoteAddress || socketRemote })
    socket.once('secureConnect', () => { socketRemote = socket.remoteAddress || socketRemote })
  })
  try {
    const trace = await requestOnce(agent, host, '/cdn-cgi/trace', LIMIT.trace, t0)
    lane.status = trace.status || 0
    lane.colo = coloOf(trace.headers)
    lane.remoteAddress = trace.remoteAddress || socketRemote || ''
    lane.remoteMatchesPin = lane.remoteAddress ? lane.remoteAddress === ip : null
    if (trace.ok) {
      lane.ok = true
      lane.firstByteMs = trace.headersMs
    } else {
      lane.err = trace.err || trace.status || 'failed'
    }
    lane.trace = { ok: trace.ok, status: trace.status || 0, headersMs: trace.headersMs ?? null }
  } catch (e) {
    lane.err = String((e && e.code) || (e && e.message) || e)
  } finally {
    try { agent.destroy() } catch {}
  }
  if (!lane.ok && lane.stages.tcp == null) {
    lane.stages.tcp = null
    lane.stages.tls = null
  }
  return lane
}

function diagnose({ pinnedIp, pinnedLane, defaultLane, headlineMs, model }) {
  const pOk = !!(pinnedLane && pinnedLane.ok)
  const dOk = !!(defaultLane && defaultLane.ok)
  const pinnedMs = pinnedLane && pinnedLane.ok ? pinnedLane.firstByteMs : null
  const defaultMs = defaultLane && defaultLane.ok ? defaultLane.firstByteMs : null
  if (!pinnedIp) {
    return { kind: 'no-pin', tone: 'muted', pinnedMs: null, defaultMs }
  }
  if (!pOk && dOk) {
    return { kind: 'pinned-down', tone: 'bad', pinnedMs: null, defaultMs, err: pinnedLane && pinnedLane.err }
  }
  if (!pOk && !dOk) {
    return { kind: 'all-down', tone: 'bad', pinnedMs: null, defaultMs: null, err: (pinnedLane && pinnedLane.err) || (defaultLane && defaultLane.err) }
  }
  if (pOk && defaultLane && dOk && pinnedMs > defaultMs * 1.6) {
    return { kind: 'pinned-slower', tone: 'warn', pinnedMs, defaultMs }
  }
  if (model && !model.ok) {
    return { kind: 'model-failed', tone: 'bad', pinnedMs, defaultMs, err: model.error }
  }
  if (model && model.ttftMs != null && model.ttftMs > 5000) {
    return { kind: 'model-slow', tone: 'warn', pinnedMs, defaultMs, ttftMs: model.ttftMs }
  }
  if (headlineMs != null && headlineMs > 1500) {
    return { kind: 'link-slow', tone: 'warn', pinnedMs, defaultMs }
  }
  return { kind: 'ok', tone: 'good', pinnedMs, defaultMs }
}

/**
 * @param {object} opts
 * @param {string} opts.host
 * @param {string} opts.pinnedIp 当前固定的 IP（空表示未固定）
 * @param {string} opts.defaultIp 系统 DNS 解析出的对比 IP（空表示没有可对比的）
 * @param {boolean} opts.full 是否额外测模型首 token
 * @param {() => Promise<object|null>} [opts.measureModel]
 */
export async function runChain({ host, pinnedIp = '', defaultIp = '', full = false, measureModel } = {}) {
  const epoch = Date.now()
  const fallbackIp = defaultIp && defaultIp !== pinnedIp ? defaultIp : ''
  // 两条 lane 独立，可并行测量；wall time 由较慢的一条决定，而不是相加。
  const [pinnedLane, defaultLane] = await Promise.all([
    pinnedIp ? runLane('pinned', pinnedIp, host) : Promise.resolve(null),
    fallbackIp ? runLane('default', fallbackIp, host) : Promise.resolve(null),
  ])
  const lanes = []
  if (pinnedLane) lanes.push(pinnedLane)
  if (defaultLane) lanes.push(defaultLane)
  const mainLane = (pinnedLane && pinnedLane.ok) ? pinnedLane : (defaultLane || pinnedLane || null)
  const headlineMs = mainLane && mainLane.ok ? mainLane.firstByteMs : null

  let model = null
  if (full && typeof measureModel === 'function') {
    try {
      model = await measureModel()
    } catch (e) {
      model = { ok: false, error: String((e && e.code) || (e && e.message) || e) }
    }
  }
  const diagnosis = diagnose({ pinnedIp, pinnedLane, defaultLane, headlineMs, model })
  return {
    mode: full ? 'full' : 'quick',
    at: stamp(),
    epoch,
    host,
    pinnedIp: pinnedIp || '',
    defaultIp: fallbackIp,
    lanes,
    mainKey: mainLane ? mainLane.key : '',
    headlineMs,
    model,
    diagnosis,
    tone: diagnosis.tone,
  }
}

export function chainSegments(result) {
  if (!result || !result.lanes) return []
  const main = result.lanes.find((lane) => lane.key === result.mainKey) || result.lanes[0]
  if (!main || !main.ok) return []
  const out = []
  if (main.stages.tcp != null) out.push({ key: 'tcp', ms: main.stages.tcp })
  if (main.stages.tls != null) out.push({ key: 'tls', ms: main.stages.tls })
  if (main.firstByteMs != null) {
    const rest = Math.max(0, main.firstByteMs - (main.stages.tcp || 0) - (main.stages.tls || 0))
    out.push({ key: 'edge', ms: rest })
  }
  return out
}
