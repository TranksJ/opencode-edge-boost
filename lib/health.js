// opencode-edge-boost / 健康检查状态机（R5）
//
// 健康检查使用一次真实的、经 pin IP 的 HTTPS `/cdn-cgi/trace` 请求（严格 trace
// 校验 + remoteAddress 必须是 pin）。状态机负责：
//   - 第一次失败后按 healthRetryDelayMs 快速复核，而不是等下一个 90s 周期；
//   - 连续失败达到 healthFailThreshold 才升级为“触发优选/回滚”；
//   - 失败后指数退避，成功后清零；
//   - 记录每次探测的时间、原因和是否属于“误报”（首次失败后快速复核恢复）。
import { validateTraceResponse } from './probe.js'

export const HEALTH_DEFAULTS = Object.freeze({
  ip: '',
  fails: 0,
  pendingRetry: false,
  backoffLevel: 0,
  lastCheck: 0,
  lastOk: 0,
  lastFailureAt: 0,
  lastError: '',
  lastReason: '',
  lastTtfbMs: null,
  lastColo: '',
  lastTriggerAt: 0,
  nextAt: 0,
  events: [],
})

export function createHealthState(ip = '') {
  return { ...HEALTH_DEFAULTS, ip, events: [] }
}

export function normalizeHealth(raw, settings, now = Date.now()) {
  const out = createHealthState()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    out.nextAt = now + Math.max(0, Number(settings?.postSwitchCheckDelayMs) || 3000)
    return out
  }
  for (const key of ['ip', 'lastError', 'lastReason', 'lastColo']) {
    if (typeof raw[key] === 'string') out[key] = raw[key].slice(0, 160)
  }
  for (const key of ['fails', 'backoffLevel', 'lastCheck', 'lastOk', 'lastFailureAt', 'lastTriggerAt', 'nextAt']) {
    const value = Number(raw[key])
    if (Number.isFinite(value) && value >= 0) out[key] = Math.floor(value)
  }
  out.lastTtfbMs = Number.isFinite(Number(raw.lastTtfbMs)) ? Math.round(Number(raw.lastTtfbMs)) : null
  out.pendingRetry = raw.pendingRetry === true
  const maxEvents = Math.max(5, Math.min(100, Number(settings?.maxHealthLog) || 20))
  out.events = (Array.isArray(raw.events) ? raw.events : []).filter((item) => item && typeof item === 'object').slice(-maxEvents)
  if (!out.nextAt) out.nextAt = now + Math.max(0, Number(settings?.postSwitchCheckDelayMs) || 3000)
  return out
}

/** 只有严格 trace 通过、实际 remoteAddress == pin 才算健康成功。 */
export function isHealthProbeOk(probe, ip) {
  if (!probe) return false
  if (!(probe.ok === true || probe.traceOk === true)) return false
  if (probe.traceOk === false) return false
  if (probe.remoteMatchesPin === false) return false
  if (probe.remoteAddress && ip && probe.remoteAddress !== ip) return false
  return true
}

export function healthFailureReason(probe, error = '') {
  if (error) return String(error).slice(0, 80)
  if (!probe) return 'no-probe'
  if (probe.err) return String(probe.err).slice(0, 80)
  if (probe.traceReason) return String(probe.traceReason).slice(0, 80)
  if (probe.remoteMatchesPin === false) return 'remote-mismatch'
  if (probe.traceOk === false) return 'trace-invalid'
  return 'unhealthy'
}

export function pushHealthEvent(health, event, settings) {
  const maxEvents = Math.max(5, Math.min(100, Number(settings?.maxHealthLog) || 20))
  health.events.push(event)
  if (health.events.length > maxEvents) health.events.splice(0, health.events.length - maxEvents)
}

