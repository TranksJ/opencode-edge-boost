import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SETTINGS, normalizeSettings, applySettingsPatch, publicSettings, EDITABLE_KEYS,
} from '../lib/config.js'

test('normalizeSettings clamps numeric policy thresholds', () => {
  const s = normalizeSettings({
    autoSwitchMarginPct: 999,
    manualSwitchMarginPct: -3,
    autoMinSamples: 99,
    runBudgetMs: 1,
    staticSamples: 2,
    coloPriorCapMs: 9999,
    healthIntervalMs: 12345,
  })
  assert.equal(s.autoSwitchMarginPct, 60)
  assert.equal(s.manualSwitchMarginPct, 0)
  assert.equal(s.autoMinSamples, 15)
  assert.equal(s.runBudgetMs, 3000)
  assert.equal(s.staticSamples, 3)
  assert.equal(s.coloPriorCapMs, 300)
  assert.equal('healthIntervalMs' in s, false, 'removed health-check settings are ignored')
})

test('normalizeSettings keeps defaults for bad types, unknown keys, and unsafe static paths', () => {
  const s = normalizeSettings({
    autoSwitchMarginPct: 'not-a-number',
    staticPath: 'https://evil.example/x',
    unknownKey: 1,
    bypassWarn: false,
    healthFailThreshold: 1,
  })
  assert.equal(s.autoSwitchMarginPct, DEFAULT_SETTINGS.autoSwitchMarginPct)
  assert.equal(s.staticPath, '/robots.txt')
  assert.equal('unknownKey' in s, false)
  assert.equal(s.bypassWarn, false)
  assert.equal('healthFailThreshold' in s, false, 'removed health-check settings are ignored')
})

test('normalizeSettings accepts whitelisted static paths', () => {
  assert.equal(normalizeSettings({ staticPath: '/favicon.ico' }).staticPath, '/favicon.ico')
  assert.equal(normalizeSettings({ staticPath: '/cdn-cgi/trace' }).staticPath, '/cdn-cgi/trace')
})

test('fractional scoring/EWMA thresholds survive normalization (no integer rounding)', () => {
  const once = normalizeSettings({ p90Weight: 0.35, ewmaAlpha: 0.4 })
  assert.equal(once.p90Weight, 0.35)
  assert.equal(once.ewmaAlpha, 0.4)
  const twice = normalizeSettings(once)
  assert.equal(twice.p90Weight, 0.35)
  assert.equal(twice.ewmaAlpha, 0.4)
  assert.equal(normalizeSettings({ p90Weight: 5 }).p90Weight, 1)
  assert.equal(normalizeSettings({ ewmaAlpha: 0.01 }).ewmaAlpha, 0.1)
})

test('manual/retry minimum samples can never exceed the retained sliding window', () => {
  assert.equal(normalizeSettings({ manualMinSamples: 10 }).manualMinSamples, 9)
  assert.equal(normalizeSettings({ manualMinSamples: 8, sampleWindow: 5 }).manualMinSamples, 5)
})

test('applySettingsPatch only changes editable keys and reports changes', () => {
  const before = normalizeSettings()
  const result = applySettingsPatch(before, {
    autoSwitchMarginPct: 30,
    manualMinSamples: 4,
    traceTimeoutMs: 2600,
    maxCandidates: 12, // not editable from UI
  })
  assert.equal(result.settings.autoSwitchMarginPct, 30)
  assert.equal(result.settings.manualMinSamples, 4)
  assert.equal(result.settings.traceTimeoutMs, 2600)
  assert.equal(result.settings.maxCandidates, before.maxCandidates)
  assert.deepEqual(result.changed.sort(), ['autoSwitchMarginPct', 'manualMinSamples', 'traceTimeoutMs'].sort())
})

test('publicSettings exposes editable thresholds and safe flags only', () => {
  const pub = publicSettings()
  for (const key of EDITABLE_KEYS) assert.equal(typeof pub[key], 'number', key)
  assert.equal(pub.staticPath, '/robots.txt')
  assert.equal(typeof pub.bypassWarn, 'boolean')
  assert.equal('maxCandidates' in pub, false)
  assert.equal('host' in pub, false)
})
