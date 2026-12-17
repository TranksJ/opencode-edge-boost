import test from 'node:test'
import assert from 'node:assert/strict'
import {
  decideSwitch, normalizePolicy, createPolicyState, observeRow, ewmaOf, sampleCount, recordRollback,
} from '../lib/policy.js'
import { normalizeSettings } from '../lib/config.js'

const NOW = 1_800_000_000_000
const baseSettings = normalizeSettings({
  autoSwitchMarginPct: 25,
  manualSwitchMarginPct: 10,
  autoMinSamples: 3,
  manualMinSamples: 3,
  staticSamples: 3,
  sampleWindow: 9,
  ewmaAlpha: 0.4,
  confirmDelayMs: 0,
  misSwitchWindowMs: 10 * 60 * 1000,
  maxDecisionLog: 30,
})
const confirmSettings = normalizeSettings({ ...baseSettings, confirmDelayMs: 2000 })

function row(ip, p50, p90 = p50, opts = {}) {
  const samples = opts.samples || Array.from({ length: opts.valid ?? 3 }, () => ({ ok: true, ttfbMs: p50 }))
  return {
    ip,
    staticOk: opts.staticOk !== false,
    traceOk: opts.traceOk !== false,
    staticP50Ms: opts.staticOk === false ? null : p50,
    staticP90Ms: opts.staticOk === false ? null : p90,
    staticValidSamples: opts.staticOk === false ? 0 : (opts.valid ?? 3),
    staticSamples: opts.staticOk === false ? [] : samples,
    traceTtfbMs: opts.traceTtfbMs ?? p50 + 800,
    tcpMs: 250,
    colo: opts.colo || 'LAX',
    score: opts.score ?? p50,
  }
}

function decide(opts) {
  const rows = opts.rows || []
  const ranked = opts.ranked || rows
  const currentIp = opts.currentIp === undefined ? '104.17.0.1' : opts.currentIp
  return decideSwitch({
    reason: opts.reason || 'interval',
    currentIp,
    currentRow: opts.currentRow ?? rows.find((r) => r.ip === currentIp) ?? null,
    ranked,
    rows,
    policy: opts.policy || createPolicyState(),
    settings: opts.settings || baseSettings,
    now: opts.now ?? NOW,
    healthTriggered: opts.healthTriggered,
  })
}

test('initial pin is not counted as an automatic switch', () => {
  const a = row('104.17.0.1', 300)
  const out = decide({ currentIp: '', currentRow: null, rows: [a], ranked: [a], reason: 'boot' })
  assert.equal(out.switch, true)
  assert.equal(out.decision.reasonCode, 'initial-pin')
  assert.equal(out.policy.counters.switches, 0)
  assert.equal(out.policy.counters.autoSwitches, 0)
  assert.equal(out.policy.lastSwitch, null)
  assert.equal(out.policy.decisions.length, 1)
})

test('auto switch requires the configured 25% margin plus sample evidence', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 200)
  const out = decide({ rows: [a, b], ranked: [b, a], reason: 'interval' })
  assert.equal(out.switch, true)
  assert.equal(out.decision.reasonCode, 'auto-faster')
  assert.equal(out.decision.action, 'switch')
  assert.equal(out.policy.counters.autoSwitches, 1)
  assert.equal(out.policy.counters.switches, 1)
  assert.equal(out.policy.lastSwitch.from, '104.17.0.1')
  assert.equal(out.policy.lastSwitch.to, '104.17.0.2')
  assert.equal(out.policy.lastSwitch.verdict, 'pending')
  assert.ok(out.decision.improvementPct > 30)
  assert.equal(out.policy.decisions.at(-1).action, 'switch')
})

test('13% faster is kept in auto mode but accepted in manual mode', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 260)
  const auto = decide({ rows: [a, b], ranked: [b, a], reason: 'interval' })
  assert.equal(auto.switch, false)
  assert.equal(auto.decision.reasonCode, 'not-faster')
  assert.equal(auto.policy.counters.autoSwitches, 0)
  const manual = decide({ rows: [a, b], ranked: [b, a], reason: 'action' })
  assert.equal(manual.switch, true)
  assert.equal(manual.decision.reasonCode, 'manual-faster')
  assert.equal(manual.policy.counters.manualSwitches, 1)
  assert.equal(manual.policy.lastSwitch, null, 'manual switches are not auto mis-switch candidates')
})

test('auto-on no longer bypasses the auto margin with a 10% immediate switch', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 260)
  const out = decide({ rows: [a, b], ranked: [b, a], reason: 'auto-on' })
  assert.equal(out.switch, false)
  assert.equal(out.decision.mode, 'auto')
  assert.equal(out.decision.reasonCode, 'not-faster')
})

