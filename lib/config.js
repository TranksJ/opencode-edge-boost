// opencode-edge-boost / 策略参数
//
// 所有阈值集中在这里，既可被 state.settings 覆盖，也可通过设置页/edge_ip 的
// config 动作修改；非法值会被钳制回安全范围。默认值对应 R1-R5 的推荐策略。
export const DEFAULT_SETTINGS = Object.freeze({
  // 候选生成
  maxCandidates: 32,
  historyLimit: 10,
  historyMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
  historyFreshMs: 60 * 60 * 1000,
  candidateBudgetMs: 1800,
  dnsTimeoutMs: 1200,
  segmentPerRange: 2,
  systemLimit: 4,
  otherPluginLimit: 2,

  // 分阶段探测
  tcpTimeoutMs: 800,
  tcpConcurrency: 32,
  traceTimeoutMs: 3000,
  traceConcurrency: 24,
  traceStageBudgetMs: 2600,
  staticPath: '/robots.txt',
  staticSamples: 3,
  staticShortlist: 5,
  staticTimeoutMs: 2200,
  staticConcurrency: 6,
  staticStageBudgetMs: 2600,
  runBudgetMs: 10000,

  // 评分
  coloPriorStepMs: 8,
  coloPriorCapMs: 64,
  p90Weight: 0.35,
  uncertaintyPenaltyMs: 80,

  // 自动切换
  autoSwitchMarginPct: 25,
  manualSwitchMarginPct: 10,
  autoMinSamples: 3,
  manualMinSamples: 3,
  ewmaAlpha: 0.4,
  sampleWindow: 9,
  sampleMaxAgeMs: 20 * 60 * 1000,
  misSwitchWindowMs: 10 * 60 * 1000,
  confirmDelayMs: 2000,

  // 健康检查 / 回滚
  healthIntervalMs: 90 * 1000,
  healthTimeoutMs: 4000,
  healthFailThreshold: 2,
  healthRetryDelayMs: 1500,
  healthBackoffInitialMs: 30 * 1000,
  healthBackoffMaxMs: 15 * 60 * 1000,
  healthRollback: true,
  postSwitchCheckDelayMs: 3000,

  // 定时与诊断
  autoIntervalMs: 10 * 60 * 1000,
  networkCheckMs: 30 * 1000,
  verifyAfterSelect: true,
  bypassWarn: true,
  maxHistoryEntries: 64,
  maxDecisionLog: 30,
  maxHealthLog: 20,
  maxDiagnosticCandidates: 12,
})

export const STATIC_PATHS = ['/robots.txt', '/favicon.ico', '/cdn-cgi/trace']

const RULES = {
  maxCandidates: [8, 64],
  historyLimit: [0, 24],
  historyMaxAgeMs: [60 * 60 * 1000, 30 * 24 * 60 * 60 * 1000],
  historyFreshMs: [60 * 1000, 24 * 60 * 60 * 1000],
  candidateBudgetMs: [300, 5000],
  dnsTimeoutMs: [200, 3000],
  segmentPerRange: [1, 4],
  systemLimit: [0, 8],
  otherPluginLimit: [0, 4],
  tcpTimeoutMs: [200, 3000],
  tcpConcurrency: [4, 48],
  traceTimeoutMs: [500, 8000],
  traceConcurrency: [4, 40],
  traceStageBudgetMs: [500, 8000],
  staticSamples: [3, 9],
  staticShortlist: [3, 12],
  staticTimeoutMs: [500, 8000],
  staticConcurrency: [2, 16],
  staticStageBudgetMs: [500, 8000],
  runBudgetMs: [3000, 30000],
  coloPriorStepMs: [0, 50],
  coloPriorCapMs: [0, 300],
  p90Weight: [0, 1],
  uncertaintyPenaltyMs: [0, 300],
  autoSwitchMarginPct: [5, 60],
  manualSwitchMarginPct: [0, 50],
  autoMinSamples: [1, 15],
  manualMinSamples: [1, 10],
  ewmaAlpha: [0.1, 0.9],
  sampleWindow: [3, 30],
  sampleMaxAgeMs: [60 * 1000, 2 * 60 * 60 * 1000],
  misSwitchWindowMs: [60 * 1000, 60 * 60 * 1000],
  confirmDelayMs: [0, 15000],
  healthIntervalMs: [15 * 1000, 10 * 60 * 1000],
  healthTimeoutMs: [1000, 15000],
  healthFailThreshold: [1, 5],
  healthRetryDelayMs: [200, 15000],
  healthBackoffInitialMs: [5 * 1000, 5 * 60 * 1000],
  healthBackoffMaxMs: [60 * 1000, 60 * 60 * 1000],
  postSwitchCheckDelayMs: [500, 30000],
  autoIntervalMs: [60 * 1000, 60 * 60 * 1000],
  networkCheckMs: [10 * 1000, 5 * 60 * 1000],
  maxHistoryEntries: [16, 256],
  maxDecisionLog: [5, 100],
  maxHealthLog: [5, 100],
  maxDiagnosticCandidates: [4, 32],
}

