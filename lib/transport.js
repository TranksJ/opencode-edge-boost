// opencode-edge-boost / 单连接 TLS/HTTP 传输与分段计时
//
// 与旧 probe.js 的 requestViaIp 不同：
//  - 使用 keep-alive agent，trace 验证建立的那条 TLS 连接可直接复用做小静态端点采样；
//  - 记录 connect / secureConnect / headers 三个时刻，TCP、TLS、TTFB 分开；
//  - 明确汇报实际 remoteAddress，错误按 timeout/TLS/网络分类，便于分层淘汰。
import net from 'node:net'
import tls from 'node:tls'
import https from 'node:https'
import { validateTraceResponse, isStaticResponse } from './probe.js'
import { quantile, roundMs } from './stats.js'

const nowMs = () => Number(process.hrtime.bigint()) / 1e6

export function classifyNetError(error) {
  const code = String(error?.code || error?.message || error || '')
  if (/timeout|ETIMEDOUT/i.test(code)) return 'timeout'
  if (/CERT|TLS|SSL|SELF_SIGNED|ALTNAME|ERR_TLS/i.test(code)) return 'tls-error'
  if (/ECONNREFUSED/i.test(code)) return 'tcp-refused'
  if (/ENOTFOUND|EAI_AGAIN/i.test(code)) return 'dns-error'
  if (/ECONNRESET|EPIPE|ECONNABORTED/i.test(code)) return 'reset'
  return code.slice(0, 48) || 'error'
}

/** 阶段 1：TCP 建连快筛；只回报连通性与耗时，不做 TLS。 */
export function tcpProbe(ip, { port = 443, timeout = 800 } = {}) {
  return new Promise((resolve) => {
    const started = nowMs()
    let settled = false
    let socket = null
    let timer = null
    const finish = (ok, error = '') => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      try { socket?.destroy() } catch {}
      resolve({ ok, tcpMs: ok ? Math.round(nowMs() - started) : null, error })
    }
    timer = setTimeout(() => finish(false, 'timeout'), Math.max(50, timeout))
    try {
      socket = net.connect({ host: ip, port })
      socket.once('connect', () => finish(true))
      socket.once('timeout', () => finish(false, 'timeout'))
      socket.once('error', (e) => finish(false, classifyNetError(e)))
      socket.once('close', () => finish(false, 'closed'))
    } catch (e) {
      finish(false, classifyNetError(e))
    }
  })
}

function makePinnedAgent(ip, host, { keepAlive = true } = {}) {
  const state = {
    connections: 0,
    last: null,
    tcpMs: null,
    tlsMs: null,
    remoteAddress: '',
  }
  const agent = new https.Agent({ keepAlive, maxSockets: 1 })
  agent.createConnection = (opts, callback) => {
    const conn = { startedAt: nowMs(), tcpAt: null, tlsAt: null, remoteAddress: '', error: '' }
    state.connections++
    state.last = conn
    const socket = tls.connect({ host: ip, port: 443, servername: host, rejectUnauthorized: true })
    socket.once('connect', () => {
      conn.tcpAt = nowMs()
      conn.remoteAddress = socket.remoteAddress || ''
      state.remoteAddress = conn.remoteAddress
    })
    socket.once('secureConnect', () => {
      conn.tlsAt = nowMs()
      conn.remoteAddress = socket.remoteAddress || ''
      state.remoteAddress = conn.remoteAddress
    })
    socket.once('error', (error) => { conn.error = classifyNetError(error) })
    callback(null, socket)
  }
  const close = () => {
    try { agent.destroy() } catch {}
  }
  return { agent, state, close }
}

function connTimings(link, startedAt, headersAt) {
  const conn = link.state.last || {}
  const tcpMs = conn.tcpAt != null ? roundMs(conn.tcpAt - conn.startedAt) : null
  const tlsMs = conn.tcpAt != null && conn.tlsAt != null ? roundMs(conn.tlsAt - conn.tcpAt) : null
  const tlsAt = conn.tlsAt ?? conn.tcpAt ?? startedAt
  return {
    tcpMs,
    tlsMs,
    ttfbMs: roundMs(headersAt - startedAt),
    edgeMs: roundMs(headersAt - tlsAt),
  }
}

