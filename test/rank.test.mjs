import test from 'node:test'
import assert from 'node:assert/strict'
import { rankCandidates, scoreCandidate, coloPriorMs, explainRank } from '../lib/rank.js'
import { rankAddresses, NEAR_COLOS } from '../lib/probe.js'
import { normalizeSettings } from '../lib/config.js'

const settings = normalizeSettings()
const mk = (ip, colo, p50, p90, extra = {}) => ({
  ip, colo, traceColo: colo, staticOk: true, traceOk: true, staticValidSamples: 3,
  staticP50Ms: p50, staticP90Ms: p90, traceTtfbMs: p90 + 100, tcpMs: 250, firstByteMs: p50, ...extra,
})

test('colo prior is bounded and no longer a hard bucket', () => {
  assert.equal(coloPriorMs('HKG', settings), 0)
  assert.equal(coloPriorMs('LAX', settings), settings.coloPriorCapMs)
  assert.equal(coloPriorMs('ZZZ', settings), settings.coloPriorCapMs)
  assert.equal(coloPriorMs('', settings), settings.coloPriorCapMs)
  assert.ok(NEAR_COLOS.includes('HKG'))
})

test('a much faster far edge beats a slow near-region colo', () => {
  const near = mk('104.17.0.10', 'HKG', 500, 520)
  const far = mk('104.17.0.11', 'LAX', 200, 220)
  const ranked = rankCandidates([near, far], settings)
  assert.equal(ranked[0].ip, far.ip)
  assert.ok(ranked[0].score < ranked[1].score)
  // legacy behavior would still pick the near colo first
  const legacy = rankAddresses([{ ...near, rtt: 250 }, { ...far, rtt: 250 }])
  assert.equal(legacy[0].ip, near.ip)
})

test('near-colo prior can only compensate within its cap, not hundreds of ms', () => {
  const near = mk('104.17.0.10', 'HKG', 300, 320)
  const far = mk('104.17.0.11', 'LAX', 200, 220)
  const ranked = rankCandidates([near, far], settings)
  assert.equal(ranked[0].ip, far.ip, '300 ms near-colo must lose to 200 ms far edge')

  const closeNear = mk('104.17.0.12', 'HKG', 230, 240)
  const closeFar = mk('104.17.0.13', 'LAX', 200, 220)
  const close = rankCandidates([closeNear, closeFar], settings)
  assert.equal(close[0].ip, closeNear.ip, 'a 30 ms gap may be compensated by the bounded prior')
})

test('same colo is ordered by P50/P90 and confidence, not P50 alone', () => {
  const outlier = mk('104.17.0.10', 'LAX', 200, 700)
  const stable = mk('104.17.0.11', 'LAX', 240, 260)
  const ranked = rankCandidates([outlier, stable], settings)
  assert.equal(ranked[0].ip, stable.ip, 'P90 tail must outweigh a slightly lower P50')
  assert.ok(ranked[0].tailPenaltyMs < ranked[1].tailPenaltyMs)

  const lowConfidence = mk('104.17.0.12', 'LAX', 200, 200, { staticValidSamples: 1 })
  const confident = mk('104.17.0.13', 'LAX', 210, 240, { staticValidSamples: 3 })
  const conf = rankCandidates([lowConfidence, confident], settings)
  assert.equal(conf[0].ip, confident.ip, 'single-sample candidate must be penalized')
  assert.ok(conf[0].confidence > conf[1].confidence)
  assert.ok(conf[1].uncertaintyPenaltyMs > 0)
})

test('score details are deterministic and contain no model field', () => {
  const entry = mk('104.17.0.10', 'LAX', 210, 260)
  const scored = scoreCandidate(entry, settings)
  assert.equal(scored.tailPenaltyMs, 18)
  assert.equal(scored.score, 210 + 18 + 0 + settings.coloPriorCapMs)
  assert.equal(scored.confidence, 1)
  assert.equal('ttftMs' in scored, false)
  assert.equal('model' in scored, false)
  assert.match(explainRank(scored), /score=/)
  // Even if a caller accidentally attaches model data, the ranker ignores it.
  const withModel = scoreCandidate({ ...entry, ttftMs: 9999, model: { medianTtftMs: 9999 } }, settings)
  assert.equal(withModel.score, scored.score)
})

test('ties fall back to TCP/trace/IP deterministically', () => {
  const a = mk('104.17.0.20', 'LAX', 200, 220, { tcpMs: 300, traceTtfbMs: 1500 })
  const b = mk('104.17.0.21', 'LAX', 200, 220, { tcpMs: 250, traceTtfbMs: 1500 })
  const ranked = rankCandidates([a, b], settings)
  assert.equal(ranked[0].ip, b.ip)
})
