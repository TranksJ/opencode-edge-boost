// opencode-edge-boost / 单轮优选引擎（R2）
//
// 把候选生成、分阶段探测、排名串成一个可测试、可基准对比的入口。
// 不读写 state.json、不改 hosts、不调用模型；由 index.js 负责持久化与切换策略。
import { generateCandidates, recordHistory } from './candidates.js'
import { probeStaged } from './stages.js'
import { rankCandidates } from './rank.js'

const nowMs = () => Number(process.hrtime.bigint()) / 1e6

/**
 * 跑一轮完整优选（不包含切换决策，决策在 R4 的 policy 中）。
 *
 * @param {object} opts
 * @param {string} [opts.host]
 * @param {object} opts.settings normalized settings
 * @param {string} [opts.pinnedIp]
 * @param {object} [opts.history]
 * @param {number} [opts.now]
 * @param {object} [opts.candidateDeps]
 * @param {object} [opts.probeDeps]
 * @param {(entries: object[], settings: object) => object[]} [opts.rank] 允许测试/回放注入排名函数
 */
export async function selectEdge({
  host = 'opencode.ai',
  settings,
  pinnedIp = '',
  history = {},
  now = Date.now(),
  candidateDeps = {},
  probeDeps = {},
  rank = rankCandidates,
} = {}) {
  const startedAt = now
  const t0 = nowMs()
  const elapsed = () => Math.round(nowMs() - t0)

  const candidateResult = await generateCandidates({
    host,
    settings,
    pinnedIp,
    history,
    now,
    ...candidateDeps,
  })
  const generateMs = elapsed()
  const probeBudgetMs = Math.max(300, Number(settings?.runBudgetMs || 10000) - generateMs)
  const probe = await probeStaged({
    host,
    candidates: candidateResult.candidates,
    pinnedIp,
    settings,
    budgetMs: probeBudgetMs,
    deps: probeDeps,
  })

  const eligibleIps = new Set(probe.eligible.map((row) => row.ip))
  const entries = probe.details
    .filter((row) => eligibleIps.has(row.ip))
    .map((row) => ({
      ...row,
      source: row.source || 'unknown',
      colo: row.traceColo || '',
      firstByteMs: row.staticP50Ms ?? row.traceTtfbMs ?? null,
      p90Ms: row.staticP90Ms ?? row.traceTtfbMs ?? null,
      rtt: row.tcpMs ?? null,
      rankStage: row.staticOk ? 'static' : 'trace',
    }))
  const ranked = rank(entries, settings)
  const updatedHistory = recordHistory(history, probe.observations, settings, { now })
  const durationMs = elapsed()
  const selected = ranked[0] || null
  const traceSuccessRatePct = probe.trace.passRatePct

  return {
    host,
    startedAt,
    finishedAt: now + durationMs,
    durationMs,
    settings,
    candidateInfo: candidateResult.info,
    candidates: candidateResult.candidates,
    details: probe.details,
    history: updatedHistory,
    observations: probe.observations,
    ranked,
    selected,
    best: selected,
    degraded: probe.degraded,
    trace: {
      ...probe.trace,
      successRatePct: traceSuccessRatePct,
      selectedStrictOk: selected ? selected.traceOk === true : null,
    },
    static: probe.static,
    stages: {
      generate: {
        durationMs: generateMs,
        counts: candidateResult.info.counts,
        budgetExceeded: candidateResult.info.budgetExceeded,
        systemTimedOut: candidateResult.info.system.timedOut,
      },
      tcp: probe.stages.tcp,
      trace: probe.stages.trace,
      static: probe.stages.static,
      probeMs: probe.durationMs,
      totalMs: durationMs,
    },
    counts: {
      candidates: candidateResult.candidates.length,
      ...probe.counts,
      eligible: entries.length,
    },
    budget: {
      runBudgetMs: Number(settings?.runBudgetMs || 10000),
      generationMs: generateMs,
      probeBudgetMs,
      totalMs: durationMs,
      exceeded: !!(candidateResult.info.budgetExceeded || probe.budgetExceeded),
      stageBudgetHit: !!probe.stageBudgetHit,
    },
    shortlistIps: probe.shortlistIps,
  }
}
