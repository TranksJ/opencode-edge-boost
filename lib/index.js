// opencode-edge-boost — 优选 opencode.ai 的 Cloudflare 边缘 IP，并把「链路」和
// 「模型速度」分开量。仅修改 DSH 进程内的 DNS 解析，不写系统 hosts。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import dns from 'node:dns'
import { runChain, chainSegments, stamp } from './chain.js'
import { isCloudflareIp } from './probe.js'
import { historyFromState } from './candidates.js'
import { normalizeSettings, applySettingsPatch, publicSettings } from './config.js'
import { selectEdge } from './engine.js'
import { createPolicyState, normalizePolicy, decideSwitch } from './policy.js'
import { traceProbe } from './transport.js'
import {
  createDiagState, normalizeDiag, resetDiagForPin, updateDiagProxy, updateDiagSystem,
  updateDiagVerify, applyPassiveEvent, detectProxy, evaluateFixed, verifyPinEffect,
  installUndiciObserver,
} from './diag.js'
import {
  install as installResolver,
  uninstall as uninstallResolver,
  pin as pinHost,
  unpin,
  pinnedOf,
  resolveNativeAll,
  statsSnapshot as resolverStats,
} from './resolver.js'
import { measureStream, summarize } from './speed.js'

export const name = 'opencode-edge-boost'
export const HOST = 'opencode.ai'

const DATA_DIR = process.env.DSH_PROFILE_DIR
  ? path.join(process.env.DSH_PROFILE_DIR, 'opencode-edge-boost')
  : path.join(os.homedir(), '.dsh', 'opencode-edge-boost')
const STATE_FILE = path.join(DATA_DIR, 'state.json')
const WEB_BASE = '/api/opencode-edge-boost'

const SPEED_TOKENS = 160
const SPEED_ROUNDS = 3
const SPEED_ROUND_MS = 15_000
const SPEED_BUDGET_MS = 45_000
const VERIFY_INTERVAL_MS = 90_000
const VERIFY_TIMEOUT_MS = 4000
const DEFAULT_MODEL = 'deepseek-v4.1-flash'

let state = loadState()
let active = false
let running = null
let chainRunning = false
let speedRunning = false
let passiveDispose = null
let verifyRunning = false
let lastVerifyAttempt = 0
let lastDiagSaveAt = 0
let ctxRef = null
let routeCache = null
let controlEpoch = 0
let retryListenerDispose = null

function nowText() { return stamp() }
function ms(value) { return value == null || Number.isNaN(value) ? '—' : Math.round(value) + ' ms' }
function fmtMs(value) {
  if (value == null || Number.isNaN(value)) return '—'
  return value >= 1000 ? (value / 1000).toFixed(2) + ' s' : Math.round(value) + ' ms'
}
function zh(locale) { return /^zh/i.test(String(locale || '')) }
function L(locale, zhText, enText) { return zh(locale) ? zhText : enText }
function clearPolicyPending() {
  if (state.policy && state.policy.pending) {
    state.policy = { ...normalizePolicy(state.policy, state.settings, Date.now()), pending: null }
  }
}

function defaults() {
  return {
    schemaVersion: 7,
    auto: false,
    pin: null,
    results: [],
    history: {},
    settings: normalizeSettings(),
    policy: createPolicyState(),
    diag: createDiagState(),
    lastDecision: null,
    candidateInfo: null,
    lastRunMs: null,
    lastRun: '—',
    lastError: '',
    streak: { ip: '', count: 0 },
    backoffUntil: 0,
    failCount: 0,
    speed: null,
    chain: null,
  }
}

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    const source = raw && typeof raw === 'object' ? raw : {}
    const settings = normalizeSettings(source.settings)
    const next = { ...defaults(), ...source, settings }
    if (!next.pin || typeof next.pin !== 'object' || typeof next.pin.ip !== 'string') next.pin = null
    if (next.pin) {
      delete next.pin.lastHealthMs
      delete next.pin.lastHealthAt
    }
    if (!Array.isArray(next.results)) next.results = []
    next.results = next.results
      .filter((item) => item && typeof item === 'object' && item.ip)
      .map((item) => ({
        ...item,
        ip: String(item.ip),
        firstByte: item.firstByte ?? item.p50 ?? item.firstByteMs ?? null,
        p50: item.p50 ?? item.firstByte ?? item.firstByteMs ?? null,
        p90: item.p90 ?? item.firstByte ?? item.firstByteMs ?? null,
        colo: item.colo || '',
        rtt: item.rtt ?? item.tcpMs ?? null,
      }))
    if (!next.streak || typeof next.streak !== 'object') next.streak = { ip: '', count: 0 }
    if (next.speed != null && (typeof next.speed !== 'object' || Array.isArray(next.speed))) next.speed = null
    if (next.chain != null && (typeof next.chain !== 'object' || Array.isArray(next.chain))) next.chain = null
    // v1 → v2：把 state.results / state.pin 迁移为历史候选，后续轮次只做增量更新。
    // v2 → v3：新增 policy 决策状态（窗口/EWMA/计数/日志）。
    next.history = historyFromState(source, settings, { now: Date.now() })
    next.policy = normalizePolicy(source.policy, settings, Date.now())
    delete next.health
    delete next.rollback
    next.diag = normalizeDiag(source.diag, settings, Date.now())
    if (next.pin && next.pin.ip) {
      next.diag = resetDiagForPin(next.diag, { pin: next.pin.ip, now: Date.now(), host: HOST })
    } else {
      next.diag.pin = ''
      next.diag.verify = null
      next.diag.passive = { ...createDiagState().passive }
    }
    // v6 removed automatic optimization; v7 removes periodic health checks and
    // the old health-rollback snapshot. Ignore persisted fields from old builds.
    next.auto = false
    next.schemaVersion = 7
    return next
  } catch { return defaults() }
}

function saveState() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    const tmp = STATE_FILE + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1))
    fs.renameSync(tmp, STATE_FILE)
  } catch { /* 状态写不进去时不让观测功能影响引擎 */ }
}

function syncDiagForPin(pin) {
  const proxy = detectProxy({ host: HOST, env: process.env })
  let diag = state.diag || createDiagState(HOST)
  diag = resetDiagForPin(diag, { pin: pin || '', now: Date.now(), host: HOST })
  diag = updateDiagProxy(diag, proxy)
  state.diag = diag
}

/**
 * 主动验证固定是否实际生效。默认节流：pin 变化或超过验证间隔才重测；
 * force=true 供“验证固定”动作使用。不会阻塞优选主流程（调用方决定是否 await）。
 */
async function maybeVerifyPinEffect({ force = false, reason = 'auto' } = {}) {
  if (!active || verifyRunning) return state.diag?.verify || null
  const pin = pinnedAddress()
  if (!pin) return null
  const now = Date.now()
  const last = state.diag?.verify
  const interval = VERIFY_INTERVAL_MS
  const stale = !last || last.pin !== pin || now - Number(last.at || 0) > interval
  if (!force && !stale) return last
  if (!force && now - lastVerifyAttempt < 10_000) return last
  verifyRunning = true
  lastVerifyAttempt = now
  try {
    const proxy = detectProxy({ host: HOST, env: process.env })
    const result = await verifyPinEffect({
      host: HOST,
      pin,
      timeout: VERIFY_TIMEOUT_MS,
    })
    state.diag = updateDiagVerify(state.diag, { ...result, reason }, { pin, proxy, now: Date.now() })
    saveState()
    return result
  } catch {
    return state.diag?.verify || null
  } finally {
    verifyRunning = false
  }
}

// ---------- 当前 opencode 路由（用于测模型速度 / 首 token） ----------
function currentSelection() {
  try {
    const selection = ctxRef?.get?.('agentDefaultModel')?.currentSelection?.()
    const provider = typeof selection?.provider === 'string' ? selection.provider : ''
    const model = typeof selection?.model === 'string' ? selection.model : ''
    if (provider) return { provider, model }
  } catch { /* 服务没装 */ }
  return { provider: '', model: '' }
}

async function resolveRoute(ctx) {
  const selection = currentSelection()
  if (selection.provider && /opencode/i.test(selection.provider)) {
    return { provider: selection.provider, model: selection.model || DEFAULT_MODEL, source: 'selection', opencode: true }
  }
  const llm = ctx?.get?.('llm')
  if (llm) {
    try {
      const providers = await llm.listProviders()
      const row = (providers || []).find((item) => item.id === 'opencode-go')
        || (providers || []).find((item) => /opencode/i.test(String(item.id || '')))
      if (row) {
        let model = ''
        try {
          const models = await llm.listModels(row.id)
          for (const id of [DEFAULT_MODEL, 'claude-haiku-5-5']) {
            if ((models || []).some((item) => item.id === id)) { model = id; break }
          }
          if (!model) model = (models || [])[0]?.id || ''
        } catch { /* 用默认模型名兜底 */ }
        return { provider: row.id, model: model || DEFAULT_MODEL, source: 'route', opencode: true }
      }
    } catch { /* 下一个回退 */ }
  }
  if (selection.provider) {
    return { provider: selection.provider, model: selection.model || '', source: 'selection', opencode: false }
  }
  return { provider: '', model: '', source: 'none', opencode: false }
}

