// opencode-edge-boost / 自动切换策略（R4）
//
// 旧策略：单次 P50 < 当前 * 0.75，且连续两轮、两轮间隔固定 8 秒；auto-on 还能
// 用 10% 直接绕过确认。新策略：
//   - 每个 IP 的静态首字节样本进入滑动窗口，并维护 EWMA；
//   - 新 IP 必须达到最小样本数、EWMA 与当前 P50 都明显更快（阈值可配置）、
//     P90 不明显变差；
//   - 默认每个候选每轮 3 个样本，autoMinSamples=3，所以正常一轮就能决策，
//     不再固定等待 8 秒；只有在用户把 minSamples 调高时才在 confirmDelayMs
//     后补一轮（默认 2000 ms，可设为 0 关闭）；
//   - 当前 IP 失联/缺失时允许立即切到可用候选；当前 IP 只是静态端点失败但
//     trace 仍通时，自动模式保守地保留当前 IP；
//   - 记录每次切换的决策日志、切换/误切换/健康误报计数，并在下一轮复核
//     上一次切换是否误切。
//
// 本模块只做策略判定，不写 state、不改 DNS、不调用模型。
import { quantile, roundMs } from './stats.js'

export const POLICY_DEFAULTS = Object.freeze({
  window: {},
  ewma: {},
  lastSwitch: null,
  pending: null,
  decisions: [],
  counters: {
    decisions: 0,
    switches: 0,
    autoSwitches: 0,
    manualSwitches: 0,
    retrySwitches: 0,
    keeps: 0,
    misSwitches: 0,
    rollbacks: 0,
    healthFalseAlarms: 0,
    confirms: 0,
  },
  updatedAt: 0,
})

const MAX_WINDOW_IPS = 32
const MAX_DECISION_TEXT = 80

function finite(value) {
  return value != null && Number.isFinite(Number(value)) ? Number(value) : null
}

function clonedCounters(raw) {
  const out = { ...POLICY_DEFAULTS.counters }
  if (raw && typeof raw === 'object') {
    for (const key of Object.keys(out)) {
      const value = Math.floor(Number(raw[key]))
      if (Number.isFinite(value) && value >= 0) out[key] = value
    }
  }
  return out
}

export function createPolicyState() {
  return {
    window: {},
    ewma: {},
    lastSwitch: null,
    pending: null,
    decisions: [],
    counters: { ...POLICY_DEFAULTS.counters },
    updatedAt: 0,
  }
}

function trimWindow(entries, settings, now) {
  const maxAge = Math.max(60 * 1000, Number(settings?.sampleMaxAgeMs) || 20 * 60 * 1000)
  const maxCount = Math.max(3, Math.min(30, Number(settings?.sampleWindow) || 9))
  const clean = []
  for (const item of Array.isArray(entries) ? entries : []) {
    const ms = finite(item && typeof item === 'object' ? item.ms : item)
    if (ms == null || ms <= 0) continue
    const at = finite(item && typeof item === 'object' ? item.at : NaN) ?? now
    if (now - at > maxAge) continue
    clean.push({ ms: Math.round(ms * 10) / 10, at })
  }
  clean.sort((a, b) => a.at - b.at)
  return clean.slice(-maxCount)
}