test('a worse P90 tail blocks a switch even when P50 looks faster', () => {
  const a = row('104.17.0.1', 300, 320)
  const b = row('104.17.0.2', 200, 380)
  const out = decide({ rows: [a, b], ranked: [b, a], reason: 'interval' })
  assert.equal(out.switch, false)
  assert.equal(out.decision.reasonCode, 'tail-worse')
})

test('smaller margin / custom threshold is honored', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 260)
  const settings = normalizeSettings({ ...baseSettings, autoSwitchMarginPct: 10 })
  const out = decide({ rows: [a, b], ranked: [b, a], reason: 'interval', settings })
  assert.equal(out.switch, true)
  assert.equal(out.decision.reasonCode, 'auto-faster')
  assert.equal(out.decision.marginPct, 10)
})

test('default auto switching needs one short confirmation round, not a fixed 8 second wait', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 200)
  const first = decide({ rows: [a, b], ranked: [b, a], reason: 'interval', settings: confirmSettings })
  assert.equal(first.switch, false)
  assert.equal(first.decision.reasonCode, 'confirm-needed')
  assert.equal(first.decision.needsConfirm, true)
  assert.equal(first.decision.pending.to, '104.17.0.2')
  assert.equal(first.policy.counters.switches, 0)
  assert.equal(sampleCount(first.policy, '104.17.0.2'), 3)

  // Simulate the quick follow-up run at +2s.
  const second = decide({
    rows: [a, b], ranked: [b, a], reason: 'confirm', settings: confirmSettings,
    policy: first.policy, now: NOW + 2000,
  })
  assert.equal(second.switch, true)
  assert.equal(second.decision.reasonCode, 'auto-faster')
  assert.equal(second.decision.confirmed, true)
  assert.equal(second.decision.needsConfirm, false)
  assert.equal(second.policy.pending, null)
  assert.equal(second.policy.counters.autoSwitches, 1)
  assert.ok(sampleCount(second.policy, '104.17.0.2') >= 4)
})

test('confirmation round that no longer reproduces the improvement keeps the current IP', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 200)
  const first = decide({ rows: [a, b], ranked: [b, a], reason: 'interval', settings: confirmSettings })
  assert.equal(first.decision.reasonCode, 'confirm-needed')
  // Confirmation sees a noisier B; it is no longer 25% faster.
  const a2 = row('104.17.0.1', 300)
  const b2 = row('104.17.0.2', 280)
  const second = decide({
    rows: [a2, b2], ranked: [b2, a2], reason: 'confirm', settings: confirmSettings,
    policy: first.policy, now: NOW + 2000,
  })
  assert.equal(second.switch, false)
  assert.equal(second.decision.reasonCode, 'confirm-not-reproduced')
  assert.equal(second.policy.pending, null)
  assert.equal(second.policy.counters.autoSwitches, 0)
})

test('manual action and emergency health switch skip the confirmation round', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 260)
  const manual = decide({ rows: [a, b], ranked: [b, a], reason: 'action', settings: confirmSettings })
  assert.equal(manual.switch, true)
  assert.equal(manual.decision.reasonCode, 'manual-faster')
  assert.equal(manual.decision.confirmed, false)
  const aBad = row('104.17.0.1', 300, 300, { traceOk: false })
  const health = decide({ rows: [aBad, b], ranked: [b], reason: 'unhealthy', healthTriggered: true, settings: confirmSettings })
  assert.equal(health.switch, true)
  assert.equal(health.decision.reasonCode, 'health-current-unreachable')
  assert.equal(health.decision.needsConfirm, false)
})

test('confirmation can be disabled; insufficient samples then keep the current IP', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 200)
  const settings = normalizeSettings({ ...baseSettings, autoMinSamples: 6, confirmDelayMs: 0 })
  const out = decide({ rows: [a, b], ranked: [b, a], reason: 'interval', settings })
  assert.equal(out.switch, false)
  assert.equal(out.decision.reasonCode, 'insufficient-samples')
  assert.equal(out.decision.needsConfirm, false)
})

test('current trace failure allows immediate emergency switch without margin', () => {
  const a = row('104.17.0.1', 300, 300, { traceOk: false })
  const b = row('104.17.0.2', 500, 520)
  const out = decide({ rows: [a, b], ranked: [b], reason: 'interval' })
  assert.equal(out.switch, true)
  assert.equal(out.decision.reasonCode, 'current-unreachable')
  assert.equal(out.policy.counters.switches, 1)
  assert.equal(out.policy.lastSwitch.verdict, 'pending')
  assert.equal(out.policy.lastSwitch.from, '104.17.0.1')
})

