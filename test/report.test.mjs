// End-to-end report/action test with a temp profile: checks the fixed-effectiveness
// warning, proxy detection, default-route notice, and config persistence without
// any network request (auto off, verify disabled, health timer disposed at once).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import dns from 'node:dns'

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oeb-report-test-'))
const dataDir = path.join(tempDir, 'opencode-edge-boost')
fs.mkdirSync(dataDir, { recursive: true })
const stateFile = path.join(dataDir, 'state.json')
const PIN = '198.41.208.152'
fs.writeFileSync(stateFile, JSON.stringify({
  schemaVersion: 4,
  auto: false,
  pin: { ip: PIN, host: 'opencode.ai', colo: 'LAX', firstByteMs: 260, p50Ms: 260, p90Ms: 280, at: '2026-12-16 16:00:00' },
  results: [{ ip: '104.17.184.232', firstByte: 270, p50: 270, p90: 300, colo: 'LAX', rtt: 280, source: 'history', rankStage: 'static', staticOk: true, traceOk: true, confidence: 1, score: 340 }],
  chain: {
    mode: 'full', at: '2026-12-16 15:05:24', host: 'opencode.ai', pinnedIp: '104.17.184.232', defaultIp: '104.18.11.66',
    lanes: [
      { key: 'pinned', ip: '104.17.184.232', ok: false, err: 'dial-timeout', firstByteMs: null, colo: '', stages: { tcp: null, tls: null } },
      { key: 'default', ip: '104.18.11.66', ok: false, err: 'dial-timeout', firstByteMs: null, colo: '', stages: { tcp: null, tls: null } },
    ],
    mainKey: 'default', headlineMs: null,
    model: { ok: false, ttftMs: null, totalMs: 10441, outputTokens: 0, error: 'TIMEOUT', provider: 'opencode-go', model: 'deepseek-v4.1-flash' },
    diagnosis: { kind: 'all-down', tone: 'bad', pinnedMs: null, defaultMs: null, err: 'dial-timeout' },
    tone: 'bad',
  },
  health: { ip: PIN, fails: 0, lastCheck: Date.now() - 1000, lastOk: Date.now() - 1000, nextAt: Date.now() + 60000, events: [] },
  diag: {
    semantics: 2,
    pin: PIN,
    verify: { pin: PIN, at: Date.now() - 5000, ok: true, traceOk: true, status: 200, remoteAddress: PIN, remoteMatchesPin: true, colo: 'LAX', traceReason: '', error: '', hookHits: 1, hookLookups: 1, tcpMs: 250, tlsMs: 800, ttfbMs: 1100 },
    passive: { attempts: 10, matches: 6, mismatches: 0, staleKeepAlive: 4, unknown: 0, modelRequests: 10, lastRemoteAddress: PIN, lastPath: '/inference/go/openai/v1/chat/completions', lastAt: Date.now() - 1000 },
    proxy: null, systemNonCf: [], previousPin: '104.17.184.232', switchedAt: Date.now() - 600000,
  },
  policy: {
    decisions: [
      { at: Date.now() - 120000, mode: 'manual', reason: 'action', action: 'switch', from: '104.17.184.232', to: PIN, reasonCode: 'manual-faster', improvementPct: 12.5 },
    ],
  },
  settings: { autoSwitchMarginPct: 30, ewmaAlpha: 0.4, verifyAfterSelect: false },
}, null, 2))

const previousProfile = process.env.DSH_PROFILE_DIR
const previousProxy = process.env.HTTPS_PROXY
process.env.DSH_PROFILE_DIR = tempDir
delete process.env.HTTPS_PROXY
const nativeLookup = dns.lookup
const module = await import('../lib/index.js')
const { report, runAction, chainStaleInfo } = module.__test

test('report exposes fixed effectiveness, diagnostics, and route notice; proxy turns on the warning', () => {
  const disposers = []
  const ctx = {
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
    inject() {},
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'deepseek-account', model: 'deepseek-flash' }) }
      return undefined
    },
  }
  module.apply(ctx)
  try {
    const r = report('zh')
    assert.equal(r.edge.ip, PIN)
    assert.equal(r.fixed.effective, true)
    assert.match(r.fixed.label, /部分生效 60%/, 'old keep-alive connections make the pin partially effective')
    assert.equal(r.fixed.tone, 'warn')
    assert.equal(r.fixed.staleKeepAlive, 4)
    assert.match(r.fixed.note, /旧固定 IP 104\.17\.184\.232/)
    assert.match(r.fixed.note, /新连接使用当前固定 IP/)
    assert.equal(r.fixed.remoteAddress, PIN)
    assert.equal(r.fixed.hook.installed, true)
    assert.match(r.fixed.label, /生效/)
    assert.equal(r.fixed.warning, '')
    assert.match(r.edge.routeNotice, /deepseek-account/)
    assert.match(r.edge.routeNotice, /不经过 opencode\.ai/)
    assert.equal(r.edge.rankColumns.length, 8)
    assert.equal(r.edge.rankRows.length, 1)
    assert.equal(r.edge.rankRows[0][7], '静态', 'rank stage must be localized, not raw "static"')
    assert.ok(r.edge.diag.configFields.length >= 6)
    assert.ok(r.edge.diag.stages.length === 4)
    assert.equal('health' in r.edge.diag, false, 'health-check diagnostics are removed from the report')
    assert.equal('rollback' in r.edge.diag, false, 'health-rollback diagnostics are removed from the report')
    assert.equal(r.edge.diag.decisions.length, 1)
    assert.equal(r.edge.diag.decisions[0].from, '104.17.184.232', 'switch log exposes the raw source address for the simplified client')
    assert.equal(r.edge.diag.decisions[0].to, PIN, 'switch log exposes the raw target address for the simplified client')
    assert.equal(r.edge.diag.decisions[0].action, '切换')
    // The seeded link result was measured against an old pin and must not read as current.
    assert.equal(r.chain.stale, true)
    assert.equal(r.chain.tone, 'warn')
    assert.match(r.chain.staleNote, /104\.17\.184\.232/)
    assert.match(r.chain.staleNote, /198\.41\.208\.152/)
    assert.match(r.chain.verdict, /旧固定 IP 104\.17\.184\.232/)
    assert.equal(r.chain.verdict, r.chain.staleNote)
    assert.equal(r.chain.lanes[0].title, '旧固定 IP')
    assert.match(r.chain.headCaption, /旧固定 104\.17\.184\.232/)

    process.env.HTTPS_PROXY = 'http://user:pass@127.0.0.1:7890'
    const warned = report('en')
    assert.equal(warned.fixed.effective, false)
    assert.equal(warned.fixed.tone, 'bad')
    assert.match(warned.fixed.warning, /current pin may not be effective/i)
    assert.match(warned.fixed.warning, /proxy/i)
    assert.ok(!JSON.stringify(warned.fixed.proxy).includes('pass'), 'proxy credential must not leak')
    delete process.env.HTTPS_PROXY
  } finally {
    for (const dispose of disposers.reverse()) { try { dispose() } catch {} }
  }
  assert.equal(dns.lookup, nativeLookup)
})