async function refreshRoute(ctx) {
  try {
    routeCache = await resolveRoute(ctx)
  } catch {
    if (!routeCache) routeCache = { provider: '', model: '', source: 'none', opencode: false }
  }
  return routeCache
}

// ---------- 候选与优选 ----------
function resolveCurrent(host) {
  return new Promise((resolve) => {
    dns.resolve4(host, (err, ips) => resolve(err || !ips ? [] : ips))
  })
}

function pinFields(extra = {}) {
  const p50 = extra.p50Ms ?? extra.staticP50Ms ?? extra.firstByteMs ?? null
  const p90 = extra.p90Ms ?? extra.staticP90Ms ?? null
  return {
    ip: extra.ip || (state.pin && state.pin.ip) || '',
    host: HOST,
    colo: extra.colo || extra.traceColo || '',
    firstByteMs: p50,
    p50Ms: p50,
    p90Ms: p90,
    rtt: extra.rtt ?? extra.tcpMs ?? null,
    tcpMs: extra.tcpMs ?? extra.rtt ?? null,
    tlsMs: extra.tlsMs ?? null,
    traceMs: extra.traceTtfbMs ?? null,
    source: extra.source || '',
    traceOk: extra.traceOk === true,
    staticOk: extra.staticOk === true,
    score: extra.score ?? null,
    confidence: extra.confidence ?? null,
  }
}

function applyPin(ip, extra = {}) {
  if (!active) return
  if (!isCloudflareIp(ip)) throw new Error('not-cloudflare')
  pinHost(HOST, ip, extra.colo || '')
  state.pin = { ...pinFields({ ...extra, ip }), at: nowText() }
  saveState()
}

async function rankOnce({ apply = true, reason = 'manual', signal } = {}) {
  if (running) return running
  running = (async () => {
    if (!active) return { best: null, own: null, switched: false, ranked: [] }
    if (signal?.aborted) return { best: null, own: null, switched: false, ranked: [], cancelled: true }
    const epoch = controlEpoch
    const pinnedBefore = pinnedOf(HOST) || (state.pin && state.pin.ip) || ''
    let result
    try {
      result = await selectEdge({
        host: HOST,
        settings: state.settings,
        pinnedIp: pinnedBefore,
        history: state.history || {},
        now: Date.now(),
      })
    } catch (error) {
      if (signal?.aborted) return { best: null, own: null, switched: false, ranked: [], cancelled: true }
      const fails = Number(state.failCount || 0) + 1
      state.failCount = fails
      state.backoffUntil = Date.now() + Math.min(60, 5 * 2 ** (fails - 1)) * 60 * 1000
      state.lastError = 'probe-failed:' + String((error && error.message) || error)
      saveState()
      return { best: null, own: null, switched: false, ranked: [] }
    }
    if (signal?.aborted) return { best: null, own: null, switched: false, ranked: result.ranked || [], cancelled: true }
    const ranked = result.ranked
    state.lastRunMs = result.durationMs
    state.candidateInfo = result.candidateInfo
    state.probeInfo = {
      stages: result.stages,
      trace: result.trace,
      static: result.static,
      counts: result.counts,
      degraded: result.degraded,
      budget: result.budget,
      shortlistIps: result.shortlistIps,
    }
    state.history = result.history
    state.diag = updateDiagSystem(state.diag, result.candidateInfo?.system?.nonCf || [])
    if (!active) return { best: null, own: null, switched: false, ranked }
    state.lastRun = nowText()
    state.reason = reason
    state.results = ranked.slice(0, 8).map((item) => ({
      ip: item.ip,
      firstByte: item.firstByteMs ?? null,
      p50: item.staticP50Ms ?? item.traceTtfbMs ?? item.firstByteMs ?? null,
      p90: item.staticP90Ms ?? item.traceTtfbMs ?? item.firstByteMs ?? null,
      colo: item.colo || '',
      rtt: item.tcpMs ?? item.rtt ?? null,
      tcpMs: item.tcpMs ?? null,
      tlsMs: item.tlsMs ?? null,
      traceMs: item.traceTtfbMs ?? null,
      traceOk: item.traceOk === true,
      staticOk: item.staticOk === true,
      rankStage: item.rankStage || '',
      score: item.score ?? null,
      confidence: item.confidence ?? null,
      p50Ms: item.p50Ms ?? null,
      p90Ms: item.p90Ms ?? null,
      coloPriorMs: item.coloPriorMs ?? null,
      tailPenaltyMs: item.tailPenaltyMs ?? null,
      uncertaintyPenaltyMs: item.uncertaintyPenaltyMs ?? null,
      source: item.source || 'probe',
    }))
    const best = ranked[0] || null
    const detailRows = result.details || []
    const currentRow = detailRows.find((row) => row && row.ip === pinnedBefore) || null
    if (!best) {
      // 没有可用候选时也记录一次决策，方便看到“当前 IP 失联 + 无候选”的完整链条。
      const outcome = decideSwitch({
        reason,
        currentIp: pinnedBefore,
        currentRow,
        ranked: [],
        rows: detailRows,
        policy: state.policy,
        settings: state.settings,
        now: Date.now(),
      })
      state.policy = outcome.policy
      state.lastDecision = outcome.decision
      const fails = Number(state.failCount || 0) + 1
      state.failCount = fails
      state.backoffUntil = Date.now() + Math.min(60, 5 * 2 ** (fails - 1)) * 60 * 1000
      state.lastError = 'all-failed'
      saveState()
      return { best: null, own: currentRow, switched: false, ranked, decision: outcome.decision }
    }
    state.failCount = 0
    state.backoffUntil = 0
    state.lastError = ''

    // 如果用户在扫描期间点「清除固定」，本次结果仍可用于展示，
    // 但绝不能把已经撤销的固定重新写回去。
    if (epoch !== controlEpoch) {
      saveState()
      return { best, own: null, switched: false, ranked, cancelled: true }
    }

    const outcome = decideSwitch({
      reason,
      currentIp: pinnedBefore,
      currentRow,
      ranked,
      rows: detailRows,
      policy: state.policy,
      settings: state.settings,
      now: Date.now(),
    })
    state.policy = outcome.policy
    state.lastDecision = outcome.decision
    const decision = outcome.decision
    const nowBest = ranked.find((item) => item.ip === pinnedBefore) || currentRow
    const own = nowBest
      ? { ...nowBest, firstByteMs: nowBest.firstByteMs ?? nowBest.staticP50Ms ?? nowBest.traceTtfbMs ?? null }
      : null
    let switched = false
    if (apply && outcome.switch && outcome.to) {
      const target = ranked.find((item) => item.ip === outcome.to) || best
      try {
        applyPin(outcome.to, target)
        switched = outcome.to !== pinnedBefore
        syncDiagForPin(outcome.to)
      } catch (error) {
        state.lastError = 'pin-failed:' + String((error && error.message) || error)
        syncDiagForPin(pinnedBefore)
      }
    } else if (nowBest) {
      state.pin = {
        ...(state.pin || {}),
        ...pinFields({ ...nowBest, ip: pinnedBefore }),
        at: (state.pin && state.pin.at) || nowText(),
      }
      syncDiagForPin(pinnedBefore)
    }
    saveState()
    if (state.settings.verifyAfterSelect && outcome.decision.reasonCode !== 'confirm-needed') {
      void maybeVerifyPinEffect({ reason: outcome.decision.reasonCode || 'select' }).catch(() => {})
    }
    return { best, own, switched, ranked, decision }
  })()
  try { return await running } finally { running = null }
}

function pinnedAddress() {
  return pinnedOf(HOST) || (state.pin && state.pin.ip) || ''
}

// ---------- 模型测速 ----------
async function runSpeed(rounds = SPEED_ROUNDS) {
  if (speedRunning || chainRunning || running) return { error: 'busy' }
  speedRunning = true
  try {
    const llm = ctxRef?.get?.('llm')
    if (!llm) return { error: 'no-llm' }
    const route = await refreshRoute(ctxRef)
    if (!route || !route.opencode || !route.provider) return { error: 'no-route' }
    const runs = []
    const deadline = Date.now() + SPEED_BUDGET_MS
    for (let index = 0; index < rounds; index++) {
      const left = deadline - Date.now()
      if (left < 3000) break
      const result = await measureStream(llm, {
        provider: route.provider,
        model: route.model,
        maxTokens: SPEED_TOKENS,
        timeoutMs: Math.min(SPEED_ROUND_MS, left),
        prompt: 'Explain the TCP three-way handshake in three short sentences.',
      })
      runs.push(result)
      if (!result.ok) break
    }
    const summary = summarize(runs)
    state.speed = {
      at: nowText(),
      epoch: Date.now(),
      provider: route.provider,
      model: route.model,
      ...summary,
      samples: runs,
    }
    saveState()
    return state.speed
  } finally {
    speedRunning = false
  }
}

// ---------- 链路快检 / 全检 ----------
async function measureModelOnce(route) {
  const llm = ctxRef?.get?.('llm')
  if (!llm) return { ok: false, error: 'no-llm' }
  if (!route || !route.provider || !route.opencode) return { ok: false, error: 'no-route' }
  const result = await measureStream(llm, {
    provider: route.provider,
    model: route.model,
    maxTokens: 8,
    timeoutMs: 20_000,
    prompt: '1+1=',
  })
  return {
    ok: result.ok,
    ttftMs: result.ttftMs ?? null,
    totalMs: result.totalMs ?? null,
    outputTokens: result.outputTokens ?? null,
    error: result.error || '',
    provider: route.provider,
    model: route.model,
  }
}

