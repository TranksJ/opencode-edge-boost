import test from 'node:test'
import assert from 'node:assert/strict'
import {
  detectProxy, redactProxyValue, applyPassiveEvent, evaluateFixed, resetDiagForPin,
  normalizeDiag, createDiagState, STALE_KEEPALIVE_GRACE_MS, __internals,
} from '../lib/diag.js'

const NOW = 1_800_000_000_000
const PIN = '198.41.208.152'

test('detectProxy identifies HTTPS_PROXY/ALL_PROXY and honors NO_PROXY', () => {
  const env = { HTTPS_PROXY: 'http://user:secret@127.0.0.1:7890', NO_PROXY: 'localhost,.internal' }
  const p = detectProxy({ host: 'opencode.ai', env })
  assert.equal(p.applies, true)
  assert.deepEqual(p.keys, ['HTTPS_PROXY'])
  assert.ok(!JSON.stringify(p.env).includes('secret'), 'proxy credentials must be redacted')
  assert.match(p.env.HTTPS_PROXY, /127\.0\.0\.1:7890/)

  const skipped = detectProxy({ host: 'opencode.ai', env: { ...env, NO_PROXY: 'localhost,opencode.ai' } })
  assert.equal(skipped.applies, false)
  assert.equal(skipped.skippedByNoProxy, true)

  const httpOnly = detectProxy({ host: 'opencode.ai', env: { HTTP_PROXY: 'http://127.0.0.1:7890' } })
  assert.equal(httpOnly.applies, false, 'HTTP_PROXY alone does not proxy an https target')
  assert.equal(redactProxyValue('http://u:p@host:1'), 'http://***@host:1/')
})

test('detectProxy sees a ProxyAgent global dispatcher', () => {
  const symbol = Symbol.for('undici.globalDispatcher.1')
  const previous = globalThis[symbol]
  class ProxyAgent {}
  globalThis[symbol] = new ProxyAgent()
  try {
    const p = detectProxy({ host: 'opencode.ai', env: {} })
    assert.equal(p.dispatcher, 'ProxyAgent')
    assert.equal(p.applies, true)
  } finally {
    if (previous === undefined) delete globalThis[symbol]
    else globalThis[symbol] = previous
  }
})

test('passive observations compute match ratio and tolerate long-lived old keep-alive connections', () => {
  let d = resetDiagForPin(createDiagState(), { pin: PIN, now: NOW })
  d = applyPassiveEvent(d, { remoteAddress: PIN, path: '/inference/go/openai/v1/chat/completions', at: NOW + 1000 }, { pin: PIN, now: NOW + 1000 })
  assert.equal(d.passive.attempts, 1)
  assert.equal(d.passive.matches, 1)
  assert.equal(d.passive.modelRequests, 1)

  // After a switch, connections to the previous pin are old keep-alive sockets, not bypass.
  const NEW = '104.17.184.232'
  let switched = resetDiagForPin(d, { pin: NEW, now: NOW + 2000 })
  switched = applyPassiveEvent(switched, { remoteAddress: PIN, path: '/cdn-cgi/trace', at: NOW + 3000 }, { pin: NEW, now: NOW + 3000 })
  assert.equal(switched.passive.staleKeepAlive, 1)
  assert.equal(switched.passive.mismatches, 0)
  // Live traffic showed old sockets persisting >6 minutes after a pin switch; they
  // remain old-connection residue rather than a bypass.
  switched = applyPassiveEvent(switched, { remoteAddress: PIN, path: '/cdn-cgi/trace', at: NOW + 370_000 }, { pin: NEW, now: NOW + 370_000 })
  assert.equal(switched.passive.staleKeepAlive, 2)
  assert.equal(switched.passive.mismatches, 0)
  // Any other address is still a real mismatch.
  switched = applyPassiveEvent(switched, { remoteAddress: '104.17.0.1', path: '/cdn-cgi/trace', at: NOW + 380_000 }, { pin: NEW, now: NOW + 380_000 })
  assert.equal(switched.passive.mismatches, 1)
  const ev = evaluateFixed({ diag: switched, pin: NEW, hook: { installed: true }, proxy: { applies: false, keys: [] } })
  assert.equal(ev.effective, false)
  assert.ok(ev.reasons.some((r) => r.startsWith('passive-mismatch')))
})

