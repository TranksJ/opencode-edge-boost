// The strategy is retry-triggered now: no startup/interval/network/health
// selection may run, and an opencode model-request retry must finish its IP
// selection before the retry is handed back to the agent loop.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(ROOT, 'lib', 'index.js'), 'utf8')

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oeb-retry-hook-test-'))
const dataDir = path.join(tempDir, 'opencode-edge-boost')
fs.mkdirSync(dataDir, { recursive: true })
const stateFile = path.join(dataDir, 'state.json')
const PIN = '198.41.208.152'
fs.writeFileSync(stateFile, JSON.stringify({
  schemaVersion: 5,
  // Deliberately old: the new host must ignore this and persist false.
  auto: true,
  pin: { ip: PIN, host: 'opencode.ai', colo: 'LAX', firstByteMs: 200, p50Ms: 200, p90Ms: 220 },
  health: { ip: PIN, fails: 0, nextAt: Date.now() + 60 * 60 * 1000, events: [] },
  settings: { verifyAfterSelect: false },
}))

const previousProfile = process.env.DSH_PROFILE_DIR
process.env.DSH_PROFILE_DIR = tempDir
const module = await import('../lib/index.js')
const { makeRequestErrorHandler } = module.__test

const disposers = []
const hooks = []
const ctx = {
  effect(fn) {
    const dispose = fn()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  },
  inject() {},
  get(name) {
    if (name === 'agentDefaultModel') {
      return { currentSelection: () => ({ provider: 'opencode-go', model: 'deepseek-v4.1-flash' }) }
    }
    return undefined
  },
  on(name, listener, options) {
    const entry = { name, listener, options, removed: false }
    hooks.push(entry)
    return () => { entry.removed = true }
  },
}
module.apply(ctx)

test('apply registers an outermost request-error hook, drops legacy auto and health state, and sets no timers', () => {
  assert.equal(hooks.length, 1)
  assert.equal(hooks[0].name, 'agent/request-error')
  assert.deepEqual(hooks[0].options, { prepend: true }, 'must wrap the built-in retry listener so it sees its retry decision')
  const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  assert.equal(persisted.schemaVersion, 7)
  assert.equal(persisted.auto, false)
  assert.equal('health' in persisted, false, 'legacy health-check state is removed on migration')
  assert.equal('rollback' in persisted, false, 'legacy health-rollback state is removed on migration')
  assert.equal(module.__test.report('zh').edge.auto, false)

  // No automatic selection loops and no periodic health checks remain in the
  // host: rankOnce is entered only by manual test or the retry handler.
  assert.equal(source.includes('setInterval('), false)
  assert.equal(source.includes('setTimeout('), false, 'the host must not schedule background work anymore')
  for (const removed of ['checkHealth', 'healthTimer', 'armHealthTimer', './health.js']) {
    assert.equal(source.includes(removed), false, `removed health-check code must be gone: ${removed}`)
  }
  for (const reason of ['boot', 'interval', 'network-change', 'auto-on', 'unhealthy']) {
    assert.equal(source.includes(`reason: '${reason}'`), false, `automatic trigger must be gone: ${reason}`)
  }
  assert.equal(source.includes('state.auto'), false)
})

test('request-error handler does nothing when the error is terminal', async () => {
  const calls = []
  const handler = makeRequestErrorHandler(async (options) => { calls.push(options) })
  let nextCalls = 0
  const result = await handler(
    { provider: 'opencode-go', signal: new AbortController().signal },
    async () => { nextCalls++; return undefined },
  )
  assert.equal(nextCalls, 1)
  assert.equal(result, undefined)
  assert.equal(calls.length, 0, 'a terminal failure must not switch IP')
})

test('request-error handler skips other providers, aborted turns, and thrown next()', async () => {
  const calls = []
  const run = async (options) => { calls.push(options) }
  const handler = makeRequestErrorHandler(run)
  const retry = async () => ({ kind: 'retry' })
  assert.deepEqual(await handler({ provider: 'deepseek-account', signal: new AbortController().signal }, retry), { kind: 'retry' })
  const aborted = new AbortController()
  aborted.abort()
  assert.deepEqual(await handler({ provider: 'opencode-go', signal: aborted.signal }, retry), { kind: 'retry' })
  assert.equal(calls.length, 0, 'non-opencode or aborted retries must leave DNS untouched')

  const boom = new Error('request pipeline failed')
  await assert.rejects(handler({ provider: 'opencode-go', signal: new AbortController().signal }, async () => { throw boom }), boom)
  assert.equal(calls.length, 0)
})

