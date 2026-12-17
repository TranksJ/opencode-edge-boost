// opencode-edge-boost / 生效诊断（R6）
//
// 三个独立证据源：
//   1. resolver hook 命中计数（lib/resolver.js）；
//   2. 主动验证：通过正常解析路径（不是直连 IP）发一条真实 HTTPS /cdn-cgi/trace，
//      记录实际 socket.remoteAddress 与 pin 比对；
//   3. 被动观测：订阅 undici diagnostics channel，记录真实 opencode.ai 请求
//      （包括 DSH 模型请求）的 socket.remoteAddress。
// 代理环境变量 / ProxyAgent dispatcher / 系统解析非 CF 地址会作为绕过线索提示。
// 本模块只读取/记录连接元数据，不读取请求正文、不读取或保存任何 API key。
import https from 'node:https'
import diagnosticsChannel from 'node:diagnostics_channel'
import { validateTraceResponse } from './probe.js'
import { statsSnapshot } from './resolver.js'

// 旧 keep-alive 连接可能在切换后继续被复用几分钟；只有最后一次观测到旧连接
// 仍在宽限期内时，才把固定判为「部分生效/正在切换」，否则历史计数会让界面永久卡住。
export const STALE_KEEPALIVE_GRACE_MS = 5 * 60 * 1000

export const DIAG_DEFAULTS = Object.freeze({
  pin: '',
  host: 'opencode.ai',
  verify: null,
  passive: {
    attempts: 0,
    matches: 0,
    mismatches: 0,
    staleKeepAlive: 0,
    unknown: 0,
    modelRequests: 0,
    lastRemoteAddress: '',
    lastPath: '',
    lastAt: 0,
    lastStaleAt: 0,
  },
  previousPin: '',
  switchedAt: 0,
  proxy: null,
  systemNonCf: [],
  updatedAt: 0,
})

export function createDiagState(host = 'opencode.ai') {
  return {
    pin: '',
    host,
    // v2: connections to the previous pin are always classified as old keep-alive
    // (not bypass) while that pin is still the only previous one. Older states are
    // re-counted from zero once after upgrade (see normalizeDiag).
    semantics: 2,
    verify: null,
    passive: { ...DIAG_DEFAULTS.passive },
    previousPin: '',
    switchedAt: 0,
    proxy: null,
    systemNonCf: [],
    updatedAt: 0,
  }
}

function finite(value) {
  return value != null && Number.isFinite(Number(value)) ? Number(value) : null
}

