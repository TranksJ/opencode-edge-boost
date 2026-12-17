import test from 'node:test'
import assert from 'node:assert/strict'
import { probeStaged } from '../lib/stages.js'
import { selectEdge } from '../lib/engine.js'
import { normalizeSettings } from '../lib/config.js'

const settings = normalizeSettings({
  maxCandidates: 12,
  candidateBudgetMs: 250,
  dnsTimeoutMs: 100,
  tcpTimeoutMs: 200,
  traceTimeoutMs: 300,
  staticSamples: 5,
  staticShortlist: 3,
  staticTimeoutMs: 300,
  runBudgetMs: 4000,
  historyLimit: 2,
  systemLimit: 1,
  otherPluginLimit: 0,
  segmentPerRange: 2,
  staticConcurrency: 3,
  traceConcurrency: 6,
  tcpConcurrency: 6,
})

function fakeLink() {
  return {
    closed: false,
    close() { this.closed = true },
    state: { connections: 1, last: { tcpAt: 0, tlsAt: 0, startedAt: 0, remoteAddress: '' } },
  }
}

function makeDeps(overrides = {}) {
  const links = []
  const calls = { tcp: [], trace: [], static: [] }
  const tcpOk = overrides.tcpOk || (() => true)
  const traceOk = overrides.traceOk || (() => true)
  const staticOk = overrides.staticOk || (() => true)
  const traceTtfb = overrides.traceTtfb || ((ip) => 1000)
  const staticTtfb = overrides.staticTtfb || ((ip) => 300)
  const deps = {
    tcpProbe: async (ip, opts) => {
      calls.tcp.push({ ip, opts })
      if (overrides.tcpDelay) await new Promise((r) => setTimeout(r, overrides.tcpDelay))
      const ok = tcpOk(ip)
      return { ok, tcpMs: ok ? 200 : null, error: ok ? '' : 'timeout' }
    },
    traceProbe: async (ip, opts) => {
      calls.trace.push({ ip, opts })
      const ok = traceOk(ip)
      if (!ok) return { ok: false, traceOk: false, err: 'http-404', traceReason: 'http-404', status: 404, ttfbMs: 1200, tcpMs: 200, tlsMs: 900, remoteAddress: ip, remoteMatchesPin: true }
      const link = fakeLink()
      links.push({ ip, link })
      return {
        ok: true, traceOk: true, status: 200, colo: 'LAX', traceReason: '', ttfbMs: traceTtfb(ip),
        tcpMs: 200, tlsMs: 900, remoteAddress: ip, remoteMatchesPin: true, link,
      }
    },
    staticSamples: async (link, opts) => {
      calls.static.push({ ip: opts.ip, opts, link })
      const ok = staticOk(opts.ip)
      const ttfb = staticTtfb(opts.ip)
      return {
        staticOk: ok,
        p50Ms: ok ? ttfb : null,
        p90Ms: ok ? ttfb + 50 : null,
        validSamples: ok ? 5 : 0,
        samples: ok ? Array.from({ length: 5 }, (_, i) => ({ index: i + 1, ok: true, status: 200, ttfbMs: ttfb })) : [{ index: 1, ok: false, status: 503 }],
        error: ok ? '' : 'http-503',
        connections: 1,
      }
    },
    ...overrides.deps,
  }
  return { deps, calls, links }
}

const candidates = Array.from({ length: 6 }, (_, i) => ({ ip: `104.17.0.${10 + i}`, source: 'cf-segment' }))

