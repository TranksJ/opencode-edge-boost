// opencode-edge-boost / 候选评分（R3）
//
// 旧 rankAddresses 把近区 colo 当硬第一排序键，近区慢 IP 会压过实测更快的 IP。
// 新评分把 colo 降级成有上限的先验罚时，主排序改为实测静态首字节：
//
//   score = P50 + p90Weight * (P90 - P50) + 置信度罚时 + colo 先验罚时
//
// 同 colo 时先验相同，因此实际按 P50、P90 尾部与样本置信度排序；不同 colo 时
// 先验最多只能补偿 coloPriorCapMs（默认 64 ms），不可能长期掩盖几百毫秒的差距。
// 评分只使用链路/静态端点数据，绝不读取模型 TTFT 或 speed 数据。
import { NEAR_COLOS } from './probe.js'
import { confidenceOf, roundMs } from './stats.js'

const finite = (value) => (value != null && Number.isFinite(Number(value)) ? Number(value) : null)

/** 近区 colo 先验：越靠前罚时越小；未知/远端 colo 封顶。只当先验，不硬分桶。 */
export function coloPriorMs(colo, settings) {
  const step = Math.max(0, Number(settings?.coloPriorStepMs) || 0)
  const cap = Math.max(0, Number(settings?.coloPriorCapMs) || 0)
  const normalized = String(colo || '').toUpperCase()
  const index = NEAR_COLOS.indexOf(normalized)
  const rank = index === -1 ? NEAR_COLOS.length : index
  return Math.min(cap, Math.round(rank * step * 10) / 10)
}

function candidateP50(entry) {
  return finite(entry.staticP50Ms) ?? finite(entry.traceTtfbMs) ?? finite(entry.firstByteMs)
}

function candidateP90(entry, p50) {
  return finite(entry.staticP90Ms) ?? finite(entry.traceTtfbMs) ?? p50
}

/**
 * 给一个候选打分，返回原字段的副本 + 评分明细。
 * 样本数 = 静态阶段有效样本数；trace-fallback 时按 1 个样本处理并按
 * uncertaintyPenaltyMs 罚时，避免低置信样本仅凭一次 trace 排名靠前。
 */
export function scoreCandidate(entry, settings) {
  const p50 = candidateP50(entry)
  const p90 = candidateP90(entry, p50)
  const minSamples = Math.max(2, Number(settings?.staticSamples) || 3)
  const n = entry.staticOk ? Math.max(0, Number(entry.staticValidSamples) || 0) : 1
  const confidence = confidenceOf({ n, minSamples, p50, p90 })
  const p90Weight = Math.min(1, Math.max(0, Number(settings?.p90Weight) || 0))
  const tailPenaltyMs = p50 != null && p90 != null ? roundMs(p90Weight * Math.max(0, p90 - p50)) : 0
  const uncertaintyPenaltyMs = Math.round((1 - confidence) * Math.max(0, Number(settings?.uncertaintyPenaltyMs) || 0) * 10) / 10
  const coloPriorMsValue = coloPriorMs(entry.colo || entry.traceColo, settings)
  const score = p50 != null
    ? Math.round((p50 + (tailPenaltyMs || 0) + uncertaintyPenaltyMs + coloPriorMsValue) * 10) / 10
    : Number.POSITIVE_INFINITY
  return {
    ...entry,
    p50Ms: p50,
    p90Ms: p90,
    sampleCount: n,
    confidence: Math.round(confidence * 1000) / 1000,
    tailPenaltyMs,
    uncertaintyPenaltyMs,
    coloPriorMs: coloPriorMsValue,
    score,
    // 兼容旧字段：firstByteMs 仍是实测 P50；旧 UI/工具不读 score 也能显示。
    firstByteMs: p50,
    rtt: finite(entry.tcpMs) ?? finite(entry.rtt),
  }
}

/** 排序：score → P50 → P90 → 置信度降序 → TCP → trace TTFB → IP。 */
export function rankCandidates(entries, settings) {
  const scored = (Array.isArray(entries) ? entries : [])
    .filter((entry) => entry && entry.ip)
    .map((entry) => scoreCandidate(entry, settings))
  scored.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score
    const av = a.p50Ms ?? Number.POSITIVE_INFINITY
    const bv = b.p50Ms ?? Number.POSITIVE_INFINITY
    if (av !== bv) return av - bv
    const ap = a.p90Ms ?? Number.POSITIVE_INFINITY
    const bp = b.p90Ms ?? Number.POSITIVE_INFINITY
    if (ap !== bp) return ap - bp
    if (a.confidence !== b.confidence) return b.confidence - a.confidence
    const at = a.tcpMs ?? Number.POSITIVE_INFINITY
    const bt = b.tcpMs ?? Number.POSITIVE_INFINITY
    if (at !== bt) return at - bt
    const atr = a.traceTtfbMs ?? Number.POSITIVE_INFINITY
    const btr = b.traceTtfbMs ?? Number.POSITIVE_INFINITY
    if (atr !== btr) return atr - btr
    return String(a.ip).localeCompare(String(b.ip))
  })
  return scored
}

/** 评分摘要，供诊断/测试解释“为什么选它”。 */
export function explainRank(entry) {
  if (!entry) return ''
  return `score=${entry.score} (P50 ${entry.p50Ms} + P90尾 ${entry.tailPenaltyMs} + 置信度 ${entry.uncertaintyPenaltyMs} + colo先验 ${entry.coloPriorMs}; n=${entry.sampleCount}, conf=${entry.confidence})`
}