export function normalizeDiag(raw, _settings, now = Date.now()) {
  const out = createDiagState()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  out.host = typeof raw.host === 'string' && raw.host ? raw.host.slice(0, 80) : 'opencode.ai'
  out.pin = typeof raw.pin === 'string' ? raw.pin : ''
  out.previousPin = typeof raw.previousPin === 'string' ? raw.previousPin : ''
  out.switchedAt = finite(raw.switchedAt) || 0
  out.updatedAt = finite(raw.updatedAt) || now
  if (raw.passive && typeof raw.passive === 'object') {
    for (const key of ['attempts', 'matches', 'mismatches', 'staleKeepAlive', 'unknown', 'modelRequests', 'lastAt', 'lastStaleAt']) {
      const value = Math.floor(Number(raw.passive[key]))
      if (Number.isFinite(value) && value >= 0) out.passive[key] = value
    }
    for (const key of ['lastRemoteAddress', 'lastPath']) {
      if (typeof raw.passive[key] === 'string') out.passive[key] = raw.passive[key].slice(0, 120)
    }
    // 旧状态没有 lastStaleAt：用最后观测时间兜底；超过宽限期后自动恢复为完全生效。
    if (out.passive.staleKeepAlive > 0 && !out.passive.lastStaleAt) out.passive.lastStaleAt = out.passive.lastAt
  }
  if (raw.verify && typeof raw.verify === 'object' && !Array.isArray(raw.verify)) {
    const v = raw.verify
    out.verify = {
      pin: String(v.pin || ''),
      at: finite(v.at) || 0,
      ok: v.ok === true ? true : v.ok === false ? false : null,
      traceOk: v.traceOk === true,
      status: finite(v.status) || 0,
      remoteAddress: String(v.remoteAddress || ''),
      remoteMatchesPin: v.remoteMatchesPin === true ? true : v.remoteMatchesPin === false ? false : null,
      colo: String(v.colo || '').slice(0, 8),
      traceReason: String(v.traceReason || '').slice(0, 48),
      error: String(v.error || '').slice(0, 80),
      hookHits: finite(v.hookHits),
      hookLookups: finite(v.hookLookups),
      tcpMs: finite(v.tcpMs),
      tlsMs: finite(v.tlsMs),
      ttfbMs: finite(v.ttfbMs),
      ms: finite(v.ms),
    }
  }
  if (raw.proxy && typeof raw.proxy === 'object') {
    out.proxy = {
      applies: raw.proxy.applies === true,
      keys: Array.isArray(raw.proxy.keys) ? raw.proxy.keys.map((k) => String(k).slice(0, 32)).slice(0, 8) : [],
      env: raw.proxy.env && typeof raw.proxy.env === 'object' ? raw.proxy.env : {},
      dispatcher: String(raw.proxy.dispatcher || '').slice(0, 80),
      noProxy: String(raw.proxy.noProxy || '').slice(0, 160),
    }
  }
  if (Array.isArray(raw.systemNonCf)) {
    out.systemNonCf = raw.systemNonCf
      .filter((item) => item && typeof item === 'object' && item.ip)
      .slice(0, 8)
      .map((item) => ({ ip: String(item.ip).slice(0, 64), source: String(item.source || '').slice(0, 32), kind: String(item.kind || '').slice(0, 24) }))
  }
  // Legacy states counted long-lived old-pin keep-alive connections as mismatches
  // after 60 s, which falsely read as "pin may not be effective". Reset passive
  // counters once; new events use the v2 classification.
  if (raw.semantics !== 2) out.passive = { ...DIAG_DEFAULTS.passive }
  return out
}

/** 切换 pin 时调用：保留绕过/系统线索，清空旧连接的生效观测。 */
export function resetDiagForPin(diag, { pin, now = Date.now(), host = 'opencode.ai' } = {}) {
  const next = normalizeDiag(diag, null, now)
  next.host = host
  if (pin && next.pin !== pin) {
    next.previousPin = next.pin || ''
    next.switchedAt = now
    next.verify = null
    next.passive = { ...DIAG_DEFAULTS.passive }
    next.pin = pin
  } else if (!next.pin && pin) {
    next.pin = pin
  }
  next.updatedAt = now
  return next
}

export function updateDiagProxy(diag, proxy) {
  return { ...normalizeDiag(diag, null, Date.now()), proxy: proxy || null, updatedAt: Date.now() }
}

export function updateDiagSystem(diag, nonCf) {
  const next = normalizeDiag(diag, null, Date.now())
  next.systemNonCf = Array.isArray(nonCf) ? nonCf.slice(0, 8) : []
  next.updatedAt = Date.now()
  return next
}

export function updateDiagVerify(diag, verify, { pin, proxy, now = Date.now() } = {}) {
  const next = normalizeDiag(diag, null, now)
  next.verify = verify || null
  if (pin) next.pin = pin
  if (proxy !== undefined) next.proxy = proxy
  next.updatedAt = now
  return next
}