async function runChainNow(full = false) {
  if (chainRunning || speedRunning) return { error: 'busy' }
  chainRunning = true
  try {
    const pinned = pinnedOf(HOST) || (state.pin && state.pin.ip) || ''
    const native = await resolveNativeAll(HOST)
    let fallback = native.find((ip) => ip !== pinned && isCloudflareIp(ip)) || ''
    if (!fallback) {
      const resolved = await resolveCurrent(HOST)
      fallback = resolved.find((ip) => ip !== pinned && isCloudflareIp(ip)) || ''
    }
    const route = full ? await refreshRoute(ctxRef) : null
    const result = await runChain({
      host: HOST,
      pinnedIp: pinned,
      defaultIp: fallback,
      full,
      measureModel: full ? () => measureModelOnce(route) : undefined,
    })
    if (!active) return result
    state.chain = result
    saveState()
    return result
  } finally {
    chainRunning = false
  }
}

// ---------- 面板数据 ----------
function errorNote(locale, raw) {
  const text = String(raw || '')
  if (text.startsWith('all-failed')) {
    return L(locale, '所有候选都不可用，稍后可再点「一键加速」重试。', 'No candidate is reachable; try Boost now again later.')
  }
  if (text.startsWith('unreachable:')) {
    return L(locale, `固定的 IP 失联：${text.slice('unreachable:'.length)}`, `Pinned IP is unreachable: ${text.slice('unreachable:'.length)}`)
  }
  if (text.startsWith('pin-failed:')) {
    return L(locale, '固定失败：' + text.slice('pin-failed:'.length), 'Pin failed: ' + text.slice('pin-failed:'.length))
  }
  if (text.startsWith('probe-failed:')) {
    return L(locale, '优选探测失败：' + text.slice('probe-failed:'.length), 'Selection probe failed: ' + text.slice('probe-failed:'.length))
  }
  if (text.startsWith('retry-select-failed:')) {
    return L(locale, '重试时优选失败：' + text.slice('retry-select-failed:'.length), 'Retry-triggered selection failed: ' + text.slice('retry-select-failed:'.length))
  }
  if (text === 'invalid-pin') return L(locale, '上次固定的地址不在 Cloudflare 段内，已忽略。', 'The saved pin is not a Cloudflare address and was ignored.')
  return text
}

const ERROR_TEXT = {
  INVALID_REQUEST: ['请求被服务端拒绝（400）', 'Request rejected by the provider (400)'],
  MISSING_CREDENTIAL: ['缺少可用凭据', 'A credential is missing'],
  INVALID_CREDENTIAL: ['凭据无效', 'The credential is invalid'],
  AUTH: ['认证失败', 'Authentication failed'],
  RATE_LIMIT: ['被限流', 'Rate limited'],
  NO_ADAPTER: ['没有对应的模型适配器', 'No adapter for that model route'],
  timeout: ['超时', 'Timed out'],
  'no-token': ['没有收到任何 token', 'No token was received'],
  'no-llm': ['没有可用的模型服务', 'No model service is available'],
  'no-route': ['没找到 opencode.ai 模型路由', 'No opencode.ai model route found'],
  busy: ['正在测量，等一下', 'Busy, one moment'],
  'dial-timeout': ['连接超时', 'Connection timed out'],
  'no-ip': ['没有可用 IP', 'No IP is available'],
  'request-error': ['请求失败', 'Request failed'],
}

function shortError(locale, code) {
  const key = String(code || '')
  if (!key) return ''
  const hit = ERROR_TEXT[key]
  return hit ? L(locale, hit[0], hit[1]) : key
}

function localizeFixedReason(locale, code) {
  const text = String(code || '')
  const [kind, ...rest] = text.split(':')
  const value = rest.join(':')
  switch (kind) {
    case 'proxy': return L(locale, `代理生效（${value || 'proxy'}）`, `proxy is active (${value || 'proxy'})`)
    case 'remote-mismatch': return L(locale, `实际 remoteAddress=${value}，不等于固定 IP`, `actual remoteAddress=${value}, not the pinned IP`)
    case 'passive-mismatch': return L(locale, `观测到 ${value} 次实际 opencode.ai 连接未使用固定 IP`, `${value} observed opencode.ai connection(s) did not use the pinned IP`)
    case 'hook-not-installed': return L(locale, '进程内 DNS 钩子未安装', 'the in-process DNS hook is not installed')
    case 'hook-not-hit': return L(locale, '普通解析路径未命中 DNS 钩子', 'the normal resolver path did not hit the DNS hook')
    case 'system-non-cf': return L(locale, `系统解析返回非 Cloudflare 地址 ${value}（可能是 hosts / 代理 fake-IP / DoH）`, `system resolver returned non-Cloudflare address(es) ${value} (hosts / proxy fake-IP / DoH)`)
    case 'verify-failed': return L(locale, `验证请求失败（${value}）`, `verification request failed (${value})`)
    case 'stale-keepalive': return L(locale, `${value} 次旧连接仍连旧 IP（切换后的 keep-alive 复用）`, `${value} old keep-alive connection(s) still use the previous IP`)
    case 'passive-unknown': return L(locale, `${value} 次 opencode.ai 连接未能读取 remoteAddress`, `${value} opencode.ai connection(s) had no readable remoteAddress`)
    default: return text
  }
}

function fixedModel(locale) {
  const pin = pinnedAddress()
  const hook = resolverStats()
  const proxy = detectProxy({ host: HOST, env: process.env })
  const ev = evaluateFixed({ diag: state.diag, pin, hook, proxy, now: Date.now() })
  const selection = currentSelection()
  let routeNotice = ''
  if (selection.provider && !/opencode/i.test(selection.provider)) {
    routeNotice = L(
      locale,
      `当前默认模型路由是 ${selection.provider}/${selection.model || '—'}，不经过 opencode.ai；固定只影响访问 opencode.ai 的请求（例如切到 opencode-go 后）。`,
      `The current default model route is ${selection.provider}/${selection.model || '—'}, which does not traverse opencode.ai; the pin only affects requests to opencode.ai (for example after switching to an opencode-go route).`,
    )
  }
  const verify = ev.verify
  const remoteAddress = verify?.remoteAddress || ev.passive.lastRemoteAddress || ''
  const traceColo = verify?.colo || (state.pin && state.pin.colo) || ''
  const hardReasons = [...ev.reasons]
  const hintReasons = ev.hints.filter((item) => item.startsWith('system-non-cf'))
  const reasons = [...hardReasons, ...hintReasons]
  const localizedReasons = reasons.map((item) => localizeFixedReason(locale, item))
  const failHint = ev.hints.find((item) => item.startsWith('verify-failed'))
  const staleHint = ev.hints.find((item) => item.startsWith('stale-keepalive'))
  const previousPin = (state.diag && state.diag.previousPin) || ''
  const base = {
    pin,
    remoteAddress,
    traceColo,
    hook,
    proxy: { applies: proxy.applies, keys: proxy.keys, dispatcher: proxy.dispatcher, skippedByNoProxy: proxy.skippedByNoProxy },
    verify: verify ? {
      ok: verify.ok, remoteAddress: verify.remoteAddress, colo: verify.colo, traceOk: verify.traceOk,
      traceReason: verify.traceReason, error: verify.error, hookHits: verify.hookHits, hookLookups: verify.hookLookups,
      tcpMs: verify.tcpMs, tlsMs: verify.tlsMs, ttfbMs: verify.ttfbMs, at: verify.at, ms: verify.ms,
    } : null,
    passive: ev.passive,
    modelRequestsObserved: ev.modelRequestsObserved,
    staleKeepAlive: ev.staleKeepAlive,
    staleKeepAliveTotal: ev.staleKeepAliveTotal,
    ratio: ev.ratio,
    samples: ev.samples,
    matches: ev.matches,
    source: ev.source,
    reasons: localizedReasons,
    routeNotice,
  }
  if (!pin) {
    return {
      ...base, effective: null, label: L(locale, '未固定', 'Not pinned'), tone: 'muted',
      warning: '', note: L(locale, '尚未固定 IP；链路快检只测指定 IP 的连通性，不代表固定生效。', 'No pin yet; quick checks only test a specific IP and do not prove pin effectiveness.'),
    }
  }
  const shouldWarn = reasons.length > 0
  let effective = ev.effective
  let tone = 'muted'
  let label = L(locale, '未验证', 'Not verified')
  let warning = ''
  let note = ''
  if (shouldWarn) {
    effective = false
    tone = ev.reasons.length > 0 ? 'bad' : 'warn'
    label = L(locale, '可能不生效', 'May not be effective')
    warning = L(
      locale,
      `当前固定可能不生效：${localizedReasons.join('；')}。`,
      `The current pin may not be effective: ${localizedReasons.join('; ')}.`,
    )
  } else if (ev.verificationFailed) {
    effective = false
    tone = 'warn'
    label = L(locale, '验证失败', 'Verification failed')
    warning = L(
      locale,
      `固定验证失败：${localizeFixedReason(locale, failHint || 'verify-failed:unknown')}；固定 IP 本身可能不可用，不一定是绕过。`,
      `Pin verification failed: ${localizeFixedReason(locale, failHint || 'verify-failed:unknown')}; the pinned IP itself may be unhealthy, not necessarily a bypass.`,
    )
  } else if (ev.effective === true) {
    // Old keep-alive sockets may keep hitting the previous pin for minutes after a
    // switch. Report partial effectiveness instead of claiming 100% or a bypass.
    const partial = ev.staleKeepAlive > 0
    tone = partial ? 'warn' : 'good'
    label = ev.samples > 0
      ? (partial
          ? L(locale, `部分生效 ${ev.ratio ?? '—'}%（${ev.matches}/${ev.samples}）`, `Partially effective ${ev.ratio ?? '—'}% (${ev.matches}/${ev.samples})`)
          : L(locale, `生效 ${ev.ratio ?? '—'}%（${ev.matches}/${ev.samples}）`, `Effective ${ev.ratio ?? '—'}% (${ev.matches}/${ev.samples})`))
      : L(locale, '生效', 'Effective')
  } else if (ev.effective === false) {
    tone = 'bad'
    label = L(locale, '可能不生效', 'May not be effective')
    warning = L(
      locale,
      '当前固定可能不生效：未能观测到实际连接使用固定 IP（或实际连接到了其它地址）。',
      'The current pin may not be effective: no real connection was observed using the pinned IP (or one used another address).',
    )
  } else {
    tone = 'muted'
    label = L(locale, '尚未验证', 'Not verified yet')
    warning = staleHint
      ? ''
      : L(locale, '尚未验证固定是否实际生效；点「验证固定」会用一条真实 /cdn-cgi/trace 请求检查 remoteAddress。', 'The pin has not been verified yet; click Verify pin to send one real /cdn-cgi/trace request and check remoteAddress.')
  }
  if (ev.staleKeepAlive > 0) {
    note = L(
      locale,
      `${ev.staleKeepAlive} 次旧 keep-alive 连接仍连旧固定 IP ${previousPin || '—'}；这只影响切换前建立的旧连接，新连接使用当前固定 IP ${pin}。`,
      `${ev.staleKeepAlive} old keep-alive connection(s) still use the previous pinned IP ${previousPin || '—'}; only pre-switch connections are affected, new connections use the current pin ${pin}.`,
    )
  }
  return {
    ...base,
    effective,
    label,
    tone,
    warning,
    note,
  }
}