test('staged probing runs TCP -> strict trace -> static and eliminates at each stage', async () => {
  const { deps, calls, links } = makeDeps({
    tcpOk: (ip) => ip !== '104.17.0.10' && ip !== '104.17.0.11',
    traceOk: (ip) => ip !== '104.17.0.12',
    staticOk: (ip) => ip !== '104.17.0.15',
  })
  const result = await probeStaged({ host: 'opencode.ai', candidates, pinnedIp: '104.17.0.10', settings, budgetMs: 3000, deps })
  assert.equal(calls.tcp.length, 6)
  assert.equal(calls.trace.length, 4, 'only TCP-passed candidates go to trace')
  assert.deepEqual(calls.trace.map((c) => c.ip).sort(), ['104.17.0.12', '104.17.0.13', '104.17.0.14', '104.17.0.15'])
  // pinned 104.17.0.10 failed TCP: still observed, forced into shortlist only if trace ok.
  const byIp = Object.fromEntries(result.details.map((row) => [row.ip, row]))
  assert.equal(byIp['104.17.0.10'].rejectedAt, 'tcp')
  assert.equal(byIp['104.17.0.12'].rejectedAt, 'trace')
  assert.equal(byIp['104.17.0.15'].rejectedAt, 'static')
  assert.equal(byIp['104.17.0.13'].stage, 'static')
  assert.equal(byIp['104.17.0.14'].stage, 'static')
  assert.equal(result.degraded, '')
  assert.deepEqual(result.eligible.map((r) => r.ip).sort(), ['104.17.0.13', '104.17.0.14'])
  assert.equal(result.trace.attempted, 4)
  assert.equal(result.trace.strictOk, 3)
  assert.equal(result.static.passed, 2)
  assert.ok(result.observations.some((o) => o.ip === '104.17.0.10' && o.ok === false), 'pinned failure is recorded')
  assert.ok(result.observations.some((o) => o.ip === '104.17.0.13' && o.ok === true && o.p50 > 0))
  for (const { link } of links) assert.equal(link.closed, true, 'all trace links must be closed')
})

test('shortlist is by trace TTFB and always includes the current pinned IP', async () => {
  const { deps, calls } = makeDeps({
    traceTtfb: (ip) => (ip === '104.17.0.10' ? 9000 : ip === '104.17.0.14' ? 500 : 1000),
  })
  const result = await probeStaged({ host: 'opencode.ai', candidates, pinnedIp: '104.17.0.10', settings, budgetMs: 3000, deps })
  assert.equal(settings.staticShortlist, 3)
  assert.ok(result.shortlistIps.includes('104.17.0.10'), 'slow current pin forced into shortlist')
  assert.equal(result.shortlistIps[0], '104.17.0.14', 'fastest trace first')
  assert.equal(calls.static.length, 4)
  assert.ok(calls.static.some((c) => c.ip === '104.17.0.10'))
})

test('static stage failure falls back to trace-valid candidates', async () => {
  const { deps } = makeDeps({ staticOk: () => false })
  const result = await probeStaged({ host: 'opencode.ai', candidates, pinnedIp: '104.17.0.10', settings, budgetMs: 3000, deps })
  assert.equal(result.static.passed, 0)
  assert.equal(result.degraded, 'static-fallback')
  assert.equal(result.eligible.length, 6)
  assert.ok(result.eligible.every((r) => r.traceOk && !r.staticOk))
})

test('probe budget stops later stages instead of waiting forever', async () => {
  const started = Date.now()
  const { deps, calls } = makeDeps({ tcpDelay: 180 })
  const result = await probeStaged({
    host: 'opencode.ai', candidates: candidates.slice(0, 3), pinnedIp: '', settings,
    budgetMs: 300,
    deps: {
      ...deps,
      tcpProbe: async (ip, opts) => {
        await new Promise((r) => setTimeout(r, Math.min(opts.timeout, 180)))
        return { ok: true, tcpMs: 180, error: '' }
      },
    },
  })
  const elapsed = Date.now() - started
  assert.ok(elapsed < 1200, `should stop near budget, took ${elapsed}ms`)
  assert.equal(result.budgetExceeded, true)
  assert.equal(calls.trace.length, 0, 'no trace stage after budget is exhausted')
  assert.equal(result.stages.trace.errors.budget, 3)
})

