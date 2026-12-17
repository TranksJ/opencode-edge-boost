import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isServedByZone, validateTraceResponse, isStaticResponse, parseTraceBody,
} from '../lib/probe.js'
import { quantile, summarize, confidenceOf } from '../lib/stats.js'

const traceBody = (overrides = {}) => {
  const fields = { h: 'opencode.ai', colo: 'LAX', loc: 'CN', http: 'http/1.1', ...overrides }
  return Object.entries(fields).map(([k, v]) => `${k}=${v}`).join('\n') + '\n'
}

test('strict trace validation requires HTTP 200 + host + colo + matching cf-ray', () => {
  const good = validateTraceResponse({ status: 200, raw: traceBody(), headers: { 'cf-ray': 'abc-LAX' } }, 'opencode.ai')
  assert.equal(good.ok, true)
  assert.equal(good.colo, 'LAX')
  assert.equal(validateTraceResponse({ status: 200, raw: traceBody({ h: 'evil.example' }), headers: {} }).ok, false)
  assert.equal(validateTraceResponse({ status: 200, raw: traceBody({ colo: '' }), headers: {} }).ok, false)
  assert.equal(validateTraceResponse({ status: 200, raw: traceBody(), headers: { 'cf-ray': 'abc-HKG' } }).reason, 'trace-colo-mismatch')
  assert.equal(validateTraceResponse({ status: 404, raw: traceBody(), headers: {} }).ok, false)
})

test('legacy loose check accepts statuses that strict trace rejects', () => {
  for (const res of [
    { ok: true, status: 404, raw: '<html>not found</html>' },
    { ok: true, status: 401, raw: 'unauthorized' },
    { ok: true, status: 429, raw: 'too many requests' },
    { ok: true, status: 403, raw: '{"error":"blocked"}' },
  ]) {
    assert.equal(isServedByZone(res), true, `loose should accept ${res.status}`)
    assert.equal(validateTraceResponse(res).ok, false, `strict must reject ${res.status}`)
  }
})

test('isStaticResponse requires 2xx + Cloudflare + non-empty small body', () => {
  assert.equal(isStaticResponse({ status: 200, raw: 'User-agent: *', headers: { 'cf-ray': 'x-LAX', server: 'cloudflare' } }).ok, true)
  assert.equal(isStaticResponse({ status: 404, raw: 'x', headers: { 'cf-ray': 'x-LAX' } }).ok, false)
  assert.equal(isStaticResponse({ status: 200, raw: 'x', headers: {} }).ok, false)
  assert.equal(isStaticResponse({ status: 200, raw: '', headers: { 'cf-ray': 'x-LAX' } }).ok, false)
  assert.equal(isStaticResponse({ status: 200, raw: 'Error code: 1020', headers: { 'cf-ray': 'x-LAX' } }).reason, 'platform-error')
})

test('trace body parser handles CRLF and ignores malformed lines', () => {
  const fields = parseTraceBody('h=opencode.ai\r\ncolo=LAX\r\nbroken\r\n')
  assert.deepEqual(fields, { h: 'opencode.ai', colo: 'LAX' })
})

test('quantile/summarize use a stable linear-interpolation P50/P90 definition', () => {
  assert.equal(quantile([10, 20, 30], 0.5), 20)
  assert.equal(quantile([10, 20, 30], 0.9), 28)
  const s = summarize([100, 200, 300, 400, 500])
  assert.equal(s.n, 5)
  assert.equal(s.p50, 300)
  assert.equal(s.p90, 460)
  assert.equal(s.min, 100)
  assert.equal(s.max, 500)
  assert.equal(confidenceOf({ n: 0 }), 0)
  assert.ok(confidenceOf({ n: 5, minSamples: 5, p50: 200, p90: 250 }) > confidenceOf({ n: 1, minSamples: 5, p50: 200, p90: 250 }))
  assert.ok(confidenceOf({ n: 5, minSamples: 5, p50: 200, p90: 800 }) < confidenceOf({ n: 5, minSamples: 5, p50: 200, p90: 250 }))
})
