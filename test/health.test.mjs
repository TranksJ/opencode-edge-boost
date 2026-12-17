import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createHealthState, normalizeHealth, isHealthProbeOk, healthFailureReason,
  applyHealthSuccess, applyHealthFailure, backoffDelayMs, scheduleAfterOutcome, pushHealthEvent,
} from '../lib/health.js'
import { normalizeSettings } from '../lib/config.js'

const NOW = 1_800_000_000_000
const settings = normalizeSettings({
  healthFailThreshold: 2,
  healthRetryDelayMs: 1500,
  healthIntervalMs: 90_000,
  healthBackoffInitialMs: 30_000,
  healthBackoffMaxMs: 15 * 60 * 1000,
  postSwitchCheckDelayMs: 3000,
  maxHealthLog: 20,
})
const okProbe = { ok: true, traceOk: true, remoteAddress: '198.41.208.152', remoteMatchesPin: true, ttfbMs: 1234, tcpMs: 250, tlsMs: 700, colo: 'LAX' }
const badProbe = { ok: false, err: 'timeout', status: 0, traceOk: false }

test('isHealthProbeOk requires strict trace and actual remoteAddress == pin', () => {
  assert.equal(isHealthProbeOk(okProbe, '198.41.208.152'), true)
  assert.equal(isHealthProbeOk({ ...okProbe, remoteAddress: '104.17.0.1', remoteMatchesPin: false }, '198.41.208.152'), false)
  assert.equal(isHealthProbeOk({ ...okProbe, traceOk: false }, '198.41.208.152'), false)
  assert.equal(isHealthProbeOk({ ...okProbe, ok: false, traceOk: false }, '198.41.208.152'), false)
  assert.equal(isHealthProbeOk(null, '198.41.208.152'), false)
  assert.equal(healthFailureReason(badProbe), 'timeout')
  assert.equal(healthFailureReason({ traceOk: false, traceReason: 'http-404' }), 'http-404')
  assert.equal(healthFailureReason({ remoteMatchesPin: false }), 'remote-mismatch')
})

test('first health failure schedules a quick retry; second consecutive failure escalates', () => {
  let h = createHealthState('198.41.208.152')
  let out = applyHealthFailure(h, { ip: '198.41.208.152', probe: badProbe, settings, now: NOW })
  assert.equal(out.action, 'retry')
  assert.equal(out.health.fails, 1)
  assert.equal(out.health.pendingRetry, true)
  assert.equal(out.health.nextAt, NOW + 1500)
  h = out.health
  out = applyHealthFailure(h, { ip: '198.41.208.152', probe: badProbe, settings, now: NOW + 1500 })
  assert.equal(out.action, 'escalate')
  assert.equal(out.health.fails, 2)
  assert.equal(out.health.pendingRetry, false)
  assert.equal(out.reason, 'timeout')
})

test('threshold is configurable and a changed IP resets the failure streak', () => {
  const one = normalizeSettings({ ...settings, healthFailThreshold: 1 })
  let out = applyHealthFailure(createHealthState('198.41.208.152'), { ip: '198.41.208.152', probe: badProbe, settings: one, now: NOW })
  assert.equal(out.action, 'escalate')
  assert.equal(out.health.fails, 1)

  const three = normalizeSettings({ ...settings, healthFailThreshold: 3 })
  let h = createHealthState('198.41.208.152')
  out = applyHealthFailure(h, { ip: '198.41.208.152', probe: badProbe, settings: three, now: NOW })
  assert.equal(out.action, 'retry')
  h = out.health
  out = applyHealthFailure(h, { ip: '198.41.208.152', probe: badProbe, settings: three, now: NOW + 1500 })
  assert.equal(out.action, 'retry')
  h = out.health
  out = applyHealthFailure(h, { ip: '104.17.0.2', probe: badProbe, settings: three, now: NOW + 3000 })
  assert.equal(out.action, 'retry', 'new IP starts a fresh failure streak')
  assert.equal(out.health.fails, 1)
})

test('success resets fails/backoff and marks a quick-retry recovery as a false alarm', () => {
  let h = createHealthState('198.41.208.152')
  h = applyHealthFailure(h, { ip: '198.41.208.152', probe: badProbe, settings, now: NOW }).health
  const out = applyHealthSuccess(h, { ip: '198.41.208.152', probe: okProbe, settings, now: NOW + 1500 })
  assert.equal(out.falseAlarm, true)
  assert.equal(out.health.fails, 0)
  assert.equal(out.health.pendingRetry, false)
  assert.equal(out.health.backoffLevel, 0)
  assert.equal(out.health.lastOk, NOW + 1500)
  assert.equal(out.health.lastTtfbMs, 1234)
  assert.equal(out.health.nextAt, NOW + 1500 + 90_000)

  // A normal periodic success (no pending retry) is not a false alarm.
  const normal = applyHealthSuccess(out.health, { ip: '198.41.208.152', probe: okProbe, settings, now: NOW + 100_000 })
  assert.equal(normal.falseAlarm, false)
})

test('backoff is exponential, capped, and scheduleAfterOutcome maps outcomes', () => {
  const h = { ...createHealthState('198.41.208.152'), backoffLevel: 1 }
  assert.equal(backoffDelayMs(h, settings), 30_000)
  assert.equal(backoffDelayMs({ backoffLevel: 2 }, settings), 60_000)
  assert.equal(backoffDelayMs({ backoffLevel: 7 }, settings), settings.healthBackoffMaxMs)

  const afterSwitch = scheduleAfterOutcome(createHealthState('x'), { outcome: 'switched', settings, now: NOW })
  assert.equal(afterSwitch.nextAt, NOW + 3000)
  const afterRecover = scheduleAfterOutcome({ ...createHealthState('x'), fails: 2 }, { outcome: 'recovered', settings, now: NOW })
  assert.equal(afterRecover.fails, 0)
  assert.equal(afterRecover.nextAt, NOW + 90_000)
  const afterFail = scheduleAfterOutcome({ ...createHealthState('x'), backoffLevel: 1 }, { outcome: 'failed', settings, now: NOW, backoffUntil: NOW + 10 * 60 * 1000 })
  assert.ok(afterFail.backoffLevel >= 2)
  assert.ok(afterFail.nextAt >= NOW + 60_000)
  const afterWait = scheduleAfterOutcome(createHealthState('x'), { outcome: 'wait', settings, now: NOW })
  assert.equal(afterWait.nextAt, NOW + 1500)
})

test('normalizeHealth bounds persisted state and keeps a ring of events', () => {
  const raw = {
    ip: '198.41.208.152', fails: 99, backoffLevel: 99, lastCheck: NOW, lastOk: NOW - 1000,
    pendingRetry: true, nextAt: NOW + 5000, events: Array.from({ length: 50 }, (_, i) => ({ at: 'x', i })),
    bogus: 'ignored',
  }
  const h = normalizeHealth(raw, normalizeSettings({ ...settings, maxHealthLog: 8 }), NOW)
  assert.equal(h.ip, '198.41.208.152')
  assert.equal(h.events.length, 8)
  assert.equal(h.pendingRetry, true)
  assert.equal(h.bogus, undefined)
  const empty = normalizeHealth(null, settings, NOW)
  assert.equal(empty.ip, '')
  assert.ok(empty.nextAt >= NOW)
  const events = []
  for (let i = 0; i < 25; i++) pushHealthEvent({ events }, { i }, settings)
  assert.equal(events.length, 20)
})