test('trace stage stops early once enough fast candidates passed (aborted are not failures)', async () => {
  const fast = new Set(['104.17.0.10', '104.17.0.11', '104.17.0.12', '104.17.0.13'])
  const traceProbe = (ip, opts) => new Promise((resolve) => {
    if (fast.has(ip)) {
      setTimeout(() => resolve({
        ok: true, traceOk: true, status: 200, colo: 'LAX', ttfbMs: 800, tcpMs: 200, tlsMs: 500,
        remoteAddress: ip, remoteMatchesPin: true, link: fakeLink(),
      }), 5)
      return
    }
    opts.signal?.addEventListener('abort', () => resolve({ ok: false, aborted: true, err: 'aborted' }), { once: true })
  })
  const { deps } = makeDeps({ deps: { traceProbe } })
  const result = await probeStaged({ host: 'opencode.ai', candidates, pinnedIp: '', settings, budgetMs: 3000, deps })
  assert.equal(result.trace.passed, 4)
  assert.equal(result.trace.aborted, 2)
  assert.equal(result.trace.failed, 0)
  assert.equal(result.trace.evaluated, 4)
  assert.equal(result.trace.passRatePct, 100)
  assert.equal(result.static.passed, 3)
  assert.equal(result.degraded, '')
})

test('selectEdge composes candidates + staged probes + history without model data', async () => {
  const engineSettings = normalizeSettings({
    ...settings,
    historyLimit: 5,
    systemLimit: 0,
    otherPluginLimit: 0,
  })
  const tcpOk = new Set(['104.17.0.12', '104.17.0.13', '104.17.0.14'])
  const traceOk = new Set(['104.17.0.12', '104.17.0.13', '104.17.0.14'])
  const staticTtfb = { '104.17.0.12': 300, '104.17.0.13': 120, '104.17.0.14': 220 }
  const tcp = async (ip) => ({ ok: tcpOk.has(ip), tcpMs: 200, error: '' })
  const trace = async (ip) => {
    if (!traceOk.has(ip)) return { ok: false, err: 'tcp-refused', traceReason: '' }
    return { ok: true, traceOk: true, status: 200, colo: 'LAX', ttfbMs: 1000, tcpMs: 200, tlsMs: 700, remoteAddress: ip, remoteMatchesPin: true, link: fakeLink() }
  }
  const stat = async (link, opts) => ({
    staticOk: true, p50Ms: staticTtfb[opts.ip], p90Ms: staticTtfb[opts.ip] + 20,
    validSamples: 5, samples: [], error: '', connections: 1,
  })
  const now = Date.now()
  const history = Object.fromEntries(['104.17.0.12', '104.17.0.13', '104.17.0.14'].map((ip, i) => [ip, {
    ip, ok: 2, fail: 0, samples: 2, colo: 'LAX', ewma: 300 + i * 10, p50: 300 + i * 10,
    lastSeen: now - 1000, lastOk: now - 1000, source: 'test',
  }]))
  const result = await selectEdge({
    settings: engineSettings,
    pinnedIp: '104.17.0.10',
    history,
    now,
    candidateDeps: {
      resolveNative: async () => [],
      resolveDns: async () => [],
      otherCandidates: [],
      seed: 'engine-test',
    },
    probeDeps: { tcpProbe: tcp, traceProbe: trace, staticSamples: stat },
  })
  assert.equal(result.candidates.length, engineSettings.maxCandidates)
  assert.equal(result.selected.ip, '104.17.0.13', 'lowest measured P50 wins among static-valid candidates')
  assert.ok(result.counts.candidates >= 8)
  assert.equal(result.trace.strictOk, 3)
  assert.ok(result.ranked.every((row) => row.staticOk && row.traceOk))
  assert.equal(result.selected.firstByteMs, 120)
  assert.equal(result.stages.static.passed, 3)
  assert.equal(result.budget.exceeded, false)
  assert.ok(result.history['104.17.0.13'].ok >= 1)
  assert.equal(result.history['104.17.0.13'].p50, 120)
  assert.equal('ttftMs' in result, false, 'engine output has no model TTFT field')
})