test('old-pin keep-alive traffic reports partial effectiveness instead of a bypass', () => {
  const OLD = PIN
  const NEW = '104.17.184.232'
  let d = resetDiagForPin(createDiagState(), { pin: OLD, now: NOW })
  d = resetDiagForPin(d, { pin: NEW, now: NOW + 2000 })
  d = applyPassiveEvent(d, { remoteAddress: NEW, path: '/inference/go/openai/v1/chat/completions', at: NOW + 3000 }, { pin: NEW, now: NOW + 3000 })
  d = applyPassiveEvent(d, { remoteAddress: NEW, path: '/inference/go/openai/v1/chat/completions', at: NOW + 4000 }, { pin: NEW, now: NOW + 4000 })
  d = applyPassiveEvent(d, { remoteAddress: OLD, path: '/inference/go/openai/v1/chat/completions', at: NOW + 5000 }, { pin: NEW, now: NOW + 5000 })
  const ev = evaluateFixed({ diag: d, pin: NEW, hook: { installed: true }, proxy: { applies: false, keys: [] } })
  assert.equal(ev.effective, true, 'new-pin traffic proves the pin is applied; old sockets are not a bypass')
  assert.equal(ev.staleKeepAlive, 1)
  assert.equal(ev.previousPin, OLD)
  assert.equal(ev.ratio, 66.7)
  assert.deepEqual(ev.reasons, [])
  assert.ok(ev.hints.includes('stale-keepalive:1'))
})

test('stale keep-alive partial state clears after old sockets stop being observed', () => {
  const OLD = PIN
  const NEW = '104.17.184.232'
  let d = resetDiagForPin(createDiagState(), { pin: OLD, now: NOW })
  d = resetDiagForPin(d, { pin: NEW, now: NOW + 2000 })
  d = applyPassiveEvent(d, { remoteAddress: NEW, path: '/inference/go/openai/v1/chat/completions', at: NOW + 3000 }, { pin: NEW, now: NOW + 3000 })
  d = applyPassiveEvent(d, { remoteAddress: OLD, path: '/inference/go/openai/v1/chat/completions', at: NOW + 4000 }, { pin: NEW, now: NOW + 4000 })
  d = applyPassiveEvent(d, { remoteAddress: NEW, path: '/inference/go/openai/v1/chat/completions', at: NOW + 5000 }, { pin: NEW, now: NOW + 5000 })
  const hook = { installed: true }
  const proxy = { applies: false, keys: [] }

  let ev = evaluateFixed({ diag: d, pin: NEW, hook, proxy, now: NOW + 6000 })
  assert.equal(ev.effective, true)
  assert.equal(ev.staleKeepAlive, 1)
  assert.equal(ev.staleKeepAliveTotal, 1)
  assert.equal(ev.ratio, 66.7)
  assert.ok(ev.hints.includes('stale-keepalive:1'))

  ev = evaluateFixed({ diag: d, pin: NEW, hook, proxy, now: NOW + 4000 + STALE_KEEPALIVE_GRACE_MS + 1 })
  assert.equal(ev.effective, true, 'new-pin traffic still proves the pin is applied')
  assert.equal(ev.staleKeepAlive, 0, 'expired stale traffic must not keep the UI in switching state')
  assert.equal(ev.staleKeepAliveTotal, 1, 'total count stays available for diagnostics')
  assert.equal(ev.ratio, 100, 'expired old-socket traffic must not dilute the effective ratio')
  assert.equal(ev.samples, 2)
  assert.equal(ev.matches, 2)
  assert.deepEqual(ev.reasons, [])
  assert.equal(ev.hints.some((item) => item.startsWith('stale-keepalive')), false)

  // Reusing an old socket later makes the state partial again for the grace period.
  d = applyPassiveEvent(d, { remoteAddress: OLD, path: '/inference/go/openai/v1/chat/completions', at: NOW + 4000 + STALE_KEEPALIVE_GRACE_MS + 2000 }, { pin: NEW, now: NOW + 4000 + STALE_KEEPALIVE_GRACE_MS + 2000 })
  ev = evaluateFixed({ diag: d, pin: NEW, hook, proxy, now: NOW + 4000 + STALE_KEEPALIVE_GRACE_MS + 3000 })
  assert.equal(ev.effective, true)
  assert.equal(ev.staleKeepAlive, 2)
  assert.equal(ev.ratio, 50)
})