/** 归一化并清理策略状态；所有字段都做边界/类型保护（state.json 可能被手改）。 */
export function normalizePolicy(raw, settings, now = Date.now()) {
  const out = createPolicyState()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const source = raw
  const window = {}
  const ewma = {}
  const ipRows = []
  for (const [ip, entries] of Object.entries(source.window && typeof source.window === 'object' ? source.window : {})) {
    if (!ip || typeof ip !== 'string') continue
    const list = trimWindow(entries, settings, now)
    if (!list.length) continue
    window[ip] = list
    ipRows.push({ ip, last: list[list.length - 1].at })
  }
  ipRows.sort((a, b) => b.last - a.last)
  for (const row of ipRows.slice(0, MAX_WINDOW_IPS)) {
    if (!window[row.ip]) continue
    // 保留最近 32 个 IP 的窗口
  }
  const keepIps = new Set(ipRows.slice(0, MAX_WINDOW_IPS).map((row) => row.ip))
  for (const ip of Object.keys(window)) if (!keepIps.has(ip)) delete window[ip]
  out.window = window

  const ewmaSource = source.ewma && typeof source.ewma === 'object' ? source.ewma : {}
  for (const ip of Object.keys(window)) {
    let value = finite(ewmaSource[ip])
    if (value == null && window[ip]?.length) {
      const list = window[ip].map((item) => item.ms)
      value = list.reduce((a, b) => a + b, 0) / list.length
    }
    if (value != null && value > 0) ewma[ip] = Math.round(value * 10) / 10
  }
  for (const [ip, value] of Object.entries(ewmaSource)) {
    if (ewma[ip] == null && finite(value) > 0 && keepIps.has(ip)) ewma[ip] = Math.round(Number(value) * 10) / 10
  }
  out.ewma = ewma

  if (source.lastSwitch && typeof source.lastSwitch === 'object' && source.lastSwitch.from && source.lastSwitch.to) {
    const ls = source.lastSwitch
    out.lastSwitch = {
      from: String(ls.from), to: String(ls.to),
      at: finite(ls.at) || now,
      reason: String(ls.reason || '').slice(0, 32),
      reasonCode: String(ls.reasonCode || '').slice(0, 48),
      marginPct: finite(ls.marginPct),
      fromP50: finite(ls.fromP50), toP50: finite(ls.toP50),
      fromEwma: finite(ls.fromEwma), toEwma: finite(ls.toEwma),
      fromP90: finite(ls.fromP90), toP90: finite(ls.toP90),
      fromSamples: finite(ls.fromSamples), toSamples: finite(ls.toSamples),
      verdict: ['pending', 'good', 'mis-switch', 'expired', 'superseded'].includes(ls.verdict) ? ls.verdict : 'pending',
      verdictAt: finite(ls.verdictAt),
      verdictReason: String(ls.verdictReason || '').slice(0, 64),
    }
  }
  if (source.pending && typeof source.pending === 'object' && source.pending.to && source.pending.at) {
    const pending = source.pending
    out.pending = {
      to: String(pending.to),
      at: finite(pending.at) || now,
      attempts: Math.max(1, Math.floor(Number(pending.attempts) || 1)),
      reasonCode: String(pending.reasonCode || 'confirm-needed').slice(0, 48),
      p50: finite(pending.p50),
      ewma: finite(pending.ewma),
      samples: finite(pending.samples),
    }
  }
  out.counters = clonedCounters(source.counters)
  const maxLog = Math.max(5, Math.min(100, Number(settings?.maxDecisionLog) || 30))
  const decisions = Array.isArray(source.decisions) ? source.decisions : []
  out.decisions = decisions.filter((item) => item && typeof item === 'object').slice(-maxLog)
  out.updatedAt = finite(source.updatedAt) || now
  return out
}

export function windowOf(policy, ip) {
  return Array.isArray(policy?.window?.[ip]) ? policy.window[ip] : []
}

export function ewmaOf(policy, ip) {
  const value = finite(policy?.ewma?.[ip])
  return value != null && value > 0 ? value : null
}

/**
 * 健康检查触发回滚时调用：记录 rollback 决策，并把对应的上一次自动切换
 * 判为误切换（如果它还在 pending）。不重复计数已经判过的误切换。
 */
export function recordRollback(rawPolicy, { from, to, reason = 'health-rollback', settings, now = Date.now() } = {}) {
  const p = normalizePolicy(rawPolicy, settings, now)
  p.counters.rollbacks = (p.counters.rollbacks || 0) + 1
  const last = p.lastSwitch
  if (last && last.to === from && last.verdict === 'pending') {
    last.verdict = 'mis-switch'
    last.verdictAt = now
    last.verdictReason = 'health-rollback'
    p.counters.misSwitches += 1
  }
  p.pending = null
  p.updatedAt = now
  appendLog(p, {
    at: now,
    mode: 'auto',
    reason: 'health',
    action: 'rollback',
    from: from || '',
    to: to || '',
    reasonCode: reason,
    detail: 'health-check failed on new pin; previous pin verified reachable',
  }, settings)
  return p
}