test('health-triggered rank that finds the current IP still reachable counts a false alarm and keeps it', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 260)
  const out = decide({ rows: [a, b], ranked: [b, a], reason: 'unhealthy', healthTriggered: true })
  assert.equal(out.switch, false)
  assert.equal(out.decision.healthRecovered, true)
  assert.equal(out.policy.counters.healthFalseAlarms, 1)
  assert.equal(out.policy.counters.switches, 0)
})

test('current IP with trace ok but static failure is kept in auto, switchable manually', () => {
  const a = row('104.17.0.1', 300, 300, { staticOk: false })
  const b = row('104.17.0.2', 500, 520)
  const auto = decide({ rows: [a, b], ranked: [b], reason: 'interval' })
  assert.equal(auto.switch, false)
  assert.equal(auto.decision.reasonCode, 'current-degraded')
  const manual = decide({ rows: [a, b], ranked: [b], reason: 'action' })
  assert.equal(manual.switch, true)
  assert.equal(manual.decision.reasonCode, 'manual-current-degraded')
})

test('previous switch is evaluated for mis-switch when the old IP recovers and is faster', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 200)
  const first = decide({ rows: [a, b], ranked: [b, a], reason: 'interval' })
  assert.equal(first.policy.lastSwitch.verdict, 'pending')
  // Next round: A recovers strongly (80 ms) and is faster than B; B is still healthy.
  const a2 = row('104.17.0.1', 80)
  const b2 = row('104.17.0.2', 200)
  const second = decide({
    rows: [a2, b2], ranked: [a2, b2], currentIp: '104.17.0.2',
    currentRow: b2, policy: first.policy, now: NOW + 60_000,
  })
  assert.equal(second.policy.counters.misSwitches, 1)
  assert.equal(second.policy.decisions.find((d) => d.action === 'verdict')?.verdict, 'mis-switch')
  assert.equal(second.switch, true, 'A is now clearly faster and auto switches back')
  assert.equal(second.decision.reasonCode, 'auto-faster')
})

test('a healthy new IP after a switch is marked good, not mis-switched', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 200)
  const first = decide({ rows: [a, b], ranked: [b, a], reason: 'interval' })
  const a2 = row('104.17.0.1', 300)
  const b2 = row('104.17.0.2', 200)
  const second = decide({
    rows: [a2, b2], ranked: [b2, a2], currentIp: '104.17.0.2',
    currentRow: b2, policy: first.policy, now: NOW + 60_000,
  })
  assert.equal(second.policy.counters.misSwitches, 0)
  assert.equal(second.policy.lastSwitch.verdict, 'good')
  const verdict = second.policy.decisions.find((d) => d.action === 'verdict')
  assert.equal(verdict.verdict, 'good')
})

test('pending mis-switch verdict expires after the configured window', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 200)
  const first = decide({ rows: [a, b], ranked: [b, a], reason: 'interval' })
  const second = decide({
    rows: [a, b], ranked: [b, a], currentIp: '104.17.0.2', currentRow: b,
    policy: first.policy, now: NOW + 11 * 60 * 1000,
  })
  assert.equal(second.policy.lastSwitch.verdict, 'expired')
  assert.equal(second.policy.counters.misSwitches, 0)
})

test('observeRow builds a sliding window and EWMA; normalizePolicy prunes stale/bad data', () => {
  const policy = createPolicyState()
  const rows = [row('104.17.0.1', 300), row('104.17.0.1', 240)]
  observeRow(policy, rows[0], baseSettings, NOW)
  observeRow(policy, rows[1], baseSettings, NOW + 1000)
  assert.equal(sampleCount(policy, '104.17.0.1'), 6)
  const ewma = ewmaOf(policy, '104.17.0.1')
  assert.ok(ewma < 300 && ewma > 240)
  const normalized = normalizePolicy({
    window: {
      '104.17.0.1': [{ ms: 100, at: NOW - 2 * 60 * 60 * 1000 }, { ms: 200, at: NOW - 1000 }, 'bad'],
      'not-an-ip': [{ ms: 200, at: NOW }],
    },
    ewma: { '104.17.0.1': 200, '10.0.0.1': 10 },
    counters: { switches: -5, misSwitches: 3, bogus: 99 },
    lastSwitch: { from: 'a', to: 'b', at: NOW, verdict: 'weird' },
    decisions: [{ action: 'keep' }, null, 'x'],
  }, baseSettings, NOW)
  assert.equal(normalized.window['104.17.0.1'].length, 1)
  assert.equal(normalized.counters.switches, 0)
  assert.equal(normalized.counters.misSwitches, 3)
  assert.equal(normalized.counters.bogus, undefined)
  assert.equal(normalized.lastSwitch.verdict, 'pending')
  assert.equal(normalized.decisions.length, 1)
})