function sourceLabel(locale, source) {
  switch (source) {
    case 'pin': return L(locale, '当前固定', 'pin')
    case 'history': return L(locale, '历史有效', 'history')
    case 'system-native': return L(locale, '系统解析', 'system DNS')
    case 'system-resolve4': return L(locale, 'resolve4', 'resolve4')
    case 'other-plugin': return L(locale, '其它插件', 'other plugin')
    case 'cf-segment': return L(locale, 'CF 段采样', 'CF segment')
    default: return source || '—'
  }
}

function stageLabel(locale, stage) {
  switch (stage) {
    case 'static': return L(locale, '静态', 'static')
    case 'trace': return L(locale, 'trace 验证', 'trace only')
    default: return stage || '—'
  }
}

function edgeModel(locale) {
  const pinned = pinnedAddress()
  const firstByte = state.pin && state.pin.firstByteMs != null ? state.pin.firstByteMs : null
  const colo = (state.pin && state.pin.colo) || '—'
  const rows = (state.results || []).map((item) => [
    item.ip,
    item.firstByte != null ? `${Math.round(item.firstByte)} ms` : L(locale, '失败', 'failed'),
    item.colo || '—',
  ])
  const rankColumns = [
    'IP', L(locale, '来源', 'Source'), 'colo', 'P50', 'P90',
    L(locale, '置信度', 'Conf.'), L(locale, '评分', 'Score'), L(locale, '阶段', 'Stage'),
  ]
  const rankRows = (state.results || []).map((item) => [
    item.ip,
    sourceLabel(locale, item.source),
    item.colo || '—',
    fmtMs(item.p50 ?? item.firstByte ?? null),
    fmtMs(item.p90 ?? null),
    item.confidence != null ? Number(item.confidence).toFixed(2) : '—',
    item.score != null ? String(item.score) : '—',
    stageLabel(locale, item.rankStage || (item.staticOk ? 'static' : 'trace')),
  ])
  const fixed = fixedModel(locale)
  let note
  if (state.lastError) {
    note = errorNote(locale, state.lastError)
  } else if (pinned) {
    note = L(
      locale,
      `已把 ${HOST} 指向 ${pinned}（${colo}）。排名按静态端点 warm TTFB：P50 + ${state.settings.p90Weight}×(P90−P50) + 置信度罚时 + 近区 colo 先验（最多 ${state.settings.coloPriorCapMs} ms）。不再后台自动优选：模型请求失败并开始重试时会重新优选并切换 IP，也可以随时点「一键加速」。只在 DSH 进程内生效，不改系统 hosts。`,
      `Pinned ${HOST} to ${pinned} (${colo}). Ranking uses warm static TTFB: P50 + ${state.settings.p90Weight}×(P90−P50) + confidence penalty + a bounded near-colo prior (max ${state.settings.coloPriorCapMs} ms). Background auto optimization is removed: the plugin re-selects and switches IP only when a failed model request is about to retry, or when you click Boost now. Inside the DSH process only; the system hosts file is untouched.`,
    )
  } else {
    note = L(
      locale,
      '尚未固定：点「一键加速」；模型请求失败并开始重试时也会自动优选并切换 IP。',
      'Not pinned yet: click Boost now. A failed model request that is about to retry also triggers selection and an IP switch automatically.',
    )
  }
  const tone = fixed.tone === 'bad' ? 'warn' : (state.lastError ? 'warn' : (pinned ? 'good' : 'muted'))
  return {
    ip: pinned || L(locale, '未固定', 'Not pinned'),
    colo,
    firstByte: fmtMs(firstByte),
    // Legacy fields stay false so an old cached client cannot re-enable the
    // removed automatic mode.
    auto: false,
    autoLabel: L(locale, '已停用', 'Removed'),
    autoTone: 'muted',
    lastRun: state.lastRun || '—',
    tone,
    note,
    rows,
    rankColumns,
    rankRows,
    fixed,
    routeNotice: fixed.routeNotice,
    diag: diagnosticsModel(locale),
  }
}

const CONFIG_FIELDS = [
  { key: 'manualSwitchMarginPct', zh: '手动切换阈值 %', en: 'Manual switch margin %', min: 0, max: 50, step: 1 },
  { key: 'manualMinSamples', zh: '重试/手动最小样本数', en: 'Retry/manual min samples', min: 1, max: 9, step: 1 },
  { key: 'runBudgetMs', zh: '单轮优选总预算 ms', en: 'Selection budget ms', min: 3000, max: 30000, step: 500 },
  { key: 'traceTimeoutMs', zh: 'trace 阶段超时 ms', en: 'Trace timeout ms', min: 500, max: 8000, step: 100 },
  { key: 'staticSamples', zh: '静态端点样本数', en: 'Static samples', min: 3, max: 9, step: 1 },
  { key: 'coloPriorCapMs', zh: '近区 colo 先验最大补偿 ms', en: 'Near-colo prior cap ms', min: 0, max: 300, step: 8 },
]

function decisionReasonText(locale, code) {
  const map = {
    'retry-switch': ['重试触发：已切换到新的优选 IP', 'retry triggered: switched to the newly selected IP'],
    'auto-faster': ['确认后切换（新 IP 明显更快）', 'switched after confirmation'],
    'manual-faster': ['手动切换（达到手动阈值）', 'manual switch'],
    'confirm-needed': ['等待一轮短确认', 'waiting for one short confirmation'],
    'confirm-not-reproduced': ['确认轮未复现，保持当前', 'confirmation did not reproduce; keeping current'],
    'not-faster': ['不够快，保持当前', 'not faster enough; keeping current'],
    'tail-worse': ['P90 尾部更差，保持当前', 'worse P90 tail; keeping current'],
    'window-not-faster': ['滑动窗口中位数不够快，保持当前', 'sliding-window median not faster; keeping current'],
    'insufficient-samples': ['样本不足，保持当前', 'insufficient samples; keeping current'],
    'current-best': ['当前 IP 最佳', 'current IP is best'],
    'current-degraded': ['当前静态端点失败但 trace 正常，保守保留', 'current static endpoint failed but trace is OK; kept'],
    'current-unreachable': ['当前 IP 不可达，立即切换', 'current IP unreachable; immediate switch'],
    'health-current-unreachable': ['健康检查失败且当前不可达，立即切换', 'health failure and current unreachable; immediate switch'],
    'initial-pin': ['首次固定', 'initial pin'],
    'current-missing': ['当前 pin 不在候选/不可用，切换', 'current pin missing; switch'],
    'manual-current-degraded': ['手动切到静态验证通过的候选', 'manual switch from a degraded current IP'],
    'challenger-not-static': ['候选未通过静态阶段，保持当前', 'challenger not static-valid; keeping current'],
    'no-candidates': ['没有可用候选', 'no usable candidate'],
    'health-rollback': ['健康检查失败，回滚到上一个 pin', 'health failure; rolled back to previous pin'],
    'mis-switch': ['判定为误切换', 'mis-switch'],
    good: ['上次切换验证健康', 'previous switch verified healthy'],
    expired: ['误切换评估窗口过期', 'mis-switch evaluation window expired'],
  }
  const pair = map[code]
  return pair ? L(locale, pair[0], pair[1]) : String(code || '—')
}