test('chainStaleInfo only marks results measured against another pin as stale', () => {
  assert.deepEqual(chainStaleInfo({ pinnedIp: '198.41.208.152', lanes: [] }, '198.41.208.152'), { chainPin: '198.41.208.152', stale: false })
  assert.deepEqual(chainStaleInfo({ lanes: [{ key: 'pinned', ip: '104.17.184.232' }] }, '198.41.208.152'), { chainPin: '104.17.184.232', stale: true })
  assert.deepEqual(chainStaleInfo({ pinnedIp: '198.41.208.152', lanes: [] }, ''), { chainPin: '198.41.208.152', stale: true })
  assert.deepEqual(chainStaleInfo({}, '198.41.208.152'), { chainPin: '', stale: false })
})

test('config action validates, persists, and exposes only retry/manual thresholds', async () => {
  const disposers = []
  const ctx = {
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
    inject() {}, get() { return undefined },
  }
  module.apply(ctx)
  try {
    const out = await runAction('config', 'zh', { settings: { manualSwitchMarginPct: 15, manualMinSamples: 4, runBudgetMs: 12000, bogus: 1 } })
    assert.equal(out.ok, true)
    assert.match(out.message, /手动切换阈值 %=15/)
    const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    assert.equal(persisted.settings.manualSwitchMarginPct, 15)
    assert.equal(persisted.settings.manualMinSamples, 4)
    assert.equal(persisted.settings.runBudgetMs, 12000)
    assert.equal(persisted.settings.bogus, undefined)
    const r = report('zh')
    assert.equal(r.edge.diag.config.manualSwitchMarginPct, 15)
    assert.equal(r.edge.diag.configFields.find((f) => f.key === 'manualMinSamples').value, 4)
    assert.equal(r.edge.diag.configFields.some((f) => f.key === 'autoSwitchMarginPct'), false)
    assert.equal(r.edge.auto, false)
    assert.equal(r.edge.diag.configFields.some((f) => f.key === 'autoMinSamples'), false)
  } finally {
    for (const dispose of disposers.reverse()) { try { dispose() } catch {} }
  }
})

test('currentRoute follows the selected provider instead of an available opencode fallback route', async () => {
  const disposers = []
  let selection = { provider: 'deepseek-account', model: 'deepseek-flash' }
  const ctx = {
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
    inject() {},
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => selection }
      if (name === 'llm') {
        return {
          async listProviders() { return [{ id: 'opencode-go' }] },
          async listModels() { return [{ id: 'deepseek-v4.1-flash' }] },
        }
      }
      return undefined
    },
  }
  module.apply(ctx)
  await new Promise((resolve) => setImmediate(resolve))
  try {
    const r = report('zh')
    assert.equal(r.route?.opencode, true, 'the fallback opencode route stays available for speed checks')
    assert.equal(r.route?.source, 'route')
    assert.deepEqual(r.currentRoute, { provider: 'deepseek-account', model: 'deepseek-flash', opencode: false })
    assert.match(r.edge.routeNotice, /deepseek-account/, 'selected non-opencode provider still gets the route notice')

    selection = { provider: 'opencode-go', model: 'deepseek-v4.1-flash' }
    const active = report('zh')
    assert.deepEqual(active.currentRoute, { provider: 'opencode-go', model: 'deepseek-v4.1-flash', opencode: true })
    assert.equal(active.edge.routeNotice, '')
  } finally {
    for (const dispose of disposers.reverse()) { try { dispose() } catch {} }
  }
})

test('cleanup', () => {
  if (previousProxy === undefined) delete process.env.HTTPS_PROXY
  else process.env.HTTPS_PROXY = previousProxy
  if (previousProfile === undefined) delete process.env.DSH_PROFILE_DIR
  else process.env.DSH_PROFILE_DIR = previousProfile
  fs.rmSync(tempDir, { recursive: true, force: true })
})