/**
 * 阶段 2：一次冷连接上的 TLS + HTTP `/cdn-cgi/trace`。
 * keepAlive=true 时成功连接会保留在 link 中，供阶段 3 复用；调用方负责 close()。
 * 返回的 ok 仅在严格 trace 校验通过时为 true；HTTP 200 但 body 不对也会被淘汰。
 */
export function traceProbe(ip, { host, path = '/cdn-cgi/trace', timeout = 3200, keepAlive = true, signal } = {}) {
  return new Promise((resolve) => {
    const startedAt = nowMs()
    const link = makePinnedAgent(ip, host, { keepAlive })
    let settled = false
    let req = null
    let timer = null
    let onAbort = null
    const finish = (value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (onAbort && signal) signal.removeEventListener('abort', onAbort)
      const fail = !value.ok
      if (fail) link.close()
      resolve({ ip, ...value, ...(value.ok && keepAlive ? { link } : {}) })
    }
    onAbort = () => {
      try { req?.destroy(new Error('aborted')) } catch {}
      finish({ ok: false, err: 'aborted', aborted: true, stage: 'trace' })
    }
    if (signal) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    timer = setTimeout(() => {
      try { req?.destroy(new Error('timeout')) } catch {}
      finish({ ok: false, err: 'timeout', stage: 'trace' })
    }, Math.max(100, timeout))
    try {
      req = https.request({
        hostname: host,
        port: 443,
        path,
        method: 'GET',
        agent: link.agent,
        headers: {
          host,
          'user-agent': 'dsh/opencode-edge-boost',
          accept: '*/*',
          'accept-encoding': 'identity',
          connection: 'keep-alive',
        },
      }, (res) => {
        const headersAt = nowMs()
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8')
          const trace = validateTraceResponse({ status: res.statusCode, raw, headers: res.headers }, host)
          const remoteAddress = res.socket?.remoteAddress || link.state.remoteAddress || ''
          const timings = connTimings(link, startedAt, headersAt)
          const cfRay = String(res.headers['cf-ray'] || '')
          finish({
            ok: trace.ok,
            stage: 'trace',
            status: res.statusCode,
            traceOk: trace.ok,
            traceReason: trace.reason,
            colo: trace.colo,
            fields: trace.fields,
            rawPreview: raw.slice(0, 512),
            cfRay,
            remoteAddress,
            remoteMatchesPin: remoteAddress === ip,
            ...timings,
            totalMs: roundMs(nowMs() - startedAt),
            err: trace.ok ? '' : trace.reason,
          })
        })
        res.on('error', (e) => finish({ ok: false, err: classifyNetError(e), stage: 'trace' }))
      })
      req.setTimeout(Math.max(100, timeout), () => { try { req.destroy(new Error('timeout')) } catch {} })
      req.on('error', (e) => {
        const err = classifyNetError(e)
        finish({ ok: false, err, stage: 'trace', status: 0 })
      })
      req.end()
    } catch (e) {
      finish({ ok: false, err: classifyNetError(e), stage: 'trace' })
    }
  })
}

/**
 * 阶段 3：复用阶段 2 的 keep-alive 连接，顺序请求小静态端点，测 warm TTFB。
 * 第一发不单独预热（trace 已经预热过连接）；若连接被服务端关闭会透明重连并在
 * connections 里体现。至少 2 个成功样本才算 staticOk；每发请求都有硬超时。
 */
