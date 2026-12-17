// opencode-edge-boost / 小样本统计
// 所有延迟排序都用同一口径：线性插值分位数（P50 即中位数，P90 见下）。
// 注意：样本少时 P90 只是保守估计，必须和置信度一起看。
export function quantile(values, p) {
  const sorted = (values || []).map(Number).filter(Number.isFinite).sort((a, b) => a - b)
  if (!sorted.length) return null
  if (sorted.length === 1) return sorted[0]
  const pos = (sorted.length - 1) * p
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

export function roundMs(value) {
  return value == null || !Number.isFinite(Number(value)) ? null : Math.round(Number(value))
}

export function summarize(values) {
  const clean = (values || []).map(Number).filter(Number.isFinite)
  if (!clean.length) return { n: 0, min: null, p50: null, p90: null, max: null, mean: null }
  const sum = clean.reduce((a, b) => a + b, 0)
  return {
    n: clean.length,
    min: Math.round(Math.min(...clean)),
    p50: roundMs(quantile(clean, 0.5)),
    p90: roundMs(quantile(clean, 0.9)),
    max: Math.round(Math.max(...clean)),
    mean: Math.round(sum / clean.length),
  }
}

/** 样本置信度：样本数不足时按比例惩罚；波动越大置信度越低。 */
export function confidenceOf({ n = 0, minSamples = 3, p50 = null, p90 = null } = {}) {
  if (!Number.isFinite(Number(n)) || n <= 0) return 0
  const countFactor = Math.min(1, n / Math.max(1, minSamples))
  const spread = p50 != null && p90 != null && p50 > 0 ? Math.max(0, p90 - p50) / p50 : 0
  const spreadFactor = 1 / (1 + Math.max(0, spread - 0.35))
  return Math.max(0, Math.min(1, countFactor * spreadFactor))
}
