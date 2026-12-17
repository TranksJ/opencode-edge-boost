// opencode-edge-boost / 模型流式测速
//
// 直接走 DSH 的 ctx.llm.stream，与 Agent 使用同一套适配器、凭据和端点，
// 不自己拼密钥、不猜协议。TTFT 从发起请求量到首个 text/reasoning 增量，
// tok/s 只看「首 token → 结束」的解码段；两者分开报，不混成一个「速度」。
import crypto from 'node:crypto'

export const MIN_TOKENS = 32
export const MIN_DECODE_MS = 200
export const MIN_RUNS = 2
export const MAX_SPREAD_PCT = 60

const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (sorted.length === 0) return null
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) * 10) / 20
}

/** 把多轮结果压成一行结论；单轮的波动必须如实说出来。 */
export function summarize(runs) {
  const list = Array.isArray(runs) ? runs.filter(Boolean) : []
  const ok = list.filter((run) => run.ok)
  const usable = ok.filter((run) => run.tps != null && run.outputTokens >= MIN_TOKENS && run.decodeMs >= MIN_DECODE_MS)
  const tpsList = usable.map((run) => run.tps)
  const ttftList = ok.map((run) => run.ttftMs).filter((value) => value != null)
  const spread = tpsList.length > 1
    ? Math.round(((Math.max(...tpsList) - Math.min(...tpsList)) / Math.max(1, median(tpsList))) * 100)
    : 0
  const unstable = tpsList.length > 1 && spread > MAX_SPREAD_PCT
  return {
    runs: list.length,
    ok: ok.length,
    usable: usable.length,
    unstable,
    medianTps: median(tpsList),
    minTps: tpsList.length ? Math.min(...tpsList) : null,
    maxTps: tpsList.length ? Math.max(...tpsList) : null,
    medianTtftMs: median(ttftList),
    spreadPct: spread,
    reliable: usable.length >= MIN_RUNS && !unstable,
    last: ok.length ? ok[ok.length - 1] : (list[0] || null),
    error: ok.length === 0 && list.length ? (list[0].error || 'error') : '',
  }
}

function classifyError(error) {
  const text = String(error || '')
  if (!text) return 'error'
  return text.slice(0, 80)
}

/**
 * 发起一次会消耗少量 token 的流式请求。
 * 任何失败只返回短分类原因，不把响应正文带回界面或状态文件。
 */
export async function measureStream(llm, { provider, model, maxTokens = 160, prompt, timeoutMs = 15000 } = {}) {
  const started = process.hrtime.bigint()
  const now = () => Number(process.hrtime.bigint() - started) / 1e6
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new Error('timeout'))
  }, Math.max(1000, timeoutMs))
  timer.unref?.()

  let firstAt = null
  let prevAt = null
  let gapMax = 0
  let outputTokens = null
  let finishKind = ''
  let error = ''
  let status = null
  let textLength = 0
  try {
    for await (const chunk of llm.stream({
      provider,
      model,
      maxTokens,
      // opencode.ai 要求每个请求带 x-opencode-session；pi-ai 适配器只在
      // GenerateOptions 带 sessionId 时才会自动加这个头。
      sessionId: 'edge-bench-' + crypto.randomUUID().slice(0, 18),
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt || '用三句话解释什么是 TCP 三次握手。' }] }],
      signal: controller.signal,
    })) {
      const at = now()
      if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
        if (chunk.text) {
          if (firstAt == null) firstAt = at
          if (prevAt != null) gapMax = Math.max(gapMax, at - prevAt)
          prevAt = at
          textLength += chunk.text.length
        }
      } else if (chunk.type === 'usage') {
        if (chunk.usage && Number.isSafeInteger(chunk.usage.outputTokens)) outputTokens = chunk.usage.outputTokens
      } else if (chunk.type === 'finish') {
        finishKind = chunk.reason?.kind || ''
        if (finishKind === 'error' || finishKind === 'aborted') {
          const failure = chunk.reason?.failure || {}
          error = failure.code || failure.message || finishKind
          if (Number.isInteger(failure.status)) status = failure.status
        }
      }
    }
  } catch (cause) {
    error = cause?.code || cause?.message || 'error'
  } finally {
    clearTimeout(timer)
  }
  const finishedAt = now()
  if (!error && finishKind && !['stop', 'max-tokens', 'tool-calls'].includes(finishKind)) error = finishKind
  if (!error && firstAt == null) error = 'no-token'
  if (timedOut) error = 'timeout'
  if (firstAt == null && !error) error = 'no-token'

  const decodeMs = firstAt != null ? Math.max(0, finishedAt - firstAt) : null
  const tps = decodeMs != null && decodeMs > 0 && outputTokens
    ? Math.round((outputTokens / decodeMs) * 1000 * 10) / 10
    : null
  return {
    ok: !error,
    provider,
    model,
    status,
    ttftMs: firstAt == null ? null : Math.round(firstAt),
    decodeMs: decodeMs == null ? null : Math.round(decodeMs),
    totalMs: Math.round(finishedAt),
    outputTokens,
    tps,
    gapMax: Math.round(gapMax),
    textLength,
    finishKind,
    ...(error ? { error: classifyError(error) } : {}),
  }
}