/** 把一条真实 undici 请求的 socket 信息记入被动观测。 */
export function applyPassiveEvent(diag, { remoteAddress = '', path = '', at = Date.now() } = {}, { pin = '', now = Date.now() } = {}) {
  const next = normalizeDiag(diag, null, now)
  if (pin && next.pin !== pin) {
    next.previousPin = next.pin || ''
    next.switchedAt = now
    next.verify = null
    next.passive = { ...DIAG_DEFAULTS.passive }
    next.pin = pin
  }
  const p = next.passive
  const remote = String(remoteAddress || '')
  if (!remote) {
    p.unknown += 1
    p.lastAt = now
    p.lastPath = String(path || '').slice(0, 120)
    next.updatedAt = now
    return next
  }
  p.attempts += 1
  p.lastRemoteAddress = remote
  p.lastPath = String(path || '').slice(0, 120)
  p.lastAt = now
  if (remote === pin) p.matches += 1
  // Existing keep-alive sockets can outlive the pin switch by many minutes (seen
  // live: >6 min). Traffic to the immediately previous pin is old-connection
  // residue, not a bypass; only other addresses count as mismatches.
  else if (next.previousPin && remote === next.previousPin) {
    p.staleKeepAlive += 1
    p.lastStaleAt = now
  } else p.mismatches += 1
  if (/\/inference\//.test(String(path || ''))) p.modelRequests += 1
  next.updatedAt = now
  return next
}

export function redactProxyValue(value) {
  const text = String(value || '')
  if (!text) return ''
  try {
    const url = new URL(text)
    if (url.username || url.password) {
      url.username = '***'
      url.password = ''
      return url.toString().slice(0, 160)
    }
    return text.slice(0, 160)
  } catch {
    return text.replace(/\/\/[^/@\s]+@/, '//***@').slice(0, 160)
  }
}

function noProxyMatches(host, noProxy) {
  const raw = String(noProxy || '').trim()
  if (!raw) return false
  const target = String(host || '').toLowerCase()
  for (const part of raw.split(/[,\s]+/)) {
    const item = part.trim().toLowerCase().replace(/^\./, '')
    if (!item) continue
    if (item === '*') return true
    if (target === item || target.endsWith('.' + item)) return true
  }
  return false
}

/** 代理线索：环境变量 + 全局 undici dispatcher（ProxyAgent）。 */
export function detectProxy({ host = 'opencode.ai', env = process.env } = {}) {
  const envOut = {}
  const keys = []
  for (const [key, value] of Object.entries(env || {})) {
    if (!value) continue
    if (/^(https?_proxy|all_proxy|node_use_env_proxy)$/i.test(key)) {
      envOut[key] = key.toLowerCase() === 'node_use_env_proxy' ? String(value) : redactProxyValue(value)
    }
  }
  const noProxy = env.NO_PROXY || env.no_proxy || ''
  const skippedByNoProxy = noProxyMatches(host, noProxy)
  let dispatcher = ''
  try {
    const globalDispatcher = globalThis[Symbol.for('undici.globalDispatcher.1')]
    dispatcher = String(globalDispatcher?.constructor?.name || '')
  } catch {}
  const dispatcherIsProxy = /proxy/i.test(dispatcher)
  const envProxyKeys = Object.keys(envOut).filter((key) => /proxy$/i.test(key) && !/^node_use_env_proxy$/i.test(key))
  for (const key of envProxyKeys) {
    if (key.toLowerCase() === 'no_proxy') continue
    if (key.toLowerCase() === 'http_proxy') continue // https target; HTTPS_PROXY/ALL_PROXY take precedence
    keys.push(key)
  }
  if (envOut.NODE_USE_ENV_PROXY && keys.length === 0) {
    for (const key of ['HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy']) {
      if (envOut[key]) keys.push(key)
    }
  }
  const applies = !skippedByNoProxy && (keys.length > 0 || dispatcherIsProxy)
  return {
    env: envOut,
    keys: [...new Set(keys)],
    noProxy: String(noProxy).slice(0, 160),
    skippedByNoProxy,
    dispatcher,
    dispatcherIsProxy,
    applies,
  }
}

/**
 * 汇总“固定是否生效”的证据，不依赖 locale；index.js 负责本地化。
 * 返回：{ effective: true|false|null, reasons:[], hintReasons:[], ... }
 */
export function evaluateFixed({ diag, pin = '', hook = null, proxy = null, now = Date.now() } = {}) {
  const d = normalizeDiag(diag, null, now)
  const hookInfo = hook || statsSnapshot()
  const proxyInfo = proxy || d.proxy || detectProxy({ host: d.host })
  const reasons = []
  const hints = []
  if (!hookInfo.installed) reasons.push('hook-not-installed')
  if (proxyInfo.applies) reasons.push(`proxy:${(proxyInfo.keys && proxyInfo.keys.join(',')) || proxyInfo.dispatcher || 'enabled'}`)
  if (d.systemNonCf && d.systemNonCf.length) hints.push(`system-non-cf:${d.systemNonCf.map((item) => item.ip).slice(0, 3).join(',')}`)

  const verify = d.verify && pin && d.verify.pin === pin ? d.verify : null
  const passive = d.pin === pin ? d.passive : { ...DIAG_DEFAULTS.passive }
  // 旧 keep-alive 流量只在最近仍被观测到时才算「正在切换」。历史累计计数不能
  // 让面板永远停在部分生效；超过宽限期后按当前有效流量重新计算比例。
  const staleRecent = passive.staleKeepAlive > 0
    && (Number(now) - Number(passive.lastStaleAt || 0) <= STALE_KEEPALIVE_GRACE_MS)
  const staleKeepAlive = staleRecent ? passive.staleKeepAlive : 0
  const expiredStale = Math.max(0, passive.staleKeepAlive - staleKeepAlive)
  const evidenceAttempts = Math.max(0, passive.attempts - expiredStale)
  const evidenceMatches = Math.min(passive.matches, evidenceAttempts)
  if (verify) {
    if (verify.remoteAddress && verify.remoteAddress !== pin) reasons.push(`remote-mismatch:${verify.remoteAddress}`)
    if (!verify.remoteAddress && verify.hookHits === 0 && verify.hookLookups === 0) reasons.push('hook-not-hit')
    if (verify.error && verify.remoteAddress === pin) hints.push(`verify-failed:${verify.error}`)
  }
  if (passive.mismatches > 0) reasons.push(`passive-mismatch:${passive.mismatches}`)
  if (passive.unknown > 0 && passive.attempts === 0 && passive.matches === 0) hints.push(`passive-unknown:${passive.unknown}`)
  if (staleKeepAlive > 0) hints.push(`stale-keepalive:${staleKeepAlive}`)

  const passiveEvidence = evidenceAttempts > 0
  const verifyOk = verify ? verify.ok === true : null
  const verifyFailed = verify ? verify.ok === false : null
  let effective = null
  if (reasons.some((r) => r.startsWith('proxy:') || r.startsWith('remote-mismatch') || r.startsWith('passive-mismatch') || r === 'hook-not-installed')) {
    effective = false
  } else if (passiveEvidence) {
    if (passive.mismatches > 0) effective = false
    else if (passive.matches > 0) effective = true
    else if (passive.staleKeepAlive > 0) effective = null
    else effective = false
  } else if (verifyOk === true) {
    effective = true
  } else if (verifyFailed === true) {
    effective = false
  }

  const source = passiveEvidence ? 'passive' : (verify ? 'verify' : 'none')
  const ratio = passiveEvidence
    ? Math.round((evidenceMatches / evidenceAttempts) * 1000) / 10
    : (verify && verify.remoteMatchesPin != null ? (verify.remoteMatchesPin ? 100 : 0) : null)
  return {
    pin,
    hook: hookInfo,
    proxy: proxyInfo,
    verify,
    passive,
    effective,
    source,
    ratio,
    samples: passiveEvidence ? evidenceAttempts : (verify ? 1 : 0),
    matches: passiveEvidence ? evidenceMatches : (verify?.remoteMatchesPin === true ? 1 : 0),
    reasons,
    hints,
    bypassDetected: reasons.length > 0,
    verificationFailed: !!(verifyFailed && !reasons.length),
    staleKeepAlive,
    staleKeepAliveTotal: passive.staleKeepAlive,
    previousPin: d.previousPin,
    modelRequestsObserved: passive.modelRequests,
    checkedAt: now,
  }
}

/**
 * 主动验证：通过正常解析路径（hostname，agent:false，冷连接）请求 /cdn-cgi/trace。
 * 不走直连 IP，也不使用自定义 lookup；因此实际 remoteAddress 能反映 dns.lookup 钩子
 * 是否把该连接带到了 pin。使用 agent:false 避免 undici keep-alive 复用旧连接。
 */
export function verifyPinEffect({ host = 'opencode.ai', pin = '', timeout = 5000 } = {}) {
  return new Promise((resolve) => {
    const started = Date.now()
    const t0 = Number(process.hrtime.bigint()) / 1e6
    const elapsed = () => Math.round(Number(process.hrtime.bigint()) / 1e6 - t0)
    const before = statsSnapshot()
    let settled = false
    let req = null
    let remoteAddress = ''
    let timer = null
    let tcpMs = null
    let tlsMs = null
    let connectedAt = null
    const finish = (value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      const after = statsSnapshot()
      const result = {
        pin,
        host,
        at: started,
        checkedAt: Date.now(),
        ms: Date.now() - started,
        remoteAddress,
        remoteMatchesPin: remoteAddress ? remoteAddress === pin : null,
        hookHits: Math.max(0, after.hits - before.hits),
        hookLookups: Math.max(0, after.lookups - before.lookups),
        pinnedLookups: Math.max(0, after.pinnedLookups - before.pinnedLookups),
        tcpMs: tcpMs ?? null,
        tlsMs: tlsMs ?? null,
        ttfbMs: value.ttfbMs ?? null,
        status: value.status || 0,
        traceOk: value.traceOk === true,
        traceReason: value.traceReason || '',
        colo: value.colo || '',
        error: value.error || '',
        ...value,
      }
      result.ok = result.traceOk === true && result.remoteMatchesPin === true
      resolve(result)
    }
    try {
      req = https.request({
        hostname: host,
        port: 443,
        path: '/cdn-cgi/trace',
        method: 'GET',
        agent: false,
        rejectUnauthorized: true,
        headers: {
          host,
          'user-agent': 'dsh/opencode-edge-boost/diagnose',
          accept: '*/*',
          'accept-encoding': 'identity',
          connection: 'close',
          'cache-control': 'no-store',
        },
      }, (res) => {
        const headersAt = elapsed()
        remoteAddress = res.socket?.remoteAddress || remoteAddress
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8')
          const headers = { 'cf-ray': String(res.headers['cf-ray'] || ''), server: String(res.headers.server || '') }
          const trace = validateTraceResponse({ status: res.statusCode, raw, headers }, host)
          finish({
            status: res.statusCode,
            traceOk: trace.ok,
            traceReason: trace.reason,
            colo: trace.colo,
            ttfbMs: headersAt,
            error: trace.ok ? '' : trace.reason,
          })
        })
        res.on('error', (e) => finish({ status: res.statusCode, error: e.code || 'stream-error' }))
      })
      req.on('socket', (socket) => {
        socket.once('connect', () => { connectedAt = elapsed(); tcpMs = connectedAt; remoteAddress = socket.remoteAddress || remoteAddress })
        socket.once('secureConnect', () => { tlsMs = connectedAt != null ? elapsed() - connectedAt : null; remoteAddress = socket.remoteAddress || remoteAddress })
      })
      req.on('error', (e) => finish({ status: 0, error: e.code || (String(e.message) === 'timeout' ? 'timeout' : 'request-error') }))
      req.setTimeout(Math.max(500, timeout), () => { try { req.destroy(new Error('timeout')) } catch {} })
      req.end()
      timer = setTimeout(() => {
        try { req?.destroy(new Error('hard-timeout')) } catch {}
        finish({ status: 0, error: 'hard-timeout' })
      }, Math.max(500, timeout) + 150)
    } catch (e) {
      finish({ status: 0, error: e.code || 'request-error' })
    }
  })
}

