// opencode-edge-boost / 分阶段探测（R2）
//
//   TCP 并发快筛 → TLS + HTTP /cdn-cgi/trace 严格验证 → 复用连接的 /robots.txt 首字节采样
//
// 每一阶段都有超时和淘汰；整个探测受 run 预算限制。短列表中的当前 pin 会被
// 强制纳入，保证自动切换决策至少能拿到当前 IP 的同类实测数据。
import { tcpProbe as defaultTcpProbe, traceProbe as defaultTraceProbe, staticSamples as defaultStaticSamples } from './transport.js'

const nowMs = () => Number(process.hrtime.bigint()) / 1e6

function bump(map, key) {
  const k = String(key || 'error')
  map[k] = (map[k] || 0) + 1
}

async function runPool(items, concurrency, worker) {
  const list = Array.isArray(items) ? items : []
  if (!list.length) return
  let cursor = 0
  const width = Math.max(1, Math.min(Number(concurrency) || 1, list.length))
  await Promise.all(Array.from({ length: width }, async () => {
    while (cursor < list.length) {
      const item = list[cursor++]
      await worker(item)
    }
  }))
}

function closeLink(row) {
  if (row && row._link) {
    try { row._link.close?.() } catch {}
    row._link = null
  }
}

/**
 * @param {object} opts
 * @param {string} opts.host
 * @param {Array<{ip:string,source:string}>} opts.candidates
 * @param {string} [opts.pinnedIp]
 * @param {object} opts.settings normalized settings
 * @param {number} opts.budgetMs remaining budget for all probe stages
 * @param {object} [opts.deps] injectable { tcpProbe, traceProbe, staticSamples }
 */
