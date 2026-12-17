// End-to-end check: once old keep-alive sockets stop being observed for the grace
// period, the status must settle to fully effective instead of staying on 'switching'.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oeb-stale-status-test-'))
const dataDir = path.join(tempDir, 'opencode-edge-boost')
fs.mkdirSync(dataDir, { recursive: true })
const stateFile = path.join(dataDir, 'state.json')
const PIN = '198.41.208.152'
const now = Date.now()
fs.writeFileSync(stateFile, JSON.stringify({
  schemaVersion: 5,
  auto: false,
  pin: { ip: PIN, host: 'opencode.ai', colo: 'HKG', firstByteMs: 71, p50Ms: 71, p90Ms: 76, at: '2026-12-17 10:00:00' },
  health: { ip: PIN, fails: 0, lastCheck: now - 1000, lastOk: now - 1000, nextAt: now + 60000, events: [] },
  diag: {
    semantics: 2,
    pin: PIN,
    verify: { pin: PIN, at: now - 5000, ok: true, traceOk: true, status: 200, remoteAddress: PIN, remoteMatchesPin: true, colo: 'HKG', traceReason: '', error: '', hookHits: 1, hookLookups: 1, tcpMs: 55, tlsMs: 200, ttfbMs: 300 },
    passive: { attempts: 10, matches: 6, mismatches: 0, staleKeepAlive: 4, unknown: 0, modelRequests: 10, lastRemoteAddress: PIN, lastPath: '/inference/go/openai/v1/chat/completions', lastAt: now - 1000, lastStaleAt: now - 10 * 60 * 1000 },
    proxy: null, systemNonCf: [], previousPin: '104.17.184.232', switchedAt: now - 10 * 60 * 1000,
  },
  settings: { verifyAfterSelect: false },
}))

const previousProfile = process.env.DSH_PROFILE_DIR
process.env.DSH_PROFILE_DIR = tempDir
const module = await import('../lib/index.js?stale-status-test=1')

test('report settles to fully effective after stale keep-alive evidence expires', () => {
  const disposers = []
  const ctx = {
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
    inject() {},
    get() { return undefined },
  }
  module.apply(ctx)
  try {
    const r = module.__test.report('zh')
    assert.equal(r.fixed.effective, true)
    assert.equal(r.fixed.tone, 'good', 'expired stale sockets must not keep the warning tone')
    assert.equal(r.fixed.staleKeepAlive, 0)
    assert.equal(r.fixed.staleKeepAliveTotal, 4, 'historical total stays visible to diagnostics')
    assert.equal(r.fixed.ratio, 100)
    assert.equal(r.fixed.samples, 6)
    assert.match(r.fixed.label, /^生效 100%/)
    assert.equal(r.fixed.note, '')
  } finally {
    for (const dispose of disposers.reverse()) { try { dispose() } catch {} }
  }
})

test('cleanup', () => {
  if (previousProfile === undefined) delete process.env.DSH_PROFILE_DIR
  else process.env.DSH_PROFILE_DIR = previousProfile
  fs.rmSync(tempDir, { recursive: true, force: true })
})