/** 记录一次成功探测；返回本次是否属于“首次失败后快速复核恢复”的误报。 */
export function applyHealthSuccess(health, { ip, probe, settings, now = Date.now(), nextDelayMs } = {}) {
  const next = { ...health, events: Array.isArray(health.events) ? health.events.slice() : [] }
  if (ip && next.ip !== ip) {
    next.ip = ip
    next.fails = 0
    next.pendingRetry = false
    next.backoffLevel = 0
  }
  const falseAlarm = next.pendingRetry === true
  next.fails = 0
  next.pendingRetry = false
  next.backoffLevel = 0
  next.lastCheck = now
  next.lastOk = now
  next.lastError = ''
  next.lastReason = 'ok'
  if (Number.isFinite(Number(probe?.ttfbMs))) next.lastTtfbMs = Math.round(Number(probe.ttfbMs))
  if (probe?.colo) next.lastColo = String(probe.colo)
  const delay = Number.isFinite(Number(nextDelayMs))
    ? Math.max(0, Number(nextDelayMs))
    : Math.max(15_000, Number(settings?.healthIntervalMs) || 90_000)
  next.nextAt = now + delay
  return { health: next, falseAlarm }
}

/**
 * 记录一次失败探测。
 * 返回 action:
 *   - 'retry'   首次失败且阈值 > 1：按 healthRetryDelayMs 快速复核；
 *   - 'escalate'达到阈值：调用方负责回滚/触发优选；
 * 同时返回 health 副本（fails/pendingRetry/nextAt 已更新）。
 */
export function applyHealthFailure(health, { ip, probe, error = '', settings, now = Date.now(), delayMs } = {}) {
  const next = { ...health, events: Array.isArray(health.events) ? health.events.slice() : [] }
  if (ip && next.ip !== ip) {
    next.ip = ip
    next.fails = 0
    next.pendingRetry = false
    next.backoffLevel = 0
  }
  const threshold = Math.max(1, Math.min(5, Number(settings?.healthFailThreshold) || 2))
  const reason = healthFailureReason(probe, error)
  next.fails = Math.max(0, Number(next.fails) || 0) + 1
  next.lastCheck = now
  next.lastFailureAt = now
  next.lastError = reason
  next.lastReason = `health-failed:${next.fails}:${reason}`
  if (next.fails < threshold) {
    next.pendingRetry = true
    next.nextAt = now + (Number.isFinite(Number(delayMs)) ? Number(delayMs) : Math.max(200, Number(settings?.healthRetryDelayMs) || 1500))
    return { health: next, action: 'retry', reason }
  }
  next.pendingRetry = false
  return { health: next, action: 'escalate', reason }
}

export function backoffDelayMs(health, settings) {
  const level = Math.max(1, Math.min(8, Number(health?.backoffLevel) || 1))
  const initial = Math.max(5000, Number(settings?.healthBackoffInitialMs) || 30_000)
  const max = Math.max(initial, Number(settings?.healthBackoffMaxMs) || 15 * 60 * 1000)
  return Math.min(max, initial * 2 ** (level - 1))
}

/** 触发优选/回滚后按结果安排下一次健康检查。 */
export function scheduleAfterOutcome(health, { outcome, settings, now = Date.now(), backoffUntil = 0 } = {}) {
  const next = { ...health, events: Array.isArray(health.events) ? health.events.slice() : [] }
  if (outcome === 'switched' || outcome === 'rolled-back') {
    next.fails = 0
    next.pendingRetry = false
    next.backoffLevel = 0
    next.lastReason = outcome === 'rolled-back' ? 'health-rollback' : 'health-switched'
    next.nextAt = now + Math.max(500, Number(settings?.postSwitchCheckDelayMs) || 3000)
    return next
  }
  if (outcome === 'recovered') {
    next.fails = 0
    next.pendingRetry = false
    next.backoffLevel = 0
    next.lastReason = 'health-recovered'
    next.nextAt = now + Math.max(15_000, Number(settings?.healthIntervalMs) || 90_000)
    return next
  }
  if (outcome === 'wait') {
    next.nextAt = now + Math.max(1000, Number(settings?.healthRetryDelayMs) || 1500)
    return next
  }
  // failed / no-candidate: 指数退避，同时尊重 rank 的 backoffUntil。
  next.backoffLevel = Math.min(8, Math.max(1, Number(next.backoffLevel) || 0) + 1)
  const delay = backoffDelayMs(next, settings)
  next.nextAt = Math.max(now + delay, Number(backoffUntil) || 0)
  next.lastReason = 'health-backoff'
  return next
}

export function validateHealthTrace(res, host = 'opencode.ai') {
  return validateTraceResponse(res, host)
}
