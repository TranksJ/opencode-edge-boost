import test from 'node:test'
import assert from 'node:assert/strict'
import { CF_V4, isCloudflareIp } from '../lib/probe.js'
import {
  generateCandidates, historyCandidates, historyFromState, normalizeHistory,
  recordHistory, sampleCloudflareSegments, sampleSegmentRange, mergeSegmentsRoundRobin,
  cidrRange,
} from '../lib/candidates.js'
import { normalizeSettings } from '../lib/config.js'

const NOW = 1_800_000_000_000
const settings = normalizeSettings({
  candidateBudgetMs: 400,
  dnsTimeoutMs: 150,
  historyLimit: 10,
  systemLimit: 4,
  otherPluginLimit: 2,
  segmentPerRange: 2,
  historyMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
  historyFreshMs: 60 * 60 * 1000,
})

function rangeOf(ip) {
  const n = ip.split('.').reduce((acc, part) => (acc << 8 >>> 0) + Number(part), 0) >>> 0
  return CF_V4.findIndex((cidr) => {
    const zone = cidrRange(cidr)
    return n >= zone.start && n <= zone.end
  })
}

function historyFixture() {
  const rows = {}
  for (let i = 0; i < 12; i++) {
    const ip = `104.17.${10 + i}.${20 + i}`
    rows[ip] = {
      ip, colo: 'LAX', ok: 2, fail: 0, samples: 2,
      ewma: 200 + i * 10, p50: 200 + i * 10, p90: 240 + i * 10,
      lastSeen: NOW - i * 1000, lastOk: NOW - i * 1000, source: 'test',
    }
  }
  return rows
}

test('segment sampling covers all 15 Cloudflare ranges within 32 candidates', () => {
  const ips = sampleCloudflareSegments({ limit: 32, seed: 'audit-seed' })
  assert.equal(ips.length, 32)
  assert.equal(new Set(ips).size, 32)
  assert.ok(ips.every((ip) => isCloudflareIp(ip)))
  assert.ok(ips.every((ip) => !ip.endsWith('.0') && !ip.endsWith('.255')))
  const ranges = new Set(ips.map(rangeOf))
  assert.equal(ranges.size, 15)
})

test('segment sampling is deterministic per seed and rotates with a different seed', () => {
  const a = sampleCloudflareSegments({ limit: 32, seed: 's1' })
  const b = sampleCloudflareSegments({ limit: 32, seed: 's1' })
  const c = sampleCloudflareSegments({ limit: 32, seed: 's2' })
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, c)
})

test('low segment budget still covers every range (round robin)', () => {
  const groups = CF_V4.map((cidr) => sampleSegmentRange(cidr, { perRange: 2, seed: 'x' }))
  const merged = mergeSegmentsRoundRobin(groups, 15)
  assert.equal(merged.length, 15)
  assert.equal(new Set(merged.map(rangeOf)).size, 15)
})

test('generateCandidates prioritizes pin/history/system and records non-CF system answers', async () => {
  const history = historyFixture()
  const result = await generateCandidates({
    host: 'opencode.ai',
    settings,
    pinnedIp: '198.41.208.152',
    history,
    resolveNative: async () => ['104.18.10.66', '10.0.0.7', '198.41.208.152'],
    resolveDns: async () => ['104.18.11.66', '198.18.0.10'],
    otherCandidates: ['162.159.38.181', '10.1.1.1'],
    readOther: () => [],
    now: NOW,
    seed: 'unit',
  })
  const ips = result.candidates.map((c) => c.ip)
  assert.equal(result.candidates[0].source, 'pin')
  assert.equal(result.candidates[0].ip, '198.41.208.152')
  assert.equal(result.candidates[1].source, 'history')
  assert.equal(result.candidates.length, 32)
  assert.equal(new Set(ips).size, 32)
  assert.ok(ips.every((ip) => isCloudflareIp(ip)))
  // History comes before system, and system before segments.
  const systemIndex = result.candidates.findIndex((c) => c.source === 'system-native' && c.ip === '104.18.10.66')
  const segmentIndex = result.candidates.findIndex((c) => c.source === 'cf-segment')
  assert.ok(systemIndex > 1 && systemIndex < segmentIndex)
  assert.equal(result.candidates.filter((c) => c.source === 'system-native').length, 1)
  assert.equal(result.candidates.filter((c) => c.source === 'system-resolve4').length, 1)
  assert.equal(result.candidates.filter((c) => c.source === 'other-plugin').length, 1)
  assert.equal(result.info.counts.segmentRangesCovered, 15)
  // Non-CF addresses are never candidates but are recorded for bypass diagnostics.
  assert.deepEqual(result.info.system.nonCf.map((x) => x.ip).sort(), ['10.0.0.7', '198.18.0.10'].sort())
  assert.equal(result.info.system.timedOut.native, false)
  assert.equal(result.info.budgetExceeded, false)
  assert.ok(result.info.generationMs < 400)
})