function timeText(ms) {
  const d = new Date(Number(ms) || Date.now())
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function diagnosticsModel(locale) {
  const probe = state.probeInfo || {}
  const policy = normalizePolicy(state.policy, state.settings, Date.now())
  const stageDefs = [
    ['generate', L(locale, '候选生成', 'Candidate build'), probe.stages?.generate?.durationMs, probe.stages?.generate?.counts],
    ['tcp', 'TCP', probe.stages?.tcp?.durationMs, { passed: probe.stages?.tcp?.passed, attempted: probe.stages?.tcp?.attempted, timeoutMs: probe.stages?.tcp?.timeoutMs }],
    ['trace', 'trace', probe.stages?.trace?.durationMs, { passed: probe.stages?.trace?.passed, attempted: probe.stages?.trace?.attempted, aborted: probe.stages?.trace?.aborted, timeoutMs: probe.stages?.trace?.timeoutMs }],
    ['static', L(locale, '静态首字节', 'Static TTFB'), probe.stages?.static?.durationMs, { passed: probe.stages?.static?.passed, attempted: probe.stages?.static?.attempted, samples: probe.stages?.static?.samples, path: probe.stages?.static?.path }],
  ]
  const stages = stageDefs.map(([key, label, ms, extra]) => ({
    key, label, ms: ms ?? null,
    value: ms != null ? fmtMs(ms) : '—',
    detail: key === 'generate'
      ? (extra ? `${L(locale, '候选', 'candidates')} ${extra.total ?? '—'} · ${L(locale, '历史', 'history')} ${extra.history ?? 0} · ${L(locale, '段', 'segments')} ${extra.segments ?? 0} (${extra.segmentRangesCovered ?? 0}/15)` : '')
      : (extra ? `${extra.passed ?? 0}/${extra.attempted ?? 0}${extra.aborted ? ` · aborted ${extra.aborted}` : ''}${extra.samples ? ` · ${extra.samples} samples` : ''}` : ''),
  }))
  const decisions = policy.decisions.slice(-6).reverse().map((d) => ({
    at: d.at,
    time: timeText(d.at),
    from: d.from || '',
    to: d.to || '',
    action: d.action === 'switch' ? L(locale, '切换', 'switch')
      : d.action === 'rollback' ? L(locale, '回滚', 'rollback')
        : d.action === 'verdict' ? L(locale, '复核', 'verdict')
          : L(locale, '保持', 'keep'),
    route: d.action === 'verdict' ? `${d.from || '—'} → ${d.to || '—'}` : `${d.from || '—'} → ${d.to || '—'}`,
    reason: decisionReasonText(locale, d.reasonCode || d.verdict || ''),
    evidence: d.current || d.challenger
      ? `P50 ${d.current?.p50Ms ?? '—'}/${d.challenger?.p50Ms ?? '—'} ms · EWMA ${d.current?.ewmaMs ?? '—'}/${d.challenger?.ewmaMs ?? '—'} ms · n=${d.current?.samples ?? '—'}/${d.challenger?.samples ?? '—'}${d.improvementPct != null ? ` · ${d.improvementPct}%` : ''}`
      : (d.detail || ''),
    confirmed: d.confirmed === true,
    needsConfirm: d.needsConfirm === true,
  }))
  const lastDecision = state.lastDecision
    ? {
        time: timeText(state.lastDecision.at),
        action: state.lastDecision.action,
        from: state.lastDecision.from,
        to: state.lastDecision.to,
        reason: decisionReasonText(locale, state.lastDecision.reasonCode || ''),
        evidence: state.lastDecision.current || state.lastDecision.challenger
          ? `P50 ${state.lastDecision.current?.p50Ms ?? '—'}/${state.lastDecision.challenger?.p50Ms ?? '—'} ms · EWMA ${state.lastDecision.current?.ewmaMs ?? '—'}/${state.lastDecision.challenger?.ewmaMs ?? '—'} ms · ${state.lastDecision.improvementPct ?? '—'}%`
          : '',
        confirmed: state.lastDecision.confirmed === true,
      }
    : null
  return {
    lastRunMs: state.lastRunMs,
    duration: state.lastRunMs != null ? fmtMs(state.lastRunMs) : '—',
    stages,
    counts: probe.counts || null,
    trace: probe.trace || null,
    static: probe.static || null,
    budget: probe.budget || null,
    decisions,
    lastDecision,
    counters: policy.counters,
    config: publicSettings(state.settings),
    configFields: CONFIG_FIELDS.map((field) => ({
      key: field.key,
      label: L(locale, field.zh, field.en),
      value: state.settings[field.key],
      min: field.min, max: field.max, step: field.step,
    })),
  }
}

function speedModel(locale) {
  const speed = state.speed
  const samples = speed && Array.isArray(speed.samples) ? speed.samples : []
  if (!speed || samples.length === 0) {
    return {
      hasData: false, ttft: '—', tps: '—', spread: '—', route: '—', tone: 'muted',
      caption: L(locale, '还没测过', 'Not measured yet'),
      verdict: L(
        locale,
        '点「测 3 轮」会通过当前 opencode.ai 路由发 3 条真实请求（每轮最多 160 输出 token，3 轮最多约 480）。单次测量自己就能差一倍，所以默认 3 轮取中位数。',
        'Three rounds send three real requests through the current opencode.ai route (up to 160 output tokens per round, at most about 480 total). One run can differ 2x, so the default is 3 rounds and the median.',
      ),
      rows: [],
    }
  }
  const tone = speed.error ? 'bad' : (!speed.reliable ? 'warn' : (speed.medianTps >= 100 ? 'good' : 'warn'))
  let verdict
  if (speed.error) {
    verdict = L(
      locale,
      `测速失败：${shortError(locale, speed.error)}`,
      `Speed test failed: ${shortError(locale, speed.error)}`,
    )
  }
  else if (speed.unstable) {
    verdict = L(
      locale,
      `波动 ${speed.spreadPct}%（${speed.minTps}–${speed.maxTps} tok/s）。这时的 tok/s 不能当基线，换 IP 也压不下去。`,
      `Variation ${speed.spreadPct}% (${speed.minTps}–${speed.maxTps} tok/s). This tok/s is not a baseline; a different IP will not fix that.`,
    )
  } else if (speed.reliable) {
    verdict = L(
      locale,
      `中位 ${speed.medianTps} tok/s（${speed.minTps}–${speed.maxTps}，波动 ${speed.spreadPct}%），首 token ${fmtMs(speed.medianTtftMs)}。`,
      `Median ${speed.medianTps} tok/s (${speed.minTps}–${speed.maxTps}, spread ${speed.spreadPct}%), first token ${fmtMs(speed.medianTtftMs)}.`,
    )
  } else {
    verdict = L(
      locale,
      `只拿到 ${speed.usable}/${samples.length} 个可用样本，数字仅供参考：${speed.medianTps ?? '—'} tok/s。`,
      `Only ${speed.usable}/${samples.length} usable samples; treat ${speed.medianTps ?? '—'} tok/s as a rough hint.`,
    )
  }
  return {
    hasData: true,
    ttft: fmtMs(speed.medianTtftMs),
    tps: speed.medianTps != null ? String(speed.medianTps) : '—',
    spread: speed.reliable ? `${speed.spreadPct}%` : L(locale, '样本不足', 'Not enough samples'),
    route: `${speed.provider}/${speed.model}`,
    tone,
    caption: `${speed.model} · ${String(speed.at || '').slice(11, 16)} · ${samples.length} ${L(locale, '轮', 'runs')}`,
    verdict,
    rows: samples.map((run, index) => [
      '#' + (index + 1),
      run.ok ? fmtMs(run.ttftMs) : (shortError(locale, run.error) || L(locale, '失败', 'failed')),
      run.tps != null ? String(run.tps) : '—',
      run.outputTokens != null ? String(run.outputTokens) : '—',
      fmtMs(run.totalMs),
    ]),
  }
}

function chainVerdict(locale, chain, modelView) {
  const diag = chain.diagnosis || {}
  const kind = diag.kind || 'ok'
  const errText = shortError(locale, diag.err) || L(locale, '失败', 'failed')
  const p = diag.pinnedMs != null ? fmtMs(diag.pinnedMs) : '—'
  const d = diag.defaultMs != null ? fmtMs(diag.defaultMs) : '—'
  const h = chain.headlineMs != null ? fmtMs(chain.headlineMs) : '—'
  if (kind === 'no-pin') return L(locale, '尚未固定 IP：这里测的是系统解析线路。点「一键加速」固定一个。', 'No pinned IP yet: this measures the system-resolved route. Click Boost now to pin one.')
  if (kind === 'pinned-down') return L(locale, `固定 IP 不可用（${errText}），系统线路正常。建议重新优选。`, `The pinned IP is unavailable (${errText}) while the system route works. Re-run the picker.`)
  if (kind === 'all-down') return L(locale, `两条线路都不通（${errText}），先检查本机网络或代理。`, `Both routes are unreachable (${errText}). Check the local network or proxy first.`)
  if (kind === 'pinned-slower') return L(locale, `固定的 IP 反而更慢：${p}，系统线路 ${d}。建议换 IP。`, `The pinned IP is slower: ${p} vs system route ${d}. Consider switching IPs.`)
  if (kind === 'model-failed') return L(locale, `模型请求失败（${errText}）；链路本身可通，详见模型测速。`, `The model request failed (${errText}) even though the link works. See model speed for details.`)
  if (kind === 'model-slow') return L(locale, `模型首 token ${fmtMs(diag.ttftMs)} 偏慢；首字节 ${h}。`, `Model first token took ${fmtMs(diag.ttftMs)}; first byte ${h}.`)
  if (kind === 'link-slow') return L(locale, `链路首字节 ${h} 偏慢，可换 IP 再测。`, `Link first byte ${h} is slow; try another IP.`)
  if (modelView && modelView.ttft !== '—') {
    return L(locale, `链路与模型都正常：首字节 ${h}，模型首 token ${modelView.ttft}。`, `Link and model look healthy: first byte ${h}, model first token ${modelView.ttft}.`)
  }
  return L(locale, `链路正常：首字节 ${h}。`, `Link looks healthy: first byte ${h}.`)
}

// Link results are tied to the pin they were measured against. After a pin
// switch (or when the pin is cleared) old chain data must not read as current.
function chainStaleInfo(chain, currentPin) {
  const pinnedLane = (chain && Array.isArray(chain.lanes) ? chain.lanes : []).find((lane) => lane && lane.key === 'pinned')
  const chainPin = String((chain && chain.pinnedIp) || (pinnedLane && pinnedLane.ip) || '')
  const pin = String(currentPin || '')
  return { chainPin, stale: Boolean(chainPin) && chainPin !== pin }
}

function chainModel(locale) {
  const chain = state.chain
  if (!chain) {
    return {
      hasData: false, headline: '—', headlineTone: 'muted',
      headCaption: L(locale, '还没测过', 'Not measured yet'),
      stages: [], verdict: L(locale, '快检只测链路；全检会多发 1 次极小请求。', 'Quick check reads the link only; full check also sends one tiny model request.'),
      lanes: [], model: null, mode: 'quick', stale: false, staleNote: '',
    }
  }
  const currentPin = pinnedAddress()
  const { chainPin, stale } = chainStaleInfo(chain, currentPin)
  const modeText = chain.mode === 'full' ? L(locale, '全检', 'Full') : L(locale, '快检', 'Quick')
  const chainAt = String(chain.at || '')
  const staleNote = stale
    ? L(
        locale,
        `这是旧固定 IP ${chainPin} 的链路结果（${chainAt.slice(0, 16)}）；当前固定 IP 是 ${currentPin || '未固定'}，点「快检」或「全检」重新测量。`,
        `This link result is from the previous pinned IP ${chainPin} (${chainAt.slice(0, 16)}); the current pin is ${currentPin || 'none'}. Run Quick or Full check to refresh.`,
      )
    : ''
  const segments = chainSegments(chain)
  const stageLabels = {
    tcp: 'TCP', tls: 'TLS',
    edge: L(locale, '边缘响应', 'Edge response'),
  }
  const stages = segments.map((segment) => {
    const value = segment.ms
    const tone = segment.key === 'tcp'
      ? (value > 400 ? 'warn' : 'good')
      : segment.key === 'tls'
        ? (value > 300 ? 'warn' : 'good')
        : (value > 1000 ? 'bad' : value > 500 ? 'warn' : 'good')
    return { key: segment.key, label: stageLabels[segment.key] || segment.key, ms: value, value: fmtMs(value), tone }
  })
  const modelRaw = chain.model
  const modelView = modelRaw ? {
    ok: !!modelRaw.ok,
    ttft: fmtMs(modelRaw.ttftMs),
    total: fmtMs(modelRaw.totalMs),
    error: shortError(locale, modelRaw.error) || '',
    route: modelRaw.provider && modelRaw.model ? `${modelRaw.provider}/${modelRaw.model}` : '',
  } : null
  const lanes = (chain.lanes || []).map((lane) => ({
    title: lane.key === 'pinned'
      ? (stale ? L(locale, '旧固定 IP', 'Old pinned IP') : L(locale, '固定 IP', 'Pinned IP'))
      : L(locale, '系统线路', 'System route'),
    badge: lane.key === chain.mainKey
      ? (stale ? L(locale, '旧结果', 'stale') : L(locale, '本次主线路', 'main lane'))
      : '',
    ip: lane.ip,
    rows: [
      [L(locale, '首字节', 'First byte'), lane.ok ? fmtMs(lane.firstByteMs) : (shortError(locale, lane.err) || L(locale, '失败', 'failed'))],
      [L(locale, '边缘', 'Edge'), lane.colo || '—'],
      [L(locale, '实际远端', 'Remote'), lane.remoteAddress ? `${lane.remoteAddress}${lane.remoteMatchesPin === false ? ' ≠' : ''}` : '—'],
      [L(locale, 'TCP', 'TCP'), lane.stages && lane.stages.tcp != null ? fmtMs(lane.stages.tcp) : '—'],
      [L(locale, 'TLS', 'TLS'), lane.stages && lane.stages.tls != null ? fmtMs(lane.stages.tls) : '—'],
    ],
  }))
  return {
    hasData: true,
    stale,
    staleNote,
    mode: chain.mode === 'full' ? 'full' : 'quick',
    headline: chain.headlineMs != null ? fmtMs(chain.headlineMs) : '—',
    headlineTone: stale ? 'muted' : (chain.headlineMs == null ? 'bad' : (chain.tone || 'good')),
    headCaption: stale
      ? `${modeText} · ${chainAt.slice(5, 16)} · ${L(locale, '旧固定', 'old pin')} ${chainPin}`
      : `${modeText} · ${chainAt.slice(11, 16)}`,
    stages,
    verdict: stale ? staleNote : chainVerdict(locale, chain, modelView),
    lanes,
    model: modelView,
    tone: stale ? 'warn' : (chain.tone || 'good'),
  }
}

function routeView(locale) {
  if (!routeCache) return L(locale, '正在识别 opencode.ai 路由…', 'Resolving the opencode.ai route…')
  if (!routeCache.provider) return L(locale, '没找到 opencode.ai 模型路由', 'No opencode.ai model route found')
  return `${routeCache.provider} / ${routeCache.model}`
}

function report(locale) {
  const edge = edgeModel(locale)
  // `route` below may fall back to an available opencode provider for speed
  // checks even when another provider is selected. Keep the actual selected
  // provider separate so status UI never presents that fallback as current.
  const selection = currentSelection()
  const currentRoute = selection.provider
    ? { provider: selection.provider, model: selection.model, opencode: /opencode/i.test(selection.provider) }
    : null
  return {
    edge,
    fixed: edge.fixed,
    routeNotice: edge.routeNotice,
    speed: speedModel(locale),
    chain: chainModel(locale),
    busy: { rank: !!running, chain: chainRunning, speed: speedRunning },
    host: HOST,
    route: routeCache ? { provider: routeCache.provider, model: routeCache.model, opencode: !!routeCache.opencode, source: routeCache.source } : null,
    routeLabel: routeView(locale),
    currentRoute,
    at: nowText(),
  }
}

function summaryText(locale = 'en') {
  const edge = edgeModel(locale)
  const fixed = edge.fixed
  const lines = [
    `Host: ${HOST}`,
    `${L(locale, '固定地址', 'Pinned')}: ${edge.ip} (${edge.colo}), ${L(locale, '静态首字节 P50', 'static first byte P50')} ${edge.firstByte}`,
    `${L(locale, '固定生效', 'Pin effective')}: ${fixed.label}${fixed.warning ? ` — ${fixed.warning}` : ''}`,
    `${L(locale, '实际远端', 'Remote')}: ${fixed.remoteAddress || '—'} · hook ${fixed.hook.hits}/${fixed.hook.pinnedLookups || fixed.hook.lookups} ${L(locale, '命中', 'hits')} · trace colo ${fixed.traceColo || '—'}`,
    `${L(locale, '重试时优选', 'Boost on retry')}: ${L(locale, '已开启', 'On')}`,
    `${L(locale, '上次优选', 'Last pick')}: ${edge.lastRun}`,
    `${L(locale, '测速路由', 'Speed route')}: ${routeView(locale)}`,
  ]
  if (edge.routeNotice) lines.push(`${L(locale, '路由提示', 'Route note')}: ${edge.routeNotice}`)
  if (state.lastError) lines.push(`${L(locale, '状态', 'State')}: ${errorNote(locale, state.lastError)}`)
  const decision = edge.diag?.lastDecision
  if (decision) {
    lines.push(`${L(locale, '最近决策', 'Last decision')}: ${decision.action} ${decision.from || '—'} → ${decision.to || '—'} · ${decision.reason}${decision.evidence ? ` (${decision.evidence})` : ''}`)
  }
  const rows = (state.results || []).slice(0, 5).map((item, index) =>
    `${index + 1}. ${item.ip} P50/P90 ${item.p50 != null ? Math.round(item.p50) + '/' + Math.round(item.p90 ?? item.p50) : L(locale, '失败', 'failed')} ms score ${item.score ?? '—'} ${item.colo || ''} [${item.source || '—'}]`.trim())
  if (rows.length) lines.push(L(locale, '候选：', 'Candidates:'), ...rows)
  return lines.join('\n')
}

// ---------- 操作 ----------
async function runAction(action, locale = 'zh', payload = {}) {
  switch (action) {
    case 'test': {
      const outcome = await rankOnce({ apply: true, reason: 'action' })
      if (!outcome.best) return { ok: false, message: L(locale, '所有候选都不可用', 'No reachable candidate') }
      if (state.lastError) return { ok: false, message: errorNote(locale, state.lastError) }
      if (outcome.cancelled) {
        return { ok: false, message: L(locale, '已取消：扫描期间固定已被清除', 'Cancelled: the pin was cleared during the scan') }
      }
      if (outcome.switched) {
        void maybeVerifyPinEffect({ force: true, reason: 'manual-test' }).catch(() => {})
        return { ok: true, message: L(locale, `已切到 ${outcome.best.ip}（${fmtMs(outcome.best.firstByteMs)}）`, `Switched to ${outcome.best.ip} (${fmtMs(outcome.best.firstByteMs)})`) }
      }
      void maybeVerifyPinEffect({ reason: 'manual-test' }).catch(() => {})
      if (outcome.own) {
        if (outcome.best.ip !== outcome.own.ip) {
          const ownMs = outcome.own.firstByteMs
          const bestMs = outcome.best.firstByteMs
          const pct = ownMs && bestMs ? Math.max(0, Math.round((1 - bestMs / ownMs) * 100)) : null
          const code = outcome.decision && outcome.decision.reasonCode
          if (code === 'tail-worse') {
            return {
              ok: true,
              message: L(
                locale,
                `保持 ${outcome.own.ip}（${fmtMs(ownMs)}）；${outcome.best.ip} 的 P50 更快，但 P90 尾部明显更差，未切换`,
                `Keeping ${outcome.own.ip} (${fmtMs(ownMs)}); ${outcome.best.ip} has a lower P50 but a clearly worse P90 tail`,
              ),
            }
          }
          if (code === 'confirm-needed' || code === 'insufficient-samples') {
            return {
              ok: true,
              message: L(
                locale,
                `保持 ${outcome.own.ip}（${fmtMs(ownMs)}）；${outcome.best.ip} 采样数不足，暂不切换`,
                `Keeping ${outcome.own.ip} (${fmtMs(ownMs)}); ${outcome.best.ip} does not have enough samples yet`,
              ),
            }
          }
          if (code === 'current-degraded') {
            return {
              ok: true,
              message: L(
                locale,
                `保持 ${outcome.own.ip}（静态端点未通过，trace 正常）；暂未找到可切换的健康备选`,
                `Keeping ${outcome.own.ip} (static endpoint failed, trace OK); no healthy alternative is ready to switch to`,
              ),
            }
          }
          return {
            ok: true,
            message: L(
              locale,
              `保持 ${outcome.own.ip}（${fmtMs(ownMs)}）；${outcome.best.ip} 快 ${pct ?? '?'}%，未达到手动切换的 ${state.settings.manualSwitchMarginPct}% 阈值`,
              `Keeping ${outcome.own.ip} (${fmtMs(ownMs)}); ${outcome.best.ip} is ${pct ?? '?'}% faster, below the ${state.settings.manualSwitchMarginPct}% manual switch threshold`,
            ),
          }
        }
        return { ok: true, message: L(locale, `当前 ${outcome.own.ip}（${fmtMs(outcome.own.firstByteMs)}）已是最快`, `Keeping ${outcome.own.ip} (${fmtMs(outcome.own.firstByteMs)}), already best`) }
      }
      return { ok: true, message: L(locale, `已使用 ${outcome.best.ip}（${fmtMs(outcome.best.firstByteMs)}）`, `Using ${outcome.best.ip} (${fmtMs(outcome.best.firstByteMs)})`) }
    }
    case 'autoOn':
    case 'autoOff':
      return {
        ok: false,
        message: L(
          locale,
          '自动优选已移除；现在只在模型请求失败并开始重试时优选并切换 IP。',
          'Automatic optimization has been removed; IP selection and switching now run only when a failed model request is about to retry.',
        ),
    }
    case 'clear': {
      controlEpoch++
      try { unpin(HOST) } catch {}
      state.pin = null
      state.streak = { ip: '', count: 0 }
      state.lastDecision = null
      state.diag = { ...createDiagState(HOST), proxy: state.diag?.proxy || null }
      const cleanPolicy = normalizePolicy(state.policy, state.settings, Date.now())
      cleanPolicy.window = {}
      cleanPolicy.ewma = {}
      cleanPolicy.lastSwitch = null
      cleanPolicy.pending = null
      cleanPolicy.updatedAt = Date.now()
      state.policy = cleanPolicy
      state.lastError = ''
      saveState()
      return {
        ok: true,
        message: L(locale, '已取消固定，恢复系统解析', 'Pin cleared; system resolution restored'),
      }
    }
    case 'chain':
    case 'chainFull': {
      if (chainRunning || speedRunning) return { ok: false, message: L(locale, '正在测，等一下', 'Busy, one moment') }
      const result = await runChainNow(action === 'chainFull')
      if (result.error === 'busy') return { ok: false, message: L(locale, '正在测，等一下', 'Busy, one moment') }
      const word = result.tone === 'good' ? L(locale, '正常', 'OK') : result.tone === 'bad' ? L(locale, '有问题', 'Problem') : result.tone === 'muted' ? L(locale, '未固定', 'Not pinned') : L(locale, '偏慢', 'Slow')
      return { ok: true, message: `${word} · ${fmtMs(result.headlineMs)}` }
    }
    case 'speed1':
    case 'speed3': {
      const outcome = await runSpeed(action === 'speed1' ? 1 : SPEED_ROUNDS)
      if (outcome.error === 'busy') return { ok: false, message: L(locale, '正在测，等一下', 'Busy, one moment') }
      if (outcome.error === 'no-llm') return { ok: false, message: L(locale, '没有可用的模型服务', 'No model service is available') }
      if (outcome.error === 'no-route') return { ok: false, message: L(locale, '没找到 opencode.ai 模型路由', 'No opencode.ai model route found') }
      if (outcome.error) {
        const reason = shortError(locale, outcome.error)
        return { ok: false, message: L(locale, `测速失败：${reason}`, `Speed test failed: ${reason}`) }
      }
      if (!outcome.ok) {
        const reason = shortError(locale, outcome.error) || L(locale, '无可用样本', 'no usable sample')
        return { ok: false, message: L(locale, `测速失败：${reason}`, `Speed test failed: ${reason}`) }
      }
      return { ok: true, message: L(locale, `中位 ${outcome.medianTps ?? '—'} tok/s`, `Median ${outcome.medianTps ?? '—'} tok/s`) }
    }
    case 'diagnose': {
      if (!pinnedAddress()) return { ok: false, message: L(locale, '尚未固定 IP', 'No pinned IP yet') }
      await maybeVerifyPinEffect({ force: true, reason: 'diagnose' })
      const fixed = fixedModel(locale)
      if (fixed.effective === true) {
        return {
          ok: true,
          message: L(
            locale,
            `验证通过：实际 remoteAddress=${fixed.remoteAddress || '—'}，hook 命中 ${fixed.hook.hits} 次，trace colo ${fixed.traceColo || '—'}。`,
            `Verified: actual remoteAddress=${fixed.remoteAddress || '—'}, hook hits ${fixed.hook.hits}, trace colo ${fixed.traceColo || '—'}.`,
          ),
        }
      }
      return { ok: fixed.effective === null, message: fixed.warning || fixed.note || L(locale, '未能确认固定是否生效', 'Could not confirm whether the pin is effective') }
    }
    case 'config': {
      const incoming = payload && typeof payload.settings === 'object' && !Array.isArray(payload.settings) ? payload.settings : null
      if (!incoming) return { ok: false, message: L(locale, '缺少阈值设置项', 'Missing settings payload') }
      const { settings: next, changed } = applySettingsPatch(state.settings, incoming)
      if (!changed.length) return { ok: true, message: L(locale, '阈值没有变化', 'No threshold changed') }
      state.settings = next
      clearPolicyPending()
      saveState()
      const labelOf = (key) => {
        const field = CONFIG_FIELDS.find((item) => item.key === key)
        return field ? L(locale, field.zh, field.en) : key
      }
      return {
        ok: true,
        message: L(
          locale,
          `已更新阈值：${changed.map((key) => `${labelOf(key)}=${next[key]}`).join('，')}`,
          `Updated thresholds: ${changed.map((key) => `${labelOf(key)}=${next[key]}`).join(', ')}`,
        ),
      }
    }
    default:
      return { ok: false, message: L(locale, '未知操作：' + String(action), 'Unknown action: ' + String(action)) }
  }
}

// ---------- 模型请求重试 → 优选并切换 IP ----------
function isOpencodeRetryProvider(provider) {
  const text = String(provider || '')
  if (!text) return false
  if (/opencode/i.test(text)) return true
  return !!(routeCache && routeCache.opencode && routeCache.provider === text)
}

/**
 * Runs on the agent-loop request-error waterfall. We register with
 * `prepend: true` so this listener is outermost: `next()` reaches the built-in
 * dsh-llm-retry listener, waits its backoff, and resolves to `{ kind: 'retry' }`
 * only when a retry will actually happen. We then finish a fresh selection and
 * update the pin before handing that decision back to the loop, so the retry
 * uses the new address.
 */
// A manual click may already be running when a retry arrives. Its decision may
// have kept the old IP under the manual threshold, so a retry must wait for it
// to finish and then run its own retry selection instead of sharing its result.
async function waitForIdle(readRunning, signal, task) {
  while (!signal?.aborted) {
    const inFlight = readRunning()
    if (!inFlight) break
    try { await inFlight } catch {}
  }
  if (signal?.aborted) return null
  return task()
}

async function selectForRetry(options = {}) {
  return waitForIdle(
    () => running,
    options.signal,
    () => (active ? rankOnce(options) : null),
  )
}

// Resolve as soon as the turn is aborted, even while selectEdge is still
// probing. rankOnce also takes the signal and skips applying a switch once the
// retry it was selected for is no longer wanted.
function awaitWithAbort(promise, signal) {
  const pending = Promise.resolve(promise)
  if (!signal) return pending.then((value) => ({ value }))
  if (signal.aborted) {
    pending.catch(() => {})
    return Promise.resolve({ aborted: true })
  }
  return new Promise((resolve, reject) => {
    let settled = false
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    const onAbort = () => {
      if (settled) return
      settled = true
      resolve({ aborted: true })
    }
    signal.addEventListener('abort', onAbort, { once: true })
    pending.then(
      (value) => {
        if (settled) return
        settled = true
        cleanup()
        resolve({ value })
      },
      (error) => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      },
    )
  })
}