test('opencode retry waits for next() to choose retry, then finishes selection before returning it', async () => {
  let finishSelection
  const gate = new Promise((resolve) => { finishSelection = resolve })
  const order = []
  const calls = []
  const handler = makeRequestErrorHandler(async (options) => {
    calls.push(options)
    order.push('selection-start')
    await gate
    order.push('selection-done')
  })
  let handedBack = false
  const pending = handler(
    { agent: { id: 'session-1' }, provider: 'opencode-go', signal: new AbortController().signal },
    async () => {
      order.push('next-called')
      await new Promise((resolve) => setImmediate(resolve))
      order.push('next-resolved-retry')
      return { kind: 'retry' }
    },
  ).then((action) => { handedBack = true; return action })

  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(order, ['next-called', 'next-resolved-retry', 'selection-start'])
  assert.equal(handedBack, false, 'the retry must stay blocked while the new IP is being selected')
  finishSelection()
  assert.deepEqual(await pending, { kind: 'retry' })
  assert.deepEqual(order, ['next-called', 'next-resolved-retry', 'selection-start', 'selection-done'])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].apply, true)
  assert.equal(calls[0].reason, 'retry')
  assert.ok(calls[0].signal, 'the turn signal is forwarded so a late abort can suppress the switch')
})

test('aborting the turn releases the retry without waiting for a stuck selection', async () => {
  const controller = new AbortController()
  let finishSelection
  const handler = makeRequestErrorHandler(() => new Promise((resolve) => { finishSelection = resolve }))
  let handedBack = false
  const pending = handler(
    { provider: 'opencode-go', signal: controller.signal },
    async () => ({ kind: 'retry' }),
  ).then((action) => { handedBack = true; return action })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(handedBack, false)
  controller.abort()
  assert.deepEqual(await pending, { kind: 'retry' }, 'an aborted retry is still returned for the loop to cancel')
  assert.equal(handedBack, true)
  finishSelection({})
})

test('a retry waits for an in-flight selection and then runs its own pass instead of sharing the result', async () => {
  const { waitForIdle } = module.__test
  let releaseFirst
  const first = new Promise((resolve) => { releaseFirst = resolve })
  let current = first
  let taskCalls = 0
  let result
  const done = waitForIdle(() => current, undefined, async () => {
    taskCalls++
    result = 'retry-pass'
    return result
  }).then((value) => { result = value })
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(taskCalls, 0, 'must not reuse or race the in-flight selection')
  current = null
  releaseFirst({ switched: false })
  await done
  assert.equal(taskCalls, 1)
  assert.equal(result, 'retry-pass')

  const aborted = new AbortController()
  aborted.abort()
  let ran = 0
  const skipped = await waitForIdle(() => Promise.resolve(), aborted.signal, async () => { ran++ })
  assert.equal(skipped, null)
  assert.equal(ran, 0, 'an aborted retry does not start a new selection')
})

test('a selection error is recorded but never blocks the retry itself', async () => {
  const handler = makeRequestErrorHandler(async () => { throw new Error('probe exploded') })
  const action = await handler(
    { provider: 'opencode-go', signal: new AbortController().signal },
    async () => ({ kind: 'retry' }),
  )
  assert.deepEqual(action, { kind: 'retry' })
  const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  assert.equal(persisted.lastError, 'retry-select-failed:probe exploded')
})

test('cleanup', () => {
  for (const dispose of disposers.reverse()) { try { dispose() } catch {} }
  assert.equal(hooks[0].removed, true, 'dispose must unregister the retry listener')
  if (previousProfile === undefined) delete process.env.DSH_PROFILE_DIR
  else process.env.DSH_PROFILE_DIR = previousProfile
  fs.rmSync(tempDir, { recursive: true, force: true })
})