export function sampleCount(policy, ip) {
  return windowOf(policy, ip).length
}

function observeValues(policy, ip, values, settings, now) {
  if (!ip || !values.length) return
  const alpha = Math.min(0.9, Math.max(0.1, Number(settings?.ewmaAlpha) || 0.4))
  const list = windowOf(policy, ip).slice()
  let ewma = ewmaOf(policy, ip)
  for (const value of values) {
    const ms = Number(value)
    if (!Number.isFinite(ms) || ms <= 0) continue
    list.push({ ms: Math.round(ms * 10) / 10, at: now })
    ewma = ewma == null ? Math.round(ms * 10) / 10 : Math.round((ewma * (1 - alpha) + ms * alpha) * 10) / 10
  }
  const maxCount = Math.max(3, Math.min(30, Number(settings?.sampleWindow) || 9))
  policy.window[ip] = trimWindow(list, settings, now).slice(-maxCount)
  if (ewma != null) policy.ewma[ip] = ewma
}

/**
 * 把一个候选的静态样本加入窗口。只有 staticOk 的候选才有可比的 warm TTFB 样本；
 * trace-only 候选不进入 EWMA，避免把冷连接 trace 与 warm 静态首字节混在一起。
 */
export function observeRow(policy, row, settings, now = Date.now()) {
  if (!policy || !row || !row.ip || row.staticOk !== true) return 0
  const raw = Array.isArray(row.staticSamples)
    ? row.staticSamples.filter((item) => item && item.ok && Number.isFinite(Number(item.ttfbMs))).map((item) => Number(item.ttfbMs))
    : []
  let values = raw
  if (!values.length && finite(row.staticP50Ms) != null) {
    const n = Math.max(1, Math.min(9, Math.floor(Number(row.staticValidSamples) || 1)))
    values = Array.from({ length: n }, () => Number(row.staticP50Ms))
  }
  if (!values.length) return 0
  observeValues(policy, row.ip, values, settings, now)
  return values.length
}

function rowSummary(row) {
  if (!row) return null
  return {
    ip: row.ip,
    p50Ms: finite(row.staticP50Ms ?? row.p50Ms),
    p90Ms: finite(row.staticP90Ms ?? row.p90Ms),
    ewmaMs: null,
    samples: 0,
    traceOk: row.traceOk === true,
    staticOk: row.staticOk === true,
    colo: row.traceColo || row.colo || '',
    score: finite(row.score),
  }
}

function appendLog(policy, entry, settings) {
  const maxLog = Math.max(5, Math.min(100, Number(settings?.maxDecisionLog) || 30))
  policy.decisions.push(entry)
  if (policy.decisions.length > maxLog) policy.decisions.splice(0, policy.decisions.length - maxLog)
}