function makeRequestErrorHandler(runSelection = selectForRetry) {
  return async function handleRequestError(payload, next) {
    const action = await next()
    if (!action || action.kind !== 'retry') return action
    if (!active || !isOpencodeRetryProvider(payload?.provider)) return action
    const signal = payload?.signal
    if (signal?.aborted) return action
    try {
      const selection = Promise.resolve(runSelection({ apply: true, reason: 'retry', signal }))
      const result = await awaitWithAbort(selection, signal)
      if (result.aborted) return action
    } catch (error) {
      state.lastError = 'retry-select-failed:' + String((error && error.message) || error)
      saveState()
    }
    return action
  }
}
const handleRequestError = makeRequestErrorHandler()

// ---------- Web 接口与工具 ----------
function installWebBridge(ctx) {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const writeJson = (res, status, body) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
        res.end(JSON.stringify(body))
      }
      // webServer 路由默认要求已认证的 DSH Peer；这里不再额外限制 loopback，
      // 这样远程打开的已登录 DSH 页面也能使用设置页。
      const readBody = (req) => new Promise((resolve) => {
        const chunks = []
        let size = 0
        req.on('data', (chunk) => {
          size += chunk.length
          if (size > 64 * 1024) { req.destroy(); resolve({}); return }
          chunks.push(chunk)
        })
        req.on('end', () => {
          try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')) } catch { resolve({}) }
        })
        req.on('error', () => resolve({}))
      })
      const routes = [
        {
          kind: 'exact',
          path: `${WEB_BASE}/state`,
          handler: async (req, res) => {
            if (req.method !== 'GET') return writeJson(res, 405, { ok: false, message: 'method not allowed' })
            let locale = 'zh'
            try { locale = new URL(req.url || '/', 'http://localhost').searchParams.get('locale') || 'zh' } catch {}
            await refreshRoute(ctxRef)
            writeJson(res, 200, { ok: true, value: report(locale) })
          },
        },
        {
          kind: 'exact',
          path: `${WEB_BASE}/action`,
          handler: async (req, res) => {
            if (req.method !== 'POST') return writeJson(res, 405, { ok: false, message: 'method not allowed' })
            const body = await readBody(req)
            const locale = typeof body.locale === 'string' ? body.locale.slice(0, 32) : 'zh'
            try {
              const outcome = await runAction(String(body?.action || ''), locale, body)
              await refreshRoute(ctxRef)
              writeJson(res, 200, {
                ok: true,
                value: { message: outcome.message, actionOk: outcome.ok, state: report(locale) },
              })
            } catch (error) {
              writeJson(res, 200, { ok: false, message: String((error && error.message) || error) })
            }
          },
        },
      ]
      const disposers = routes.map((route) => webCtx.webServer.register(route))
      return () => {
        for (const dispose of disposers) {
          try { dispose?.() } catch { /* 已卸载 */ }
        }
      }
    }, 'opencode-edge-boost: web bridge')
  })

  ctx.inject(['tools'], (toolsCtx) => {
    toolsCtx.effect(() => toolsCtx.tools.register({
      name: 'edge_ip',
      description: 'Inspect or control the opencode.ai edge-IP pin for this DSH process: status, re-probe and pin the fastest Cloudflare edge (test), link quick/full checks, model speed tests, diagnose whether the pin is actually effective (remoteAddress/hook/proxy checks), change policy thresholds (config), or clear the pin. Background automatic optimization is removed: selection and IP switching run only on demand or when a failed model request is about to retry. Only affects Node dns.lookup inside DSH; chainFull and speed tests send real model requests.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'test', 'chain', 'chainFull', 'speed1', 'speed3', 'diagnose', 'config', 'clear'],
            description: 'status reads only; test re-probes candidates and pins the fastest; chain/chainFull check link latency (full adds one tiny model request); speed1/speed3 send real model requests; diagnose sends one real static /cdn-cgi/trace request to verify remoteAddress/hook/proxy; config updates thresholds from args.settings; clear restores system DNS.',
          },
          settings: {
            type: 'object',
            additionalProperties: false,
            description: 'Threshold overrides for the config action. Only editable keys are accepted; values are clamped.',
            properties: {
              manualSwitchMarginPct: { type: 'number', description: 'Manual switch margin percent (0-50)' },
              manualMinSamples: { type: 'number', description: 'Minimum samples for retry/manual switch (1-9)' },
              runBudgetMs: { type: 'number', description: 'Selection run budget in ms (3000-30000)' },
              traceTimeoutMs: { type: 'number', description: 'Trace stage timeout per request in ms (500-8000)' },
              staticSamples: { type: 'number', description: 'Static endpoint warm samples per candidate (3-9)' },
              coloPriorCapMs: { type: 'number', description: 'Maximum near-colo prior penalty in ms (0-300)' },
            },
          },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['ok', 'summary'],
          properties: { ok: { type: 'boolean' }, summary: { type: 'string' } },
        },
        render(args, value) {
          return [{ type: 'text', text: String(value?.summary || '') }]
        },
      },
      async execute(args) {
        const action = String(args?.action || 'status')
        if (action === 'status') return { ok: true, summary: summaryText('en') }
        const outcome = await runAction(action, 'en', args)
        return { ok: outcome.ok !== false, summary: `${outcome.message}\n\n${summaryText('en')}` }
      },
    }), 'opencode-edge-boost: edge_ip tool')
  })
}