test('evaluateFixed combines verification, hook and proxy evidence', () => {
  const hook = { installed: true, lookups: 3, hits: 3 }
  const okVerify = { pin: PIN, ok: true, traceOk: true, remoteAddress: PIN, remoteMatchesPin: true, hookHits: 1, hookLookups: 1, error: '' }
  let ev = evaluateFixed({ diag: { pin: PIN, verify: okVerify, passive: {} }, pin: PIN, hook, proxy: { applies: false, keys: [] } })
  assert.equal(ev.effective, true)
  assert.equal(ev.ratio, 100)
  assert.equal(ev.bypassDetected, false)

  ev = evaluateFixed({
    diag: { pin: PIN, verify: { ...okVerify, ok: false, remoteAddress: '104.17.0.1', remoteMatchesPin: false, traceOk: false } },
    pin: PIN, hook, proxy: { applies: false, keys: [] },
  })
  assert.equal(ev.effective, false)
  assert.ok(ev.reasons.some((r) => r.startsWith('remote-mismatch')))

  ev = evaluateFixed({ diag: { pin: PIN, verify: okVerify, passive: {} }, pin: PIN, hook, proxy: { applies: true, keys: ['HTTPS_PROXY'], dispatcher: 'ProxyAgent' } })
  assert.equal(ev.effective, false)
  assert.ok(ev.reasons.some((r) => r.startsWith('proxy:')))

  ev = evaluateFixed({
    diag: { pin: PIN, verify: null, passive: {}, systemNonCf: [{ ip: '198.18.0.1', source: 'system-native', kind: 'reserved' }] },
    pin: PIN, hook, proxy: { applies: false, keys: [] },
  })
  assert.equal(ev.effective, null)
  assert.ok(ev.hints.some((r) => r.startsWith('system-non-cf')))
})

test('a failed verification with the pin address is reported separately from a bypass', () => {
  const hook = { installed: true }
  const ev = evaluateFixed({
    diag: { pin: PIN, verify: { pin: PIN, ok: false, traceOk: false, remoteAddress: PIN, remoteMatchesPin: true, hookHits: 1, hookLookups: 1, error: 'timeout' }, passive: {} },
    pin: PIN, hook, proxy: { applies: false, keys: [] },
  })
  assert.equal(ev.effective, false)
  assert.equal(ev.verificationFailed, true)
  assert.equal(ev.bypassDetected, false)
  assert.ok(ev.hints.some((r) => r.startsWith('verify-failed')))
})

test('normalizeDiag drops malformed fields and resetDiagForPin clears old observations', () => {
  const raw = {
    semantics: 2,
    pin: PIN,
    passive: { attempts: -3, matches: 4, mismatches: 1, modelRequests: 2 },
    verify: { pin: PIN, ok: true, remoteAddress: PIN, remoteMatchesPin: true },
    systemNonCf: [{ ip: '198.18.0.5', source: 'system-native', kind: 'reserved' }, 'bad'],
    proxy: { applies: true, keys: ['HTTPS_PROXY'], env: { HTTPS_PROXY: 'http://***@x' }, dispatcher: 'ProxyAgent' },
  }
  const d = normalizeDiag(raw, null, NOW)
  assert.equal(d.passive.attempts, 0)
  assert.equal(d.passive.matches, 4)
  assert.equal(d.verify.remoteAddress, PIN)
  assert.equal(d.systemNonCf.length, 1)
  assert.equal(d.proxy.applies, true)
  const switched = resetDiagForPin(d, { pin: '104.17.184.232', now: NOW + 1000 })
  assert.equal(switched.passive.attempts, 0)
  assert.equal(switched.passive.matches, 0)
  assert.equal(switched.verify, null)
  assert.equal(switched.previousPin, PIN)
  assert.equal(switched.proxy.applies, true, 'proxy clue is kept across pin switches')
  assert.equal(__internals.noProxyMatches('opencode.ai', 'opencode.ai'), true)

  // Legacy states without the v2 marker reset passive counters once, so old
  // 60s-grace mismatches do not keep the panel in a false "may not be effective" state.
  const legacy = normalizeDiag({ pin: PIN, passive: { attempts: 9, matches: 6, mismatches: 3 }, verify: { pin: PIN, ok: true } }, null, NOW)
  assert.equal(legacy.semantics, 2)
  assert.equal(legacy.passive.attempts, 0)
  assert.equal(legacy.passive.mismatches, 0)
  assert.equal(legacy.verify.ok, true)

  // Old states without lastStaleAt fall back to lastAt; once that ages past the
  // grace period the panel settles instead of staying stuck on "switching".
  const legacyStale = normalizeDiag({ semantics: 2, pin: PIN, previousPin: '104.17.184.232', passive: { attempts: 3, matches: 2, staleKeepAlive: 1, lastAt: NOW - STALE_KEEPALIVE_GRACE_MS - 1000 } }, null, NOW)
  assert.equal(legacyStale.passive.lastStaleAt, NOW - STALE_KEEPALIVE_GRACE_MS - 1000)
  const ev = evaluateFixed({ diag: legacyStale, pin: PIN, hook: { installed: true }, proxy: { applies: false, keys: [] }, now: NOW })
  assert.equal(ev.effective, true)
  assert.equal(ev.staleKeepAlive, 0)
  assert.equal(ev.ratio, 100)
})