test('generateCandidates enforces the candidate budget when DNS never answers', async () => {
  const never = new Promise(() => {})
  const started = Date.now()
  const result = await generateCandidates({
    settings: normalizeSettings({ candidateBudgetMs: 250, dnsTimeoutMs: 120, historyLimit: 2 }),
    pinnedIp: '198.41.208.152',
    history: historyFixture(),
    resolveNative: () => never,
    resolveDns: () => never,
    readOther: () => never,
    now: NOW,
    seed: 'timeout',
  })
  const elapsed = Date.now() - started
  assert.ok(elapsed < 900, `candidate generation should be bounded, took ${elapsed}ms`)
  assert.equal(result.info.budgetExceeded, false, 'source timeouts finished inside the total budget')
  assert.equal(result.info.system.timedOut.native, true)
  assert.equal(result.info.system.timedOut.resolve4, true)
  assert.ok(result.candidates.length >= 15, 'segments/history remain available even when DNS stalls')
  assert.ok(result.candidates.every((c) => c.source !== 'system-native' && c.source !== 'system-resolve4'))
})

test('generateCandidates keeps history candidates and does not let segments crowd them out', async () => {
  const history = historyFixture()
  const result = await generateCandidates({
    settings: normalizeSettings({ maxCandidates: 24, historyLimit: 10, systemLimit: 2, otherPluginLimit: 0 }),
    pinnedIp: '198.41.208.152',
    history,
    resolveNative: async () => ['104.18.10.66'],
    resolveDns: async () => [],
    otherCandidates: [],
    now: NOW,
    seed: 'crowd',
  })
  assert.equal(result.candidates.length, 24)
  assert.equal(result.candidates.filter((c) => c.source === 'history').length, 10)
  assert.equal(result.candidates.filter((c) => c.source === 'pin').length, 1)
  assert.ok(result.candidates.filter((c) => c.source === 'cf-segment').length >= 11)
})

test('historyFromState migrates v1 results and pin; assumeFresh resets age', () => {
  const state = {
    lastRun: new Date(NOW - 2 * 60 * 60 * 1000).toISOString(),
    pin: { ip: '198.41.208.152', colo: 'LAX', firstByteMs: 900 },
    results: [
      { ip: '104.17.184.232', firstByte: 1200, colo: 'LAX' },
      { ip: '162.159.38.181', firstByte: 1500, colo: 'LAX' },
      { ip: '10.0.0.1', firstByte: 10 },
    ],
  }
  const stale = historyFromState(state, settings, { now: NOW })
  assert.equal(Object.keys(stale).length, 3)
  assert.ok(stale['198.41.208.152'] && stale['104.17.184.232'] && stale['162.159.38.181'])
  assert.equal(stale['10.0.0.1'], undefined)
  const fresh = historyFromState(state, settings, { now: NOW, assumeFresh: true })
  assert.ok(fresh['104.17.184.232'].lastOk >= NOW - 1000)
  assert.equal(historyCandidates(fresh, settings, { now: NOW }).length, 3)
})

test('historyCandidates drops failed-only and expired addresses', () => {
  const history = {
    '104.17.1.1': { ip: '104.17.1.1', ok: 0, fail: 3, lastSeen: NOW, lastFail: NOW },
    '104.17.1.2': { ip: '104.17.1.2', ok: 2, fail: 0, lastSeen: NOW - 8 * 24 * 60 * 60 * 1000, lastOk: NOW - 8 * 24 * 60 * 60 * 1000, ewma: 100 },
    '104.17.1.3': { ip: '104.17.1.3', ok: 1, fail: 0, lastSeen: NOW - 1000, lastOk: NOW - 1000, ewma: 900 },
    '104.17.1.4': { ip: '104.17.1.4', ok: 1, fail: 0, lastSeen: NOW - 2000, lastOk: NOW - 2000, ewma: 300 },
  }
  const rows = historyCandidates(history, settings, { now: NOW })
  assert.deepEqual(rows.map((r) => r.ip), ['104.17.1.4', '104.17.1.3'])
})

test('recordHistory updates success/failure and prunes non-CF', () => {
  const before = normalizeHistory(historyFixture(), settings, NOW)
  const updated = recordHistory(before, [
    { ip: '104.17.10.20', ok: true, p50: 180, p90: 210, colo: 'LAX', samples: 5, source: 'static' },
    { ip: '104.17.10.20', ok: false, error: 'timeout' },
    { ip: '10.0.0.5', ok: true, p50: 1 },
  ], settings, { now: NOW + 1000 })
  assert.equal(updated['104.17.10.20'].ok, 3)
  assert.equal(updated['104.17.10.20'].fail, 1)
  assert.equal(updated['104.17.10.20'].p50, 180)
  assert.equal(updated['104.17.10.20'].p90, 210)
  assert.equal(updated['104.17.10.20'].lastError, 'timeout')
  assert.equal(updated['10.0.0.5'], undefined)
  assert.equal(updated['104.17.10.20'].lastOk, NOW + 1000)
  assert.equal(historyCandidates(updated, settings, { now: NOW + 1000 })[0].ip, '104.17.10.20')
})