/**
 * 被动监听真实 opencode.ai 的 undici 请求（DSH 模型请求走 global fetch/undici）。
 * 只记录请求路径与 socket.remoteAddress，不读取/保存正文、请求头或凭据。
 */
export function installUndiciObserver({ host = 'opencode.ai', onEvent } = {}) {
  const unsubs = []
  const handle = (channel, payload) => {
    try {
      if (channel === 'undici:client:sendHeaders') {
        const origin = String(payload?.request?.origin || '')
        let originHost = ''
        try { originHost = new URL(origin).hostname.toLowerCase() } catch {}
        const socket = payload?.socket
        const servername = String(socket?.servername || '').toLowerCase()
        if (originHost !== host.toLowerCase() && servername !== host.toLowerCase()) return
        onEvent?.({ remoteAddress: socket?.remoteAddress || '', path: String(payload?.request?.path || ''), at: Date.now() })
      }
    } catch { /* diagnostics subscriber must never throw */ }
  }
  for (const channel of ['undici:client:sendHeaders']) {
    try {
      const fn = (payload) => handle(channel, payload)
      diagnosticsChannel.subscribe(channel, fn)
      unsubs.push(() => { try { diagnosticsChannel.unsubscribe(channel, fn) } catch {} })
    } catch { /* channel unavailable */ }
  }
  return () => { for (const off of unsubs) off() }
}

export const __internals = { noProxyMatches }