// 这些阈值是 0–1 / 0.1–0.9 的小数；其余阈值按整数毫秒/百分比处理。
const FRACTIONAL_KEYS = new Set(['p90Weight', 'ewmaAlpha'])
export const BOOLEAN_KEYS = ['healthRollback', 'verifyAfterSelect', 'bypassWarn']
export const EDITABLE_KEYS = [
  'autoSwitchMarginPct', 'manualSwitchMarginPct', 'autoMinSamples', 'manualMinSamples',
  'healthIntervalMs', 'healthFailThreshold', 'healthRetryDelayMs', 'runBudgetMs',
  'traceTimeoutMs', 'staticSamples', 'coloPriorCapMs', 'confirmDelayMs',
]

function clampNumber(key, value) {
  const range = RULES[key]
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  if (!range) return n
  if (FRACTIONAL_KEYS.has(key)) {
    return Math.min(range[1], Math.max(range[0], Math.round(n * 100) / 100))
  }
  return Math.min(range[1], Math.max(range[0], Math.round(n)))
}

/**
 * 合并默认值 + 用户覆盖，返回一个干净、受限的 settings 对象。
 * 未知键被忽略；非法数字回退到 base 或默认值。
 */
export function normalizeSettings(input, base = DEFAULT_SETTINGS) {
  const out = { ...DEFAULT_SETTINGS, ...(base && typeof base === 'object' ? base : {}) }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (!(key in input)) continue
    if (BOOLEAN_KEYS.includes(key)) {
      out[key] = Boolean(input[key])
      continue
    }
    if (key === 'staticPath') {
      const value = String(input[key] || '')
      if (STATIC_PATHS.includes(value)) out[key] = value
      continue
    }
    const n = clampNumber(key, input[key])
    if (n != null) out[key] = n
  }
  // 阈值间的约束：自动切换至少需要 1 个样本，确认延迟不能超过自动间隔。
  out.healthBackoffMaxMs = Math.max(out.healthBackoffInitialMs, out.healthBackoffMaxMs)
  out.confirmDelayMs = Math.min(out.confirmDelayMs, out.autoIntervalMs)
  return out
}

/** 设置页只允许改一组安全、常用的阈值；其余仍可通过 state.settings 配置。 */
export function applySettingsPatch(current, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { settings: normalizeSettings(current), changed: [] }
  }
  const clean = {}
  for (const key of EDITABLE_KEYS) if (key in patch) clean[key] = patch[key]
  const settings = normalizeSettings(clean, normalizeSettings(current))
  const changed = EDITABLE_KEYS.filter((key) => settings[key] !== normalizeSettings(current)[key])
  return { settings, changed }
}

export function publicSettings(settings) {
  const safe = normalizeSettings(settings)
  const out = {}
  for (const key of EDITABLE_KEYS) out[key] = safe[key]
  out.staticPath = safe.staticPath
  out.healthRollback = safe.healthRollback
  out.bypassWarn = safe.bypassWarn
  return out
}

export const SETTING_LABELS = {
  autoSwitchMarginPct: '自动切换阈值（新 IP 至少快 %）',
  manualSwitchMarginPct: '手动切换阈值（新 IP 至少快 %）',
  autoMinSamples: '自动切换最小样本数',
  manualMinSamples: '手动切换最小样本数',
  healthIntervalMs: '健康检查间隔（ms）',
  healthFailThreshold: '连续失败阈值',
  healthRetryDelayMs: '失败后快速复核间隔（ms）',
  runBudgetMs: '单轮优选总预算（ms）',
  traceTimeoutMs: 'trace 阶段超时（ms）',
  staticSamples: '小静态端点样本数',
  coloPriorCapMs: '近区 colo 先验最大补偿（ms）',
  confirmDelayMs: '补充确认延迟（ms，0=不等待）',
}