export function apply(ctx) {
  ctxRef = ctx
  ctx.effect(() => {
    active = true
    try { installResolver() } catch (error) { state.lastError = 'pin-failed:' + String((error && error.message) || error) }
    refreshRoute(ctx).catch(() => {})
    if (state.pin && state.pin.ip) {
      if (isCloudflareIp(state.pin.ip)) {
        try { pinHost(HOST, state.pin.ip, state.pin.colo || '') } catch {}
      } else {
        state.pin = null
        state.lastError = 'invalid-pin'
      }
    }
    syncDiagForPin(state.pin?.ip || '')
    passiveDispose = installUndiciObserver({
      host: HOST,
      onEvent: (event) => {
        if (!active) return
        const pin = pinnedAddress()
        if (!pin) return
        state.diag = applyPassiveEvent(state.diag, event, { pin, now: Date.now() })
        if (Date.now() - lastDiagSaveAt > 5000) {
          lastDiagSaveAt = Date.now()
          saveState()
        }
      },
    })
    // 持久化迁移后的 settings/history/policy；避免每次启动重新迁移。
    saveState()
    if (state.pin && state.pin.ip && state.settings.verifyAfterSelect) {
      void maybeVerifyPinEffect({ reason: 'startup' }).catch(() => {})
    }
    // Be outermost on the request-error waterfall so the built-in retry
    // decision is known before we select and switch the IP.
    if (typeof ctx.on === 'function') {
      retryListenerDispose = ctx.on('agent/request-error', handleRequestError, { prepend: true })
    }
    return () => {
      active = false
      if (typeof retryListenerDispose === 'function') {
        try { retryListenerDispose() } catch {}
      }
      retryListenerDispose = null
      try { passiveDispose?.() } catch {}
      passiveDispose = null
      try { unpin(HOST) } catch {}
      try { uninstallResolver() } catch {}
    }
  }, 'opencode-edge-boost: engine')
  installWebBridge(ctx)
}

// 仅用于本地测试/基准脚本直接调用（不影响 DSH 插件接口）。
export const __test = {
  report, runAction, fixedModel, diagnosticsModel, chainStaleInfo,
  handleRequestError, makeRequestErrorHandler, selectForRetry, awaitWithAbort, waitForIdle,
}
