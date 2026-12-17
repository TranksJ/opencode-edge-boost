// Host-plugin smoke test: load lib/index.js against a temporary profile dir,
// apply it with a minimal fake ctx, verify DNS hook + state migration + restore.
// No network is used; the legacy auto flag is ignored and the host is disposed immediately.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import dns from 'node:dns'

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oeb-host-test-'))
const dataDir = path.join(tempDir, 'opencode-edge-boost')
fs.mkdirSync(dataDir, { recursive: true })
const stateFile = path.join(dataDir, 'state.json')
const PIN = '198.41.208.152'
fs.writeFileSync(stateFile, JSON.stringify({
  schemaVersion: 2,
  auto: true,
  pin: { ip: PIN, host: 'opencode.ai', colo: 'LAX', firstByteMs: 900, rtt: 260, at: '2026-12-16 15:00:00' },
  results: [{ ip: '104.17.184.232', firstByte: 1200, colo: 'LAX', rtt: 250 }],
  settings: { autoSwitchMarginPct: 30, ewmaAlpha: 0.4, verifyAfterSelect: false },
  lastRun: '2026-12-16 15:00:00',
}, null, 2))

const previousProfile = process.env.DSH_PROFILE_DIR
process.env.DSH_PROFILE_DIR = tempDir
const nativeLookup = dns.lookup
const nativePromise = dns.promises.lookup
const module = await import('../lib/index.js')
const resolver = await import('../lib/resolver.js')

test('apply() installs the in-process pin, drops legacy auto mode and health checks, persists schema v7 state, and restores DNS on dispose', async () => {
  const disposers = []
  const ctx = {
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    inject() {},
    get() { return undefined },
  }
  module.apply(ctx)
  try {
    const lookup = await dns.promises.lookup('opencode.ai', { all: true })
    assert.deepEqual(lookup, [{ address: PIN, family: 4 }])
    const hookStats = resolver.statsSnapshot()
    assert.equal(hookStats.installed, true)
    assert.ok(hookStats.hits >= 1, 'hook hit counter must record the lookup')
    assert.equal(hookStats.lastHit.ip, PIN)
    const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    assert.equal(persisted.schemaVersion, 7)
    assert.equal(persisted.auto, false, 'a persisted auto:true from an older version must not re-enable automatic optimization')
    assert.equal(persisted.pin.ip, PIN)
    assert.equal('health' in persisted, false, 'the periodic health-check state is removed')
    assert.equal('rollback' in persisted, false, 'the health-rollback snapshot is removed')
    assert.ok(persisted.policy && typeof persisted.policy === 'object')
    assert.equal(persisted.policy.counters.switches, 0)
    assert.ok(persisted.diag && persisted.diag.pin === PIN, 'diagnostics state initializes for the restored pin')
    assert.equal(persisted.settings.autoSwitchMarginPct, 30)
    assert.equal(persisted.settings.ewmaAlpha, 0.4, 'fractional settings must survive reload')
    assert.ok(persisted.history['104.17.184.232'], 'v1 results migrate to history')
  } finally {
    for (const dispose of disposers.reverse()) { try { dispose() } catch {} }
  }
  assert.equal(dns.lookup, nativeLookup, 'dispose must restore the original dns.lookup')
  assert.equal(dns.promises.lookup, nativePromise, 'dispose must restore dns.promises.lookup')
  assert.equal(resolver.statsSnapshot().installed, false)
})

test('cleanup', () => {
  process.env.DSH_PROFILE_DIR = previousProfile
  if (previousProfile === undefined) delete process.env.DSH_PROFILE_DIR
  fs.rmSync(tempDir, { recursive: true, force: true })
})