test('decision log is bounded and contains reason/evidence fields', () => {
  const settings = normalizeSettings({ ...baseSettings, maxDecisionLog: 5 })
  let policy = createPolicyState()
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 200)
  for (let i = 0; i < 8; i++) {
    policy = decide({ rows: [a, b], ranked: [b, a], reason: 'interval', policy, settings, now: NOW + i * 1000 }).policy
  }
  assert.equal(policy.decisions.length, 5)
  const last = policy.decisions.at(-1)
  assert.ok(last.at && last.reason && last.action && last.mode)
  assert.ok(last.current && last.challenger)
  assert.ok(Number.isFinite(last.improvementPct))
})

test('recordRollback counts the rollback and marks the pending switch as a mis-switch once', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 200)
  const first = decide({ rows: [a, b], ranked: [b, a], reason: 'interval' })
  assert.equal(first.policy.lastSwitch.verdict, 'pending')
  let policy = recordRollback(first.policy, { from: '104.17.0.2', to: '104.17.0.1', settings: baseSettings, now: NOW + 5000 })
  assert.equal(policy.counters.rollbacks, 1)
  assert.equal(policy.counters.misSwitches, 1)
  assert.equal(policy.lastSwitch.verdict, 'mis-switch')
  assert.equal(policy.lastSwitch.verdictReason, 'health-rollback')
  assert.equal(policy.decisions.at(-1).action, 'rollback')
  // Calling again must not double-count the same mis-switch.
  policy = recordRollback(policy, { from: '104.17.0.2', to: '104.17.0.1', settings: baseSettings, now: NOW + 6000 })
  assert.equal(policy.counters.rollbacks, 2)
  assert.equal(policy.counters.misSwitches, 1)
})

test('retry switch rotates to the best healthy alternative even when current still ranks first', () => {
  const a = row('104.17.0.1', 300)
  const b = row('104.17.0.2', 320)
  const out = decide({ rows: [a, b], ranked: [a, b], reason: 'retry' })
  assert.equal(out.switch, true)
  assert.equal(out.decision.mode, 'retry')
  assert.equal(out.decision.reasonCode, 'retry-switch')
  assert.equal(out.decision.to, '104.17.0.2')
  assert.equal(out.decision.marginPct, 0, 'a retry switches to the best healthy alternative without a speed margin')
  assert.equal(out.policy.counters.retrySwitches, 1)
  assert.equal(out.policy.counters.autoSwitches, 0)
  assert.equal(out.policy.counters.manualSwitches, 0)
  assert.equal(out.policy.lastSwitch, null, 'retry switches are not auto mis-switch candidates')
})

test('retry switch skips unhealthy and low-sample candidates and picks the best healthy alternative', () => {
  const a = row('104.17.0.1', 100)
  const bad = row('104.17.0.2', 50, 50, { staticOk: false })
  const low = row('104.17.0.3', 60, 60, { valid: 1 })
  const good = row('104.17.0.4', 200, 220)
  const out = decide({ rows: [a, bad, low, good], ranked: [bad, low, good, a], reason: 'retry' })
  assert.equal(out.switch, true)
  assert.equal(out.decision.to, '104.17.0.4')
  assert.equal(out.decision.reasonCode, 'retry-switch')
})

test('retry keeps current when there is no healthy alternative with enough samples', () => {
  const a = row('104.17.0.1', 300)
  const low = row('104.17.0.2', 200, 200, { valid: 1 })
  const out = decide({ rows: [a, low], ranked: [low, a], reason: 'retry' })
  assert.equal(out.switch, false)
  assert.equal(out.decision.reasonCode, 'current-best')
  assert.equal(out.policy.counters.retrySwitches, 0)
})

test('retry with an unreachable current IP switches immediately to the best reachable candidate', () => {
  const a = row('104.17.0.1', 300, 300, { traceOk: false })
  const b = row('104.17.0.2', 500, 520)
  const out = decide({ rows: [a, b], ranked: [b], reason: 'retry' })
  assert.equal(out.switch, true)
  assert.equal(out.decision.mode, 'retry')
  assert.equal(out.decision.reasonCode, 'current-unreachable')
  assert.equal(out.decision.to, '104.17.0.2')
  assert.equal(out.policy.counters.retrySwitches, 1)
})

test('retry can leave a current IP whose static probe failed for a healthy alternative', () => {
  const a = row('104.17.0.1', 300, 300, { staticOk: false })
  const b = row('104.17.0.2', 500, 520)
  const out = decide({ rows: [a, b], ranked: [b], reason: 'retry' })
  assert.equal(out.switch, true)
  assert.equal(out.decision.reasonCode, 'retry-switch')
  assert.equal(out.decision.to, '104.17.0.2')
})