function evaluateLastSwitch(policy, rowsByIp, currentIp, settings, now) {
  const ls = policy.lastSwitch
  if (!ls || ls.verdict !== 'pending') return null
  const windowMs = Math.max(60 * 1000, Number(settings?.misSwitchWindowMs) || 10 * 60 * 1000)
  if (now - ls.at > windowMs) {
    ls.verdict = 'expired'
    ls.verdictAt = now
    ls.verdictReason = 'window-expired'
    appendLog(policy, { at: now, action: 'verdict', from: ls.from, to: ls.to, reasonCode: 'expired', verdict: 'expired' }, settings)
    return ls
  }
  const toRow = rowsByIp.get(ls.to) || null
  const fromRow = rowsByIp.get(ls.from) || null
  const emergency = ['health-current-unreachable', 'current-unreachable', 'current-missing', 'initial-pin'].includes(ls.reasonCode)
  const toHealthy = !!(toRow && toRow.traceOk === true && (toRow.staticOk === true || emergency))
  const fromHealthy = !!(fromRow && fromRow.traceOk === true && fromRow.staticOk === true)
  const margin = Math.max(5, Number(settings?.autoSwitchMarginPct) || 25) / 100
  if (!toHealthy) {
    policy.counters.misSwitches += 1
    ls.verdict = 'mis-switch'
    ls.verdictAt = now
    ls.verdictReason = 'new-ip-degraded'
    appendLog(policy, { at: now, action: 'verdict', from: ls.from, to: ls.to, reasonCode: 'mis-switch', verdict: 'mis-switch', detail: 'new-ip-degraded' }, settings)
    return ls
  }
  if (emergency && fromHealthy && toRow.staticOk !== true) {
    policy.counters.misSwitches += 1
    ls.verdict = 'mis-switch'
    ls.verdictAt = now
    ls.verdictReason = 'previous-ip-recovered'
    appendLog(policy, {
      at: now, action: 'verdict', from: ls.from, to: ls.to, reasonCode: 'mis-switch', verdict: 'mis-switch',
      detail: 'previous-ip-recovered',
    }, settings)
    return ls
  }
  const toP50 = finite(toRow.staticP50Ms)
  const fromP50 = finite(fromRow?.staticP50Ms)
  if (fromHealthy && fromP50 != null && toP50 != null && fromP50 < toP50 * (1 - margin / 2)) {
    policy.counters.misSwitches += 1
    ls.verdict = 'mis-switch'
    ls.verdictAt = now
    ls.verdictReason = 'previous-ip-faster'
    appendLog(policy, {
      at: now, action: 'verdict', from: ls.from, to: ls.to, reasonCode: 'mis-switch', verdict: 'mis-switch',
      detail: 'previous-ip-faster', fromP50, toP50,
    }, settings)
    return ls
  }
  if (fromHealthy) {
    ls.verdict = 'good'
    ls.verdictAt = now
    ls.verdictReason = 'new-ip-healthy'
    appendLog(policy, { at: now, action: 'verdict', from: ls.from, to: ls.to, reasonCode: 'good', verdict: 'good', detail: 'new-ip-healthy' }, settings)
    return ls
  }
  // 旧 IP 仍不可用、新 IP 健康：这是有效的故障切换，不是误切换。
  if (fromRow && fromRow.traceOk !== true) {
    ls.verdict = 'good'
    ls.verdictAt = now
    ls.verdictReason = 'new-ip-healthy-old-still-down'
    appendLog(policy, {
      at: now, action: 'verdict', from: ls.from, to: ls.to, reasonCode: 'good', verdict: 'good',
      detail: 'new-ip-healthy-old-still-down',
    }, settings)
    return ls
  }
  if (!fromRow && emergency) {
    ls.verdict = 'good'
    ls.verdictAt = now
    ls.verdictReason = 'new-ip-healthy-old-not-in-candidates'
    appendLog(policy, {
      at: now, action: 'verdict', from: ls.from, to: ls.to, reasonCode: 'good', verdict: 'good',
      detail: 'new-ip-healthy-old-not-in-candidates',
    }, settings)
    return ls
  }
  // 旧 IP 还没测到（例如不在短列表且 trace 失败）：继续保留 pending 到窗口结束。
  return null
}

/**
 * 决策入口。
 * @returns {{policy:object, decision:object, switch:boolean, to:string, challenger:object|null}}
 */
