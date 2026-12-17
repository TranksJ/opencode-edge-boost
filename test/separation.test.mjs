// Regression guard for two invariants:
//   1. model TTFT / model speed is never part of link scoring or switching;
//   2. model speed only runs from an explicit action, never from timers/health.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => fs.readFileSync(path.join(ROOT, 'lib', file), 'utf8')
const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const LINK_MODULES = ['probe.js', 'candidates.js', 'stages.js', 'transport.js', 'rank.js', 'policy.js', 'engine.js', 'health.js', 'diag.js', 'stats.js']

test('link/selection modules never read model TTFT, speed state, or llm.stream', () => {
  for (const file of LINK_MODULES) {
    const source = stripComments(read(file))
    for (const forbidden of ['ttft', 'medianTtft', 'llm.stream', 'measureStream', 'speed.js', 'ctx.llm', "get('llm')", 'get("llm")']) {
      assert.equal(source.toLowerCase().includes(forbidden.toLowerCase()), false, `${file} must not reference ${forbidden}`)
    }
  }
})

test('model stream calls live only in user-triggered speed/full-check paths', () => {
  const speed = read('speed.js')
  assert.ok(speed.includes('llm.stream('))
  assert.equal(/api[_-]?key|Authorization/i.test(speed.replace(/\/\/.*$/gm, '')), false, 'speed.js must not read or save API keys')

  const index = read('index.js')
  // measureStream is imported and used in runSpeed + measureModelOnce only.
  const measureCalls = [...index.matchAll(/measureStream\(/g)]
  assert.equal(measureCalls.length, 2, `expected 2 measureStream call sites, got ${measureCalls.length}`)
  const measureModelCalls = [...index.matchAll(/measureModelOnce\(/g)]
  assert.equal(measureModelCalls.length, 2, 'measureModelOnce definition + one chainFull call site')
  // No timer/health/background function invokes runSpeed.
  const timerBlock = index.slice(index.indexOf('function ensureTimers'), index.indexOf('async function attemptRollback'))
  assert.equal(timerBlock.includes('runSpeed'), false)
  assert.equal(timerBlock.includes('speed1'), false)
  const rankStart = index.indexOf('async function rankOnce')
  const rankEnd = index.indexOf('function netSignature')
  assert.equal(index.slice(rankStart, rankEnd).includes('runSpeed'), false)
  const healthStart = index.indexOf('async function checkHealth')
  const healthEnd = index.indexOf('// ---------- 模型测速')
  assert.equal(index.slice(healthStart, healthEnd).includes('runSpeed'), false)
  // speed1/speed3 actions are explicit runAction cases only.
  for (const action of ["case 'speed1'", "case 'speed3'", "case 'chainFull'"]) {
    assert.ok(index.includes(action), `missing explicit action ${action}`)
  }
})

test('edge report keeps model fields in their own chain.model/speed sections', () => {
  const index = read('index.js')
  assert.ok(index.includes('chain.model'))
  assert.ok(index.includes('state.speed'))
  // chain headline is computed from link lanes only; model is attached separately.
  const chain = read('chain.js')
  assert.ok(chain.includes('const headlineMs = mainLane'))
  assert.ok(chain.includes('model,') && chain.includes('headlineMs,'))
})
