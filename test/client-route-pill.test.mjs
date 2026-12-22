// Renders the composer footer route pill with a fake React. Asserts it is
// registered to the left of the built-in turns/steps pill and that it tells
// IP and domain apart from the same state the settings panel reads.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')

function h(type, props, ...children) {
  const next = { ...(props || {}) }
  if (children.length === 1) next.children = children[0]
  else if (children.length > 1) next.children = children
  return { type, props: next }
}

function inspect(node, out = { elements: [], text: [] }) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (Array.isArray(node)) {
    for (const child of node) inspect(child, out)
    return out
  }
  if (typeof node === 'string' || typeof node === 'number') {
    out.text.push(String(node))
    return out
  }
  if (typeof node !== 'object') return out
  if (typeof node.type === 'function') return inspect(node.type(node.props || {}), out)
  if (typeof node.type === 'string') {
    const element = { type: node.type, props: node.props || {}, text: '' }
    out.elements.push(element)
    const children = node.props?.children
    const list = children === undefined ? [] : (Array.isArray(children) ? children : [children])
    let text = ''
    for (const child of list) {
      const before = out.text.length
      inspect(child, out)
      text += out.text.slice(before).join('')
    }
    element.text = text
  }
  return out
}

function loadClient() {
  let definition = null
  const previousWindow = globalThis.window
  globalThis.window = { __ModuleLoader__: { load(def) { definition = def } } }
  try {
    new Function(source)()
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
  assert.ok(definition)

  let cursor = 0
  let hookValues = []
  let active = 'zh'
  let dicts = null
  let routeRegistration = null
  const fakeReact = {
    createElement: h,
    useState(initial) {
      const index = cursor++
      if (index >= hookValues.length) hookValues.push(initial)
      return [hookValues[index], (next) => {
        hookValues[index] = typeof next === 'function' ? next(hookValues[index]) : next
      }]
    },
    useEffect() {},
    useCallback(fn) { return fn },
    useRef(initial) {
      const index = cursor++
      if (index >= hookValues.length) hookValues.push({ current: initial })
      return hookValues[index]
    },
    useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot() },
  }
  const require = (id) => {
    if (id === 'react') return fakeReact
    throw new Error('unexpected require ' + id)
  }
  const plugin = definition.factory(require)
  plugin.apply({
    effect(fn) { fn() },
    locale: {
      register(namespace, dictionaries) { dicts = dictionaries },
      bind() { return (key) => dicts?.[active]?.[key] ?? key },
      subscribe() { return () => {} },
      getSnapshot() { return { active } },
    },
    slots: {
      inject(_name, fn) { fn() },
      register(config, component) {
        if (config.name === 'conversation.composer.dock') routeRegistration = { config, component }
        return () => {}
      },
    },
  })
  return {
    registration: routeRegistration,
    render(data, { locale = 'zh' } = {}) {
      active = locale
      cursor = 0
      hookValues = [data]
      return inspect(routeRegistration.component())
    },
  }
}

const client = loadClient()
const routePill = (rendered) => rendered.elements.find((element) => element.props['data-composer-route'])
const joined = (rendered) => rendered.text.join('')

function report({ fixed = {}, route = { provider: 'opencode-go', opencode: true }, host = 'opencode.ai', currentRoute } = {}) {
  return { host, route, currentRoute, fixed, edge: { fixed } }
}

test('route pill registers in the composer dock to the left of turns/steps', () => {
  assert.ok(client.registration, 'conversation.composer.dock registration must exist')
  assert.equal(client.registration.config.id, 'opencode-edge-boost-address')
  assert.equal(client.registration.config.order, -1, 'activity (turns/steps) uses order 0, so -1 places us to its left')
})

test('an observed pinned IPv4 is shown as IP in place of the domain', () => {
  const rendered = client.render(report({
    fixed: { pin: '104.24.153.174', remoteAddress: '104.24.153.174' },
  }))
  assert.equal(joined(rendered), 'IP 104.24.153.174')
  const pill = routePill(rendered)
  assert.equal(pill.props['data-composer-route'], 'ip')
  assert.match(pill.props.title, /当前请求线路: 104\.24\.153\.174/)
  assert.ok(pill.props.style.fontSize.includes('--dsh-content-font-size-secondary'))
  assert.equal(rendered.elements.some((element) => element.type === 'svg'), true)
})

test('without an observed IP the pill shows the hostname as a domain', () => {
  const rendered = client.render(report())
  assert.equal(joined(rendered), '域名 opencode.ai')
  assert.equal(routePill(rendered).props['data-composer-route'], 'domain')

  const unverified = client.render(report({
    fixed: { pin: '104.24.153.174', remoteAddress: '' },
  }))
  assert.equal(joined(unverified), '线路未确认', 'a pin without observed remote evidence must not be reported as a confirmed domain')
  assert.equal(routePill(unverified).props['data-composer-route'], 'unconfirmed')
  assert.match(routePill(unverified).props.title, /opencode\.ai \(尚未验证\).*固定 IP: 104\.24\.153\.174/)
})

test('a mismatching remote address is shown truthfully and names the configured pin', () => {
  const rendered = client.render(report({
    fixed: { pin: '104.24.153.174', remoteAddress: '198.41.208.152' },
  }))
  assert.equal(joined(rendered), 'IP 198.41.208.152')
  assert.match(routePill(rendered).props.title, /固定 IP: 104\.24\.153\.174/)
})

test('a non-opencode route says boost is not used instead of inventing an IP or domain', () => {
  const rendered = client.render(report({
    fixed: { pin: '104.24.153.174', remoteAddress: '104.24.153.174' },
    route: { provider: 'deepseek', opencode: false },
  }))
  assert.equal(joined(rendered), '未使用加速')
  assert.equal(routePill(rendered).props['data-composer-route'], 'not-applicable')
  assert.match(routePill(rendered).props.title, /不经过 opencode\.ai/)
})

test('a non-opencode selected provider wins over a fallback opencode speed route', () => {
  const rendered = client.render(report({
    fixed: { pin: '104.24.153.174', remoteAddress: '104.24.153.174' },
    route: { provider: 'opencode-go', opencode: true, source: 'route' },
    currentRoute: { provider: 'deepseek-account', model: 'deepseek-flash', opencode: false },
  }))
  assert.equal(joined(rendered), '未使用加速')
  assert.equal(routePill(rendered).props['data-composer-route'], 'not-applicable')
})

test('the route pill follows the active locale and renders nothing before the first state loads', () => {
  const english = client.render(report({
    fixed: { pin: '104.24.153.174', remoteAddress: '104.24.153.174' },
  }), { locale: 'en' })
  assert.equal(joined(english), 'IP 104.24.153.174')
  assert.match(routePill(english).props.title, /^Current request path: /)

  const noData = client.render(null)
  assert.equal(routePill(noData), undefined)
  assert.equal(joined(noData), '')
})