export function staticSamples(link, { ip, host, path = '/robots.txt', samples = 5, timeout = 3000, deadline } = {}) {
  return new Promise((resolve) => {
    const results = []
    const total = Math.max(1, Math.min(9, Math.floor(Number(samples) || 1)))
    const minValid = Math.min(2, total)
    const stageDeadline = Number.isFinite(Number(deadline)) ? Number(deadline) : Number.POSITIVE_INFINITY
    let index = 0
    let settled = false
    let requestTimer = null
    const startedAt = nowMs()
    const finish = (extra = {}) => {
      if (settled) return
      settled = true
      if (requestTimer) clearTimeout(requestTimer)
      const valid = results.filter((item) => item.ok)
      const ttfb = valid.map((item) => item.ttfbMs).filter(Number.isFinite)
      const p50 = ttfb.length ? roundMs(quantile(ttfb, 0.5)) : null
      const p90 = ttfb.length ? roundMs(quantile(ttfb, 0.9)) : null
      const firstErr = results.find((item) => !item.ok)
      resolve({
        ip,
        path,
        samples: results,
        validSamples: valid.length,
        staticOk: valid.length >= minValid,
        p50Ms: p50,
        p90Ms: p90,
        connections: link?.state?.connections ?? 0,
        tcpMs: link?.state?.last?.tcpAt != null ? roundMs(link.state.last.tcpAt - link.state.last.startedAt) : null,
        tlsMs: link?.state?.last?.tcpAt != null && link?.state?.last?.tlsAt != null ? roundMs(link.state.last.tlsAt - link.state.last.tcpAt) : null,
        error: valid.length >= minValid ? '' : (firstErr ? (firstErr.err || `http-${firstErr.status || 0}`) : 'insufficient-samples'),
        deadlineHit: nowMs() >= stageDeadline,
        wallMs: roundMs(nowMs() - startedAt),
        ...extra,
      })
    }
    const next = () => {
      if (settled) return
      if (nowMs() >= stageDeadline) return finish()
      if (index >= total) return finish()
      const i = index++
      const requestStart = nowMs()
      const requestTimeout = Math.max(80, Math.min(timeout, stageDeadline - requestStart))
      let requestDone = false
      let req
      const complete = (item) => {
        if (requestDone || settled) return
        requestDone = true
        if (requestTimer) { clearTimeout(requestTimer); requestTimer = null }
        results.push(item)
        next()
      }
      try {
        req = https.request({
          hostname: host,
          port: 443,
          path,
          method: 'GET',
          agent: link.agent,
          headers: {
            host,
            'user-agent': 'dsh/opencode-edge-boost',
            accept: '*/*',
            'accept-encoding': 'identity',
            connection: 'keep-alive',
          },
        }, (res) => {
          const headersAt = nowMs()
          const chunks = []
          res.on('data', (chunk) => chunks.push(chunk))
          res.on('end', () => {
            if (requestDone || settled) return
            const raw = Buffer.concat(chunks).toString('utf8')
            const verdict = isStaticResponse({ status: res.statusCode, raw, headers: res.headers }, host)
            const remoteAddress = res.socket?.remoteAddress || link.state.remoteAddress || ''
            complete({
              index: i + 1,
              ok: verdict.ok,
              status: res.statusCode,
              reason: verdict.reason,
              ttfbMs: roundMs(headersAt - requestStart),
              totalMs: roundMs(nowMs() - requestStart),
              bytes: Buffer.byteLength(raw),
              cfRay: String(res.headers['cf-ray'] || ''),
              server: String(res.headers.server || ''),
              remoteAddress,
              remoteMatchesPin: remoteAddress === ip,
            })
          })
          res.on('error', (e) => {
            complete({ index: i + 1, ok: false, err: classifyNetError(e), ttfbMs: null })
          })
        })
        req.setTimeout(requestTimeout, () => { try { req.destroy(new Error('timeout')) } catch {} })
        req.on('error', (e) => {
          complete({ index: i + 1, ok: false, err: classifyNetError(e), ttfbMs: null })
        })
        requestTimer = setTimeout(() => {
          try { req.destroy(new Error('timeout')) } catch {}
        }, requestTimeout + 100)
        requestTimer.unref?.()
        req.end()
      } catch (e) {
        complete({ index: i + 1, ok: false, err: classifyNetError(e), ttfbMs: null })
      }
    }
    try {
      next()
    } catch (e) {
      finish({ error: classifyNetError(e), staticOk: false })
    }
  })
}

export { makePinnedAgent }
