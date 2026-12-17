// Loads client.js with a fake ModuleLoader/React to verify its locale dictionaries
// cover every t('key') used by the panel. No browser or real React is needed.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')

test('client bundle registers complete en/zh dictionaries for every t() key', () => {
  let definition = null
  globalThis.window = {
    __ModuleLoader__: {
      load(def) { definition = def },
    },
  }
  // Execute the plain-JS client bundle with the fake loader; no browser needed.
  new Function(source)()
  const fakeReact = {
    createElement: () => null,
    useState: (v) => [v, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useSyncExternalStore: () => ({ active: 'en' }),
  }
  const require = (id) => {
    if (id === 'react') return fakeReact
    throw new Error('unexpected require ' + id)
  }
  assert.ok(definition, 'client.js must call window.__ModuleLoader__.load')
  assert.equal(definition.id, 'opencode-edge-boost')
  const plugin = definition.factory(require)
  assert.deepEqual(plugin.inject, ['slots', 'locale'])

  let registered = null
  const disposers = []
  const ctx = {
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    locale: {
      register(namespace, dicts) { registered = { namespace, dicts } },
      bind() { return (key) => key },
      subscribe() { return () => {} },
      getSnapshot() { return { active: 'zh' } },
    },
    slots: {
      inject(name, fn) { fn() },
      register() { return () => {} },
    },
  }
  plugin.apply(ctx)
  assert.ok(registered, 'locale.register must be called')
  assert.equal(registered.namespace, 'opencode-edge-boost')
  const { en, zh } = registered.dicts
  assert.ok(en && zh)
  assert.equal(en.route, 'Speed route', 'top route line must keep its route label')
  assert.equal(zh.route, '测速路由', 'top route line must keep its route label')
  assert.equal(en.routeFromTo, 'From → to', 'decision table needs its own header key')
  assert.equal(zh.routeFromTo, '从 → 到', 'decision table needs its own header key')

  const keys = [...source.matchAll(/\bt\('([^']+)'\)/g)].map((m) => m[1])
  const unique = [...new Set(keys)]
  assert.ok(unique.length > 20)
  for (const key of unique) {
    assert.ok(key in en, `missing en key: ${key}`)
    assert.ok(key in zh, `missing zh key: ${key}`)
  }
  // The settings page must render the effectiveness warning and diagnostics.
  assert.ok(source.includes('fixed?.warning'))
  assert.ok(source.includes('diagTitle'))
  assert.ok(source.includes('routeNotice'))
  for (const dispose of disposers) dispose?.()
  delete globalThis.window
})

test('client dictionaries have no duplicate keys and layout fixes stay in place', () => {
  for (const lang of ['en', 'zh']) {
    const start = source.indexOf(`\n      ${lang}: {`)
    const end = source.indexOf('\n      },', start)
    const block = source.slice(start, end)
    const keys = [...block.matchAll(/^\s{8}([A-Za-z0-9_]+):/gm)].map((match) => match[1])
    const seen = new Map()
    for (const key of keys) seen.set(key, (seen.get(key) || 0) + 1)
    const duplicates = [...seen].filter(([, count]) => count > 1).map(([key]) => key)
    assert.deepEqual(duplicates, [], `${lang} dictionary must not shadow keys: ${duplicates.join(', ')}`)
  }
  assert.ok(source.includes("t('routeFromTo')"), 'decision table header uses the dedicated routeFromTo key')
  assert.ok(source.includes('nowrap: [0, 1]'), 'decision time/action columns must not wrap vertically')
  assert.ok(source.includes('const nowrap = new Set('), 'Table must support per-column nowrap')
  assert.ok(source.includes('chain.stale && chain.staleNote'), 'stale link results get a warning before old data')
  assert.ok(source.includes('chain.stale ? null : h(Callout'), 'stale link results suppress the old diagnosis callout')
})