export async function probeStaged({ host, candidates, pinnedIp = '', settings, budgetMs = 8000, deps = {} } = {}) {
  const tcp = deps.tcpProbe || defaultTcpProbe
  const trace = deps.traceProbe || defaultTraceProbe
  const staticProbe = deps.staticSamples || defaultStaticSamples
  const startedAt = nowMs()
  const deadline = startedAt + Math.max(300, Number(budgetMs) || 8000)
  const remaining = () => Math.max(0, deadline - nowMs())
  const rows = (candidates || []).map((item) => ({
    ip: item.ip,
    source: item.source || 'unknown',
    history: item.history || null,
    stage: 'pending',
    tcpOk: false,
    tcpMs: null,
    error: '',
    rejectedAt: '',
    traceOk: false,
    traceTtfbMs: null,
    traceStatus: 0,
    traceColo: '',
    traceReason: '',
    remoteAddress: '',
    remoteMatchesPin: false,
    tlsMs: null,
    staticOk: false,
    staticP50Ms: null,
    staticP90Ms: null,
    staticValidSamples: 0,
    staticSamples: [],
    staticError: '',
    staticConnections: 0,
    _link: null,
  }))

  // ---------- 阶段 1：TCP 并发快筛 ----------
  const stage1 = { attempted: 0, passed: 0, failed: 0, timeoutMs: settings.tcpTimeoutMs, errors: {}, durationMs: 0 }
  const stage1Start = nowMs()
  await runPool(rows, settings.tcpConcurrency, async (row) => {
    const rem = remaining()
    if (rem < 80) {
      row.rejectedAt = 'budget'
      row.error = 'budget'
      stage1.attempted++
      stage1.failed++
      bump(stage1.errors, 'budget')
      return
    }
    stage1.attempted++
    let result
    try {
      result = await tcp(row.ip, { port: 443, timeout: Math.max(50, Math.min(settings.tcpTimeoutMs, rem)) })
    } catch (e) {
      result = { ok: false, tcpMs: null, error: String(e?.code || e?.message || 'error').slice(0, 48) }
    }
    row.tcpMs = result.tcpMs ?? null
    row.tcpOk = !!result.ok
    if (row.tcpOk) {
      row.stage = 'tcp'
      stage1.passed++
    } else {
      row.error = result.error || 'tcp-failed'
      row.rejectedAt = 'tcp'
      stage1.failed++
      bump(stage1.errors, row.error)
    }
  })
  stage1.durationMs = Math.round(nowMs() - stage1Start)

  // ---------- 阶段 2：TLS + /cdn-cgi/trace 严格验证 ----------
  // 一旦已经拿到足够多的通过者（短列表 + 余量）且当前 pin 已有结果，就中止
  // 仍在等待的慢候选：它们的 TTFB 已经大于已通过者，不可能进入短列表。
  const shortlistSize = Math.max(1, Math.min(12, Number(settings.staticShortlist) || 5))
  const earlyStop = new AbortController()
  const stage2 = {
    attempted: 0, passed: 0, failed: 0, aborted: 0, strictOk: 0,
    timeoutMs: settings.traceTimeoutMs, errors: {}, durationMs: 0, budgetHit: false,
  }
  const tcpPassed = rows.filter((row) => row.tcpOk)
  const enoughTrace = Math.min(tcpPassed.length, Math.max(2, shortlistSize + 1))
  let pinnedTraceSettled = !pinnedIp || !tcpPassed.some((row) => row.ip === pinnedIp)
  const maybeStopTrace = () => {
    if (stage2.passed >= enoughTrace && pinnedTraceSettled) earlyStop.abort()
  }
  const traceStageBudgetMs = Math.max(200, Math.min(remaining(), Number(settings.traceStageBudgetMs) || 2600))
  const traceTimer = setTimeout(() => {
    stage2.budgetHit = true
    earlyStop.abort()
  }, traceStageBudgetMs)
  traceTimer.unref?.()
  const stage2Start = nowMs()
  await runPool(tcpPassed, settings.traceConcurrency, async (row) => {
    if (earlyStop.signal.aborted) {
      row.rejectedAt = 'early-stop'
      row.error = 'early-stop'
      row.stage = 'skipped'
      stage2.aborted++
      return
    }
    const rem = remaining()
    if (rem < 150) {
      row.rejectedAt = 'budget'
      row.error = 'budget'
      stage2.attempted++
      stage2.failed++
      bump(stage2.errors, 'budget')
      return
    }
    stage2.attempted++
    let result
    try {
      result = await trace(row.ip, {
        host,
        timeout: Math.max(150, Math.min(settings.traceTimeoutMs, rem)),
        keepAlive: true,
        signal: earlyStop.signal,
      })
    } catch (e) {
      result = { ok: false, err: String(e?.code || e?.message || 'error').slice(0, 48), stage: 'trace' }
    }
    row.tcpMs = result.tcpMs ?? row.tcpMs
    row.tlsMs = result.tlsMs ?? null
    row.traceTtfbMs = result.ttfbMs ?? null
    row.traceStatus = Number(result.status) || 0
    row.traceColo = String(result.colo || '')
    row.traceReason = result.traceReason || result.err || ''
    row.remoteAddress = String(result.remoteAddress || '')
    row.remoteMatchesPin = !!result.remoteMatchesPin
    row.traceOk = !!result.ok && result.traceOk !== false
    if (row.ip === pinnedIp) pinnedTraceSettled = true
    if (row.traceOk) {
      row.stage = 'trace'
      row._link = result.link || null
      stage2.passed++
      stage2.strictOk++
      maybeStopTrace()
    } else if (result.aborted || earlyStop.signal.aborted) {
      row.rejectedAt = 'early-stop'
      row.error = 'early-stop'
      stage2.aborted++
      closeLink(row)
      maybeStopTrace()
    } else {
      row.error = result.err || result.traceReason || 'trace-failed'
      row.rejectedAt = 'trace'
      stage2.failed++
      bump(stage2.errors, row.error)
      closeLink(row)
      maybeStopTrace()
    }
  })
  clearTimeout(traceTimer)
  stage2.durationMs = Math.round(nowMs() - stage2Start)

  // ---------- 短列表：按 trace 首字节 + 强制纳入当前 pin ----------
  const traceRows = rows.filter((row) => row.traceOk)
  const byTrace = [...traceRows].sort((a, b) => {
    const av = a.traceTtfbMs ?? Number.POSITIVE_INFINITY
    const bv = b.traceTtfbMs ?? Number.POSITIVE_INFINITY
    if (av !== bv) return av - bv
    return (a.tcpMs ?? Number.POSITIVE_INFINITY) - (b.tcpMs ?? Number.POSITIVE_INFINITY)
  })
  const shortlist = byTrace.slice(0, shortlistSize)
  if (pinnedIp) {
    const current = traceRows.find((row) => row.ip === pinnedIp)
    if (current && !shortlist.includes(current)) shortlist.push(current)
  }
  for (const row of traceRows) if (!shortlist.includes(row)) closeLink(row)

  // ---------- 阶段 3：复用连接的静态端点 warm TTFB 采样 ----------
  const stage3 = {
    shortlist: shortlist.length,
    attempted: 0,
    passed: 0,
    failed: 0,
    samples: settings.staticSamples,
    path: settings.staticPath,
    timeoutMs: settings.staticTimeoutMs,
    errors: {},
    durationMs: 0,
    budgetHit: false,
  }
  const stage3Start = nowMs()
  const stage3Deadline = Math.min(deadline, stage3Start + Math.max(300, Number(settings.staticStageBudgetMs) || 2600))
  await runPool(shortlist, settings.staticConcurrency, async (row) => {
    const rem = Math.max(0, stage3Deadline - nowMs())
    if (rem < 120 || !row._link) {
      row.staticError = rem < 120 ? 'budget' : 'no-connection'
      row.staticOk = false
      row.rejectedAt = 'static'
      stage3.attempted++
      stage3.failed++
      bump(stage3.errors, row.staticError)
      closeLink(row)
      return
    }
    stage3.attempted++
    let result
    try {
      result = await staticProbe(row._link, {
        ip: row.ip,
        host,
        path: settings.staticPath,
        samples: settings.staticSamples,
        timeout: Math.max(120, Math.min(settings.staticTimeoutMs, rem)),
        deadline: stage3Deadline,
      })
    } catch (e) {
      result = { staticOk: false, p50Ms: null, p90Ms: null, validSamples: 0, samples: [], error: String(e?.code || e?.message || 'error').slice(0, 48) }
    }
    closeLink(row)
    row.staticOk = !!result.staticOk
    row.staticP50Ms = result.p50Ms ?? null
    row.staticP90Ms = result.p90Ms ?? null
    row.staticValidSamples = result.validSamples ?? 0
    row.staticSamples = Array.isArray(result.samples) ? result.samples : []
    row.staticError = result.error || ''
    row.staticConnections = result.connections ?? 0
    if (result.deadlineHit) stage3.budgetHit = true
    if (row.staticOk) {
      row.stage = 'static'
      stage3.passed++
    } else {
      row.rejectedAt = 'static'
      row.error = row.staticError || 'static-failed'
      stage3.failed++
      bump(stage3.errors, row.error)
    }
  })
  stage3.durationMs = Math.round(nowMs() - stage3Start)

  // 收尾：任何还开着的连接都关闭，确保 dispose/异常不会泄漏 socket。
  for (const row of rows) closeLink(row)

  let eligible = rows.filter((row) => row.staticOk)
  let degraded = ''
  if (!eligible.length) {
    eligible = rows.filter((row) => row.traceOk)
    degraded = eligible.length ? 'static-fallback' : 'no-trace'
  }
  const details = rows.map(({ _link, ...row }) => ({ ...row }))
  const staticOk = rows.filter((row) => row.staticOk)
  const traceOk = rows.filter((row) => row.traceOk)

  // 历史/诊断只记录“走到阶段 2 的候选 + 当前 pin”；不能把 26 个 TCP 不通的
  // 扫描地址都写进历史，否则会把有效历史挤掉。
  const observations = rows
    .filter((row) => row.tcpOk || row.source === 'history' || row.source === 'pin' || (pinnedIp && row.ip === pinnedIp))
    .map((row) => ({
      ip: row.ip,
      ok: row.traceOk,
      colo: row.traceColo || '',
      source: row.source,
      p50: row.staticOk ? row.staticP50Ms : (row.traceTtfbMs ?? null),
      p90: row.staticOk ? row.staticP90Ms : (row.traceTtfbMs ?? null),
      tcpMs: row.tcpMs ?? null,
      tlsMs: row.tlsMs ?? null,
      traceMs: row.traceTtfbMs ?? null,
      samples: row.staticOk ? Math.max(1, row.staticValidSamples) : 1,
      error: row.traceOk ? '' : (row.error || row.traceReason || row.rejectedAt || 'failed'),
    }))

  const durationMs = Math.round(nowMs() - startedAt)
  const budgetExceeded = remaining() <= 0 || Object.prototype.hasOwnProperty.call(stage1.errors, 'budget')
    || Object.prototype.hasOwnProperty.call(stage2.errors, 'budget')
    || Object.prototype.hasOwnProperty.call(stage3.errors, 'budget')
  return {
    host,
    durationMs,
    budgetMs: Math.round(Number(budgetMs) || 0),
    budgetExceeded,
    stageBudgetHit: !!(stage2.budgetHit || stage3.budgetHit),
    degraded,
    eligible,
    details,
    rows: details,
    observations,
    shortlistIps: shortlist.map((row) => row.ip),
    stages: {
      tcp: stage1,
      trace: stage2,
      static: stage3,
      totalMs: durationMs,
    },
    trace: {
      attempted: stage2.attempted,
      aborted: stage2.aborted,
      evaluated: Math.max(0, stage2.attempted - stage2.aborted),
      passed: stage2.passed,
      strictOk: traceOk.length,
      failed: stage2.failed,
      passRatePct: stage2.attempted - stage2.aborted
        ? Math.round((stage2.passed / (stage2.attempted - stage2.aborted)) * 1000) / 10
        : null,
      failureReasons: stage2.errors,
    },
    static: {
      shortlist: stage3.shortlist,
      attempted: stage3.attempted,
      passed: staticOk.length,
      failed: stage3.failed,
      path: settings.staticPath,
      samplesPerCandidate: settings.staticSamples,
      failureReasons: stage3.errors,
    },
    counts: {
      candidates: rows.length,
      tcpPassed: tcpPassed.length,
      tracePassed: traceRows.length,
      staticPassed: staticOk.length,
      shortlisted: shortlist.length,
    },
  }
}