export function decideSwitch({
  reason = 'interval',
  currentIp = '',
  currentRow = null,
  ranked = [],
  rows = [],
  policy: rawPolicy,
  settings,
  now = Date.now(),
  healthTriggered = false,
} = {}) {
  const p = normalizePolicy(rawPolicy, settings, now)
  const rowsByIp = new Map()
  for (const row of Array.isArray(rows) ? rows : []) if (row && row.ip) rowsByIp.set(row.ip, row)
  if (currentRow && currentRow.ip) rowsByIp.set(currentRow.ip, currentRow)
  const manual = reason === 'action' || reason === 'manual'
  const retry = reason === 'retry'
  const health = !!healthTriggered || reason === 'unhealthy'
  // Retry has no minimum-speed margin: once a retry is happening, the best
  // healthy alternative is preferred over the IP that just failed.
  const marginPct = retry ? 0 : manual ? Number(settings?.manualSwitchMarginPct) : Number(settings?.autoSwitchMarginPct)
  const minSamples = Math.max(1, Math.floor(manual || retry ? Number(settings?.manualMinSamples) : Number(settings?.autoMinSamples)) || 1)
  const ratio = 1 - Math.max(0, Math.min(90, Number(marginPct) || 0)) / 100

  // 1) 观测：把本轮所有可比较的候选样本写入窗口，再评估上一轮切换。
  const observed = new Set()
  for (const row of Array.isArray(ranked) ? ranked : []) {
    if (row && row.ip) { observeRow(p, row, settings, now); observed.add(row.ip) }
  }
  const current = currentRow || rowsByIp.get(currentIp) || null
  if (current && !observed.has(current.ip)) { observeRow(p, current, settings, now); observed.add(current.ip) }
  const priorVerdict = evaluateLastSwitch(p, rowsByIp, currentIp, settings, now)

  const top = Array.isArray(ranked) && ranked[0] ? ranked[0] : null
  const currentExists = !!(currentIp && current)
  const currentReachable = !!(current && current.traceOk === true)
  const currentStatic = !!(current && current.staticOk === true)
  const healthRecovered = health && currentReachable
  if (healthRecovered) p.counters.healthFalseAlarms += 1

  const currentP50 = finite(current?.staticP50Ms ?? current?.p50Ms)
  const currentP90 = finite(current?.staticP90Ms ?? current?.p90Ms)
  const currentEwma = currentIp ? (ewmaOf(p, currentIp) ?? currentP50) : null
  const currentSamples = currentIp ? sampleCount(p, currentIp) : 0

  let challenger = top && top.ip !== currentIp ? top : null
  if (retry) {
    // A retry means the current route just failed. Prefer the best healthy
    // alternative even when the current IP still ranks first on a fresh probe;
    // otherwise repeated retries would keep hitting the failing address.
    challenger = (Array.isArray(ranked) ? ranked : []).find((row) =>
      row && row.ip && row.ip !== currentIp && row.traceOk === true && row.staticOk === true
      && sampleCount(p, row.ip) >= minSamples) || null
  }
  const challengerP50 = finite(challenger?.staticP50Ms ?? challenger?.p50Ms)
  const challengerP90 = finite(challenger?.staticP90Ms ?? challenger?.p90Ms)
  const challengerEwma = challenger ? (ewmaOf(p, challenger.ip) ?? challengerP50) : null
  const challengerSamples = challenger ? sampleCount(p, challenger.ip) : 0
  const improvementPct = currentP50 && challengerP50 ? Math.round((1 - challengerP50 / currentP50) * 1000) / 10 : null
  const ewmaImprovementPct = currentEwma && challengerEwma ? Math.round((1 - challengerEwma / currentEwma) * 1000) / 10 : null
  const windowMedian = (ip) => {
    const list = windowOf(p, ip).map((item) => item.ms).filter(Number.isFinite)
    return list.length ? quantile(list, 0.5) : null
  }
  const currentWindowMedian = currentIp ? windowMedian(currentIp) : null
  const challengerWindowMedian = challenger ? windowMedian(challenger.ip) : null

  let action = 'keep'
  let to = currentIp || ''
  let reasonCode = 'no-candidates'
  let needsConfirm = false
  let confirmed = false
  let healthRecoveredFlag = healthRecovered
  const confirmDelayMs = Math.max(0, Number(settings?.confirmDelayMs) || 0)
  const pendingFreshMs = Math.max(60_000, confirmDelayMs * 5 + 30_000)
  const priorPending = p.pending && now - Number(p.pending.at || 0) <= pendingFreshMs ? p.pending : null
  const pendingMatch = !!(priorPending && challenger && priorPending.to === challenger.ip)
  if (!priorPending && p.pending) p.pending = null

  if (!currentIp || !current) {
    p.pending = null
    if (top && top.traceOk === true) {
      action = 'switch'
      to = top.ip
      reasonCode = currentIp ? 'current-missing' : 'initial-pin'
    } else {
      action = 'keep'
      reasonCode = 'no-candidates'
    }
  } else if (!currentReachable) {
    p.pending = null
    if (top && top.traceOk === true) {
      action = 'switch'
      to = top.ip
      reasonCode = health ? 'health-current-unreachable' : 'current-unreachable'
    } else {
      action = 'keep'
      reasonCode = 'no-candidates-current-unreachable'
    }
  } else if (!currentStatic) {
    // 当前 IP 的 trace 通过，只是静态端点没测到/失败：自动模式保守保留，
    // 手动「一键加速」允许切到静态验证通过的候选。
    p.pending = null
    if ((manual || retry) && challenger && challenger.staticOk === true && challenger.traceOk === true && challengerSamples >= minSamples) {
      action = 'switch'
      to = challenger.ip
      reasonCode = retry ? 'retry-switch' : 'manual-current-degraded'
    } else {
      action = 'keep'
      reasonCode = 'current-degraded'
    }
  } else if (!challenger) {
    p.pending = null
    action = 'keep'
    reasonCode = currentIp ? 'current-best' : 'no-candidates'
  } else if (challenger.staticOk !== true || challenger.traceOk !== true) {
    p.pending = null
    action = 'keep'
    reasonCode = 'challenger-not-static'
  } else {
    const ewmaFaster = currentEwma != null && challengerEwma != null && challengerEwma < currentEwma * ratio
    const p50Faster = currentP50 != null && challengerP50 != null && challengerP50 < currentP50 * ratio
    // P90 允许 5% 的测量噪声容差，避免同一量级被偶然尾部样本卡死。
    const tailOk = currentP90 == null || challengerP90 == null || challengerP90 <= currentP90 * 1.05
    const enoughSamples = challengerSamples >= minSamples && currentSamples >= 1
    // 确认轮额外要求滑动窗口的中位数也明显更快：避免当前 IP 恰好一轮抖动、
    // 而候选恰好一轮走低时被单轮 P50/EWMA 误导。
    const windowFaster = currentWindowMedian != null && challengerWindowMedian != null
      ? challengerWindowMedian < currentWindowMedian * ratio
      : true
    const fasterEvidence = ewmaFaster && p50Faster && tailOk
    const qualifies = fasterEvidence && enoughSamples
    if (retry) {
      p.pending = null
      action = 'switch'
      to = challenger.ip
      reasonCode = 'retry-switch'
    } else if (manual) {
      p.pending = null
      if (qualifies) {
        action = 'switch'
        to = challenger.ip
        reasonCode = 'manual-faster'
      } else if (!ewmaFaster || !p50Faster) {
        reasonCode = 'not-faster'
      } else if (!tailOk) {
        reasonCode = 'tail-worse'
      } else {
        reasonCode = 'insufficient-samples'
      }
    } else if (reason === 'confirm') {
      if (pendingMatch && qualifies && windowFaster) {
        action = 'switch'
        to = challenger.ip
        reasonCode = 'auto-faster'
        confirmed = true
        p.pending = null
      } else {
        p.pending = null
        reasonCode = 'confirm-not-reproduced'
      }
    } else if (pendingMatch) {
      if (qualifies && windowFaster) {
        action = 'switch'
        to = challenger.ip
        reasonCode = 'auto-faster'
        confirmed = true
        p.pending = null
      } else {
        p.pending = null
        reasonCode = qualifies ? 'window-not-faster' : (!fasterEvidence ? 'not-faster' : 'insufficient-samples')
      }
    } else if (!fasterEvidence) {
      const hadPending = !!priorPending
      p.pending = null
      if (reason === 'confirm' && hadPending) reasonCode = 'confirm-not-reproduced'
      else if (!ewmaFaster || !p50Faster) reasonCode = 'not-faster'
      else if (!tailOk) reasonCode = 'tail-worse'
      else reasonCode = 'insufficient-samples'
    } else if (!enoughSamples) {
      if (confirmDelayMs > 0) {
        p.pending = {
          to: challenger.ip,
          at: now,
          attempts: priorPending && priorPending.to === challenger.ip ? priorPending.attempts + 1 : 1,
          reasonCode: 'confirm-needed',
          p50: challengerP50,
          ewma: challengerEwma,
          samples: challengerSamples,
        }
        needsConfirm = true
        reasonCode = 'confirm-needed'
      } else {
        reasonCode = 'insufficient-samples'
      }
    } else if (confirmDelayMs > 0) {
      // 第一轮证据：先挂起，confirmDelayMs 后只补一轮确认；不再固定等 8 秒。
      p.pending = {
        to: challenger.ip,
        at: now,
        attempts: priorPending && priorPending.to === challenger.ip ? priorPending.attempts + 1 : 1,
        reasonCode: 'confirm-needed',
        p50: challengerP50,
        ewma: challengerEwma,
        samples: challengerSamples,
      }
      needsConfirm = true
      reasonCode = 'confirm-needed'
    } else {
      // 显式关闭确认延迟：单轮满足所有安全条件即切换。
      action = 'switch'
      to = challenger.ip
      reasonCode = 'auto-faster'
      confirmed = true
    }
  }

  if (action === 'switch' && to === currentIp) action = 'keep'
  const prevIp = currentIp || ''
  const isRealSwitch = action === 'switch' && to && to !== prevIp
  if (isRealSwitch) {
    p.pending = null
    if (prevIp) {
      p.counters.switches += 1
      if (manual) p.counters.manualSwitches += 1
      else if (retry) p.counters.retrySwitches = (p.counters.retrySwitches || 0) + 1
      else p.counters.autoSwitches += 1
    }
    if (!manual && !retry && prevIp) {
      p.lastSwitch = {
        from: prevIp,
        to,
        at: now,
        reason,
        reasonCode,
        marginPct: Number(marginPct) || 0,
        fromP50: currentP50,
        toP50: challengerP50,
        fromEwma: currentEwma,
        toEwma: challengerEwma,
        fromP90: currentP90,
        toP90: challengerP90,
        fromSamples: currentSamples,
        toSamples: challengerSamples,
        verdict: 'pending',
        verdictAt: 0,
        verdictReason: '',
      }
    } else if (manual || retry) {
      p.lastSwitch = null
    }
  } else if (action === 'keep') {
    p.counters.keeps += 1
  }
  p.counters.decisions += 1
  p.updatedAt = now

  const curSummary = rowSummary(current)
  if (curSummary) {
    curSummary.ewmaMs = currentEwma
    curSummary.samples = currentSamples
  }
  const chSummary = rowSummary(challenger)
  if (chSummary) {
    chSummary.ewmaMs = challengerEwma
    chSummary.samples = challengerSamples
  }
  const decision = {
    at: now,
    mode: retry ? 'retry' : manual ? 'manual' : 'auto',
    reason,
    action: isRealSwitch ? 'switch' : 'keep',
    from: prevIp,
    to: isRealSwitch ? to : prevIp,
    reasonCode,
    marginPct: Number(marginPct) || 0,
    minSamples,
    improvementPct,
    ewmaImprovementPct,
    current: curSummary,
    challenger: chSummary,
    needsConfirm,
    confirmed,
    pending: p.pending ? { to: p.pending.to, attempts: p.pending.attempts, at: p.pending.at } : null,
    healthRecovered: healthRecoveredFlag,
    priorVerdict: priorVerdict ? { from: priorVerdict.from, to: priorVerdict.to, verdict: priorVerdict.verdict, reason: priorVerdict.verdictReason } : null,
  }
  appendLog(p, decision, settings)
  return { policy: p, decision, switch: isRealSwitch, to: isRealSwitch ? to : prevIp, challenger }
}
