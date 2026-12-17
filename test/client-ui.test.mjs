// Renders the settings panel with a fake React so the default senior-friendly
// view and the collapsed technical details can be asserted without a browser.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')

function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:00`
}

function baseData(overrides = {}) {
  const fixed = {
    pin: '198.41.208.152',
    remoteAddress: '198.41.208.152',
    traceColo: 'LAX',
    hook: { hits: 5, pinnedLookups: 5, lookups: 5 },
    effective: true,
    label: '生效 100%（14/14）',
    tone: 'good',
    warning: '',
    note: '',
    ...(overrides.fixed || {}),
  }
  const edge = {
    ip: '198.41.208.152',
    colo: 'LAX',
    firstByte: '212 ms',
    auto: true,
    autoLabel: '已开启',
    autoTone: 'good',
    lastRun: stamp(),
    tone: 'good',
    note: '已把 opencode.ai 指向 198.41.208.152（LAX）。',
    rows: [['198.41.208.152', '212 ms', 'LAX']],
    rankColumns: ['IP', '来源', 'colo', 'P50', 'P90', '置信度', '评分', '阶段'],
    rankRows: [['198.41.208.152', '当前固定', 'LAX', '212 ms', '220 ms', '1.00', '269', 'static']],
    fixed,
    routeNotice: '',
    diag: {
      duration: '2.55 s',
      stages: [{ key: 'tcp', label: 'TCP', ms: 300, value: '300 ms', detail: '32/32' }],
      decisions: [],
      health: { fails: 0, lastCheck: '17:30:00', lastTtfb: '212 ms', events: [] },
      configFields: [{ key: 'autoSwitchMarginPct', label: '自动切换阈值 %', value: 25, min: 5, max: 60, step: 1 }],
      config: { autoSwitchMarginPct: 25 },
    },
    ...(overrides.edge || {}),
  }
  // Keep the direct `fixed` field and edge.fixed in sync after overrides.
  if (overrides.edge && overrides.edge.fixed && !overrides.fixed) edge.fixed = overrides.edge.fixed
  const busy = { rank: false, chain: false, speed: false, ...(overrides.busy || {}) }
  return {
    edge,
    fixed: edge.fixed,
    routeNotice: edge.routeNotice,
    busy,
    route: overrides.route === undefined
      ? { provider: 'opencode-go', model: 'deepseek-v4.1-flash', opencode: true, source: 'default' }
      : overrides.route,
    routeLabel: 'opencode-go / deepseek-v4.1-flash',
    speed: {
      hasData: false, ttft: '—', tps: '—', spread: '—', route: '—', tone: 'muted',
      caption: '还没测过', verdict: '', rows: [],
    },
    chain: {
      hasData: false, headline: '—', headlineTone: 'muted', headCaption: '还没测过',
      stages: [], verdict: '', lanes: [], model: null, mode: 'quick', stale: false, staleNote: '', tone: 'muted',
    },
    host: 'opencode.ai',
    at: stamp(),
  }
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
  assert.ok(definition, 'client.js must call window.__ModuleLoader__.load')

  function h(type, props, ...children) {
    const next = { ...(props || {}) }
    if (children.length === 1) next.children = children[0]
    else if (children.length > 1) next.children = children
    return { type, props: next }
  }

  let cursor = 0
  let hookValues = []
  let active = 'zh'
  let dicts = null
  let panel = null
  const fakeReact = {
    createElement: h,
    useState(initial) {
      const index = cursor++
      if (index >= hookValues.length) hookValues.push(initial)
      const set = (next) => {
        hookValues[index] = typeof next === 'function' ? next(hookValues[index]) : next
      }
      return [hookValues[index], set]
    },
    useEffect() {},
    useCallback(fn) { return fn },
    useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot() },
  }
  const require = (id) => {
    if (id === 'react') return fakeReact
    throw new Error('unexpected require ' + id)
  }
  const ctx = {
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') dispose(); return dispose },
    locale: {
      register(namespace, dictionaries) { dicts = dictionaries },
      bind() { return (key) => dicts?.[active]?.[key] ?? key },
      subscribe() { return () => {} },
      getSnapshot() { return { active } },
    },
    slots: {
      inject(_name, fn) { fn() },
      register(config, component) {
        if (config.name === 'settings.section') panel = component
        return () => {}
      },
    },
  }
  const plugin = definition.factory(require)
  plugin.apply(ctx)
  assert.ok(panel, 'settings.section panel must be registered')
  assert.ok(dicts?.en && dicts?.zh)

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

  function render({ locale = 'zh', data = baseData(), error = '', busy = '', toast = null, showAdvanced = false, configDraft = null } = {}) {
    active = locale
    cursor = 0
    hookValues = [data, error, busy, toast, configDraft, showAdvanced]
    return inspect(panel())
  }

  // Stateful mount used to exercise real onClick handlers: setters update
  // hookValues and click() re-renders from the same state.
  function mount({ locale = 'zh', data = baseData(), error = '', busy = '', toast = null, showAdvanced = false } = {}) {
    active = locale
    hookValues = [data, error, busy, toast, null, showAdvanced]
    cursor = 0
    let rendered = inspect(panel())
    return {
      get rendered() { return rendered },
      async click(label) {
        const button = rendered.elements.find((element) => element.type === 'button' && element.text.includes(label))
        if (!button) throw new Error(`button not found: ${label}`)
        const result = button.props.onClick?.()
        if (result && typeof result.then === 'function') await result
        await new Promise((resolve) => setImmediate(resolve))
        cursor = 0
        rendered = inspect(panel())
        return rendered
      },
    }
  }

  return { render, mount, dicts }
}

const client = loadClient()

const findButton = (rendered, label) => rendered.elements.find(
  (element) => element.type === 'button' && element.text.includes(label),
)
const mainText = (rendered) => rendered.text.join('\n')

test('default view is a large-type simple dashboard with no technical details', () => {
  const rendered = client.render()
  const text = mainText(rendered)
  assert.match(text, /网络加速/)
  assert.match(text, /加速已开启，一切正常/)
  assert.match(text, /网络已优化，照常聊天即可/)
  assert.match(text, /一键加速/)
  assert.match(text, /连接速度/)
  assert.match(text, /很快/)
  assert.match(text, /约 0\.2 秒/)
  assert.match(text, /重试时优选/)
  assert.match(text, /请求开始重试时，重新优选线路，有更合适的就切换/)
  assert.match(text, /重试时优选\n已开启/)
  assert.equal(text.includes('当前：'), false, 'simple view must not repeat internal state')
  assert.equal(text.includes('自动优化'), false, 'removed auto optimization must not be rendered')
  assert.equal(findButton(rendered, '关闭自动优化'), undefined)
  assert.equal(findButton(rendered, '开启自动优化'), undefined)
  assert.match(text, /上次检测/)
  assert.match(text, /今天 \d{2}:\d{2}|\d{1,2}月\d{1,2}日 \d{2}:\d{2}/)

  // Technical content is collapsed and absent from the default view.
  for (const forbidden of [
    '198.41.208.152', 'P50', 'P90', 'remoteAddress', 'Hook 命中', '诊断与策略',
    '链路排名', '模型速度', '策略阈值', '验证固定', '清除固定', '固定地址', '首字节', '固定生效',
    'opencode.ai', '模型', '自动检测', 'IP',
  ]) {
    assert.equal(text.includes(forbidden), false, `default view must not show technical text: ${forbidden}`)
  }
  assert.equal(findButton(rendered, '验证固定'), undefined)
  assert.equal(findButton(rendered, '清除固定并停自动'), undefined)

  // The primary action is a large touch target.
  const boost = findButton(rendered, '一键加速')
  assert.ok(boost, 'primary Boost button must be present')
  assert.ok(boost.props.style.minHeight >= 48, 'primary button must be at least 48px tall')
  assert.ok(boost.props.style.fontSize >= 18, 'primary button text must be at least 18px')
  assert.equal(Boolean(boost.props.disabled), false)

  const statusTitle = rendered.elements.find((element) => element.type === 'h3' && element.text.includes('加速已开启'))
  assert.ok(statusTitle, 'status headline must be rendered')
  assert.ok(statusTitle.props.style.fontSize >= 22, 'status headline must be at least 22px')
  const statusCard = rendered.elements.find((element) => element.props.role === 'status' && element.props.style?.borderRadius === 16)
  assert.ok(statusCard, 'status card must expose role=status')
  assert.equal(statusCard.props['aria-live'], 'polite')
})

test('simplified copy stays short and avoids repeating the auto state', () => {
  const { zh, en } = client.dicts
  const zhKeys = [
    'intro', 'apply', 'testing', 'statusGoodTitle', 'statusGoodText', 'statusGoodTextRetry',
    'statusIdleTitle', 'statusIdleText', 'statusWorkingTitle',
    'statusWorkingText', 'statusPendingTitle', 'statusPendingText', 'statusPartialTitle',
    'statusPartialText', 'statusWarnTitle', 'statusWarnText', 'statusBadTitle',
    'statusBadText', 'statusErrorTitle', 'statusErrorText', 'statusRouteTitle',
    'statusRouteText', 'statusNoRouteTitle', 'statusNoRouteText',
    'statRetry', 'retryTitle', 'retryDesc', 'retryOnState', 'retryOffState',
    'mainHint', 'retry', 'doneTest', 'actionFailedFriendly', 'advancedToggle',
    'advancedHide',
  ]
  for (const key of zhKeys) {
    assert.equal(typeof zh[key], 'string', 'missing Chinese copy: ' + key)
    assert.ok([...zh[key]].length <= 24, 'Chinese copy should stay short: ' + key + ' = ' + zh[key])
  }
  assert.ok([...zh.intro].length <= 10, 'intro should be a short tagline')
  assert.equal(zh.autoCurrent, undefined, 'auto state must not be duplicated in the card')
  assert.equal(zh.advancedHint, undefined, 'details toggle must not carry an extra paragraph')
  assert.ok(en.intro.length <= 30, 'English intro should stay short')
  assert.ok(en.retryDesc.length <= 100, 'English retry description should stay short')
  assert.equal(en.autoCurrent, undefined)
  assert.equal(en.advancedHint, undefined)
  for (const key of ['auto', 'autoOn', 'autoOff', 'statAuto', 'autoTitle', 'autoDesc', 'autoBusy', 'statusIdleAutoTitle', 'doneAutoOn', 'doneAutoOff']) {
    assert.equal(zh[key], undefined, 'removed auto key must stay gone: ' + key)
    assert.equal(en[key], undefined, 'removed auto key must stay gone: ' + key)
  }
})

test('technical details stay collapsed by default and open from the advanced toggle', () => {
  const collapsed = client.render()
  const toggle = findButton(collapsed, '技术详情（仅供排查）')
  assert.ok(toggle, 'advanced toggle must be visible')
  assert.equal(toggle.props['aria-expanded'], false)
  assert.equal(toggle.props['aria-controls'], 'oeb-advanced')
  assert.equal(collapsed.elements.some((element) => element.props.id === 'oeb-advanced'), false)
  assert.equal(toggle.text, '技术详情（仅供排查）▸', 'details toggle should be a short self-contained label')

  const expanded = client.render({ showAdvanced: true })
  const text = mainText(expanded)
  for (const expected of ['技术详情', '诊断与策略', '链路排名', '模型速度', '验证固定', '策略阈值', 'P50', 'remoteAddress']) {
    assert.ok(text.includes(expected), `expanded view must include technical text: ${expected}`)
  }
  for (const removed of ['健康检查', '最近健康事件']) {
    assert.equal(text.includes(removed), false, `removed health-check UI must not render: ${removed}`)
  }
  const open = expanded.elements.find((element) => element.props.id === 'oeb-advanced')
  assert.ok(open, 'expanded technical panel must exist')
  const toggleOpen = findButton(expanded, '收起技术详情')
  assert.ok(toggleOpen)
  assert.equal(toggleOpen.props['aria-expanded'], true)
})

test('common states produce plain-language status and guidance', () => {
  const bad = client.render({
    data: baseData({
      fixed: { tone: 'bad', effective: false, label: '可能不生效', warning: '当前固定可能不生效：代理生效（HTTPS_PROXY）。' },
      edge: { tone: 'warn' },
    }),
  })
  assert.match(mainText(bad), /加速没有生效/)
  assert.match(mainText(bad), /请点下方按钮重试/)
  assert.match(mainText(bad), /需要重测/)
  assert.equal(mainText(bad).includes('很快'), false, 'a failed boost must not advertise a fast connection')
  assert.equal(mainText(bad).includes('代理生效'), false, 'raw warning text stays in technical details')

  // Host fmtMs prints values >= 1000 ms as "2.83 s"; the friendly speed must
  // parse that unit instead of treating 2.83 as milliseconds.
  for (const [firstByte, expectedSeconds] of [['1.20 s', '约 1.2 秒'], ['2.83 s', '约 2.8 秒']]) {
    const slow = client.render({ data: baseData({ edge: { firstByte } }) })
    const slowText = mainText(slow)
    assert.match(slowText, /偏慢/, `slow line (${firstByte}) must not read as fast`)
    assert.ok(slowText.includes(expectedSeconds), `slow line (${firstByte}) must show ${expectedSeconds}`)
    assert.equal(slowText.includes('很快'), false, `slow line (${firstByte}) must not say 很快`)
  }

  const partial = client.render({
    data: baseData({ fixed: { tone: 'warn', effective: true, label: '部分生效', warning: '' } }),
  })
  assert.match(mainText(partial), /加速已开启，正在切换/)

  const pending = client.render({
    data: baseData({ fixed: { tone: 'muted', effective: null, label: '尚未验证' }, edge: { tone: 'muted' } }),
  })
  assert.match(mainText(pending), /正在确认加速效果/)

  // A legacy cached state may still carry auto: true, but the UI must ignore
  // the removed auto-optimization feature. The old lastRun timestamp must not
  // appear as a recent check.
  const idleAuto = client.render({
    data: baseData({
      fixed: { pin: '', tone: 'muted', effective: null, label: '未固定', warning: '' },
      edge: { ip: '未固定', firstByte: '—', auto: true, tone: 'muted', lastRun: '2026-12-16 17:30:24' },
    }),
  })
  const idleAutoText = mainText(idleAuto)
  assert.match(idleAutoText, /还没有开始加速/)
  assert.match(idleAutoText, /点下方按钮，几秒完成/)
  assert.match(idleAutoText, /还没测过/)
  assert.equal(idleAutoText.includes('17:30'), false, 'an old lastRun must not appear before any pin')
  assert.equal(idleAutoText.includes('自动优化'), false, 'a legacy auto flag must not revive removed auto controls')
  assert.equal(findButton(idleAuto, '关闭自动优化'), undefined)
  assert.equal(findButton(idleAuto, '开启自动优化'), undefined)

  // Post-clear state: auto is off and no pin exists.
  const idle = client.render({
    data: baseData({
      fixed: { pin: '', tone: 'muted', effective: null, label: '未固定', warning: '' },
      edge: { ip: '未固定', firstByte: '—', auto: false, tone: 'muted', lastRun: '2026-12-16 17:30:24' },
    }),
  })
  const idleText = mainText(idle)
  assert.match(idleText, /还没有开始加速/)
  assert.match(idleText, /还没测过/)
  assert.equal(idleText.includes('17:30'), false, 'a stale lastRun must not survive clearing the pin')
  assert.equal(findButton(idle, '开启自动优化'), undefined, 'auto optimization has been removed')

  // A transient failed check while the pin still works is folded into the
  // reassuring good status instead of appearing as a contradicting warning.
  const blip = client.render({ data: baseData({ edge: { tone: 'warn' } }) })
  const blipText = mainText(blip)
  assert.match(blipText, /加速已开启，一切正常/)
  assert.match(blipText, /刚才有一次检查没成功/)
  assert.match(blipText, /不影响使用/)
  assert.equal(blipText.includes('自动检测'), false)

  const working = client.render({ data: baseData({ busy: { rank: true } }) })
  assert.match(mainText(working), /正在检测最快线路/)
  const workingBoost = findButton(working, '检测中…')
  assert.ok(workingBoost)
  assert.equal(workingBoost.props.disabled, true)

  const busyChain = client.render({ data: baseData(), busy: 'chain' })
  assert.equal(findButton(busyChain, '一键加速').props.disabled, true, 'primary action waits while a link check runs')
})

test('status errors and route mismatches are plain, consistent, and hide raw detail', () => {
  const failed = client.render({ data: null, error: 'socket hang up at 127.0.0.1' })
  const text = mainText(failed)
  assert.match(text, /暂时读不到状态/)
  assert.match(text, /请稍后重试/)
  assert.equal(text.includes('socket hang up'), false, 'raw load error stays in technical details')
  assert.ok(findButton(failed, '重试'), 'error state must offer a retry button')
  assert.equal(findButton(failed, '一键加速'), undefined)

  // A failed poll with stale data must not keep showing the green "all good"
  // card (or an active boost button) above the error.
  const stale = client.render({ data: baseData(), error: 'timeout waiting for state' })
  const staleText = mainText(stale)
  assert.match(staleText, /暂时读不到状态/)
  assert.ok(findButton(stale, '重试'))
  assert.equal(staleText.includes('加速已开启，一切正常'), false)
  assert.equal(staleText.includes('照常聊天即可'), false)
  assert.equal(findButton(stale, '一键加速'), undefined)
  assert.equal(staleText.includes('timeout waiting for state'), false)
  assert.ok(findButton(stale, '技术详情（仅供排查）'), 'technical recovery stays available')
  const staleOpen = client.render({ data: baseData(), error: 'timeout waiting for state', showAdvanced: true })
  assert.ok(mainText(staleOpen).includes('timeout waiting for state'))
  assert.ok(mainText(staleOpen).includes('诊断与策略'))

  // A non-opencode.ai chat route downgrades the status and uses no jargon.
  const route = client.render({
    data: baseData({ route: { provider: 'deepseek', model: 'deepseek-chat', opencode: false, source: 'default' } }),
  })
  const routeText = mainText(route)
  assert.match(routeText, /当前聊天不用加速/)
  assert.match(routeText, /另一条线路/)
  assert.match(routeText, /用不到/)
  assert.equal(routeText.includes('加速已开启，一切正常'), false)
  assert.equal(routeText.includes('很快'), false)
  assert.match(routeText, /重试时优选\n不适用/, 'the retry strategy must not claim to be active on another chat route')
  assert.equal(routeText.includes('请求开始重试时'), false, 'hide the retry explainer when the current route does not use the pin')
  for (const jargon of ['opencode.ai', '模型', '自动检测']) {
    assert.equal(routeText.includes(jargon), false, `route mismatch must avoid jargon: ${jargon}`)
  }

  const noRoute = client.render({
    data: baseData({ route: { provider: '', model: '', opencode: false, source: 'none' } }),
  })
  assert.match(mainText(noRoute), /还没找到可加速的聊天线路/)
  assert.match(mainText(noRoute), /请先在「设置 → 模型」里配置聊天线路/)
  assert.equal(mainText(client.render()).includes('当前聊天用不到网络加速'), false)
})

test('status guidance stays self-service and never points to an installer', () => {
  const { zh, en } = client.dicts
  const guidanceKeys = ['statusWarnText', 'statusBadText', 'statusNoRouteText']
  for (const locale of [zh, en]) {
    for (const key of guidanceKeys) {
      assert.doesNotMatch(locale[key], /安装的人|帮您安装|whoever|installer/i, 'must not refer to an installer: ' + key)
    }
  }
  assert.equal(zh.statusWarnText, '请点下方按钮重试。')
  assert.equal(zh.statusBadText, '请点下方按钮重试。')
  assert.equal(en.statusWarnText, 'Click below to retry.')
  assert.equal(en.statusBadText, 'Click below to retry.')
  assert.match(en.statusNoRouteText, /Settings → Models/)

  const enNoRoute = client.render({
    locale: 'en',
    data: baseData({ route: { provider: '', model: '', opencode: false, source: 'none' } }),
  })
  assert.match(mainText(enNoRoute), /Set up a chat route in Settings → Models first/)
  assert.equal(/whoever|installer/i.test(mainText(enNoRoute)), false)
})

test('English locale renders the same simple view', () => {
  const rendered = client.render({ locale: 'en' })
  const text = mainText(rendered)
  for (const expected of [
    'Network boost', 'Boost is on, all good', 'Boost now',
    'Connection speed', 'Fast', 'Boost on retry',
    'When a request starts retrying, re-select the route and switch if a better one is available',
    'Technical details (support only)',
  ]) {
    assert.ok(text.includes(expected), `English view must include: ${expected}`)
  }
  for (const forbidden of ['P50', '198.41.208.152', 'Diagnostics & policy', 'Hook hits', 'opencode.ai', 'model', 'automatic check', 'Auto optimize', 'Turn auto off']) {
    assert.equal(text.includes(forbidden), false, `English default view must not show: ${forbidden}`)
  }
})

test('action feedback is a fixed bottom toast and raw detail stays in the technical view', () => {
  const toast = { ok: true, text: '加速完成，已选好最快线路。', detail: '已切到 198.41.208.152（212 ms）' }
  const collapsed = client.render({ toast })
  const text = mainText(collapsed)
  assert.match(text, /加速完成，已选好最快线路/)
  assert.equal(text.includes('198.41.208.152'), false, 'raw feedback is hidden while technical details are collapsed')
  const dock = collapsed.elements.find((element) => element.props.style?.position === 'fixed' && element.text.includes('加速完成'))
  assert.ok(dock, 'toast must be fixed to the viewport so bottom-of-page actions are visible')
  assert.equal(dock.props.style.bottom, 24)

  const expanded = client.render({ toast, showAdvanced: true })
  assert.ok(mainText(expanded).includes('已切到 198.41.208.152（212 ms）'))

  const failure = client.render({ toast: { ok: false, text: '这次没成功，请稍后再试。', detail: 'HTTP 500' } })
  assert.match(mainText(failure), /这次没成功/)
  assert.equal(mainText(failure).includes('HTTP 500'), false)
})

test('primary button sends the expected action, updates state, and toggles details', async () => {
  const previousFetch = globalThis.fetch
  const calls = []
  let currentState = baseData()
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url)
    calls.push({ url: href, init })
    if (href.includes('/action')) {
      const body = JSON.parse(init.body)
      currentState = baseData({ edge: { firstByte: '70 ms' } })
      return { json: async () => ({ ok: true, value: { actionOk: true, message: '已切到 198.41.208.152（raw host text）', state: currentState } }) }
    }
    return { json: async () => ({ ok: true, value: currentState }) }
  }
  try {
    const mounted = client.mount({ data: currentState })

    await mounted.click('一键加速')
    assert.equal(calls[0].url, '/api/opencode-edge-boost/action')
    assert.equal(calls[0].init.method, 'POST')
    assert.equal(JSON.parse(calls[0].init.body).action, 'test')
    assert.ok(calls.some((call) => call.url.includes('/state?locale=zh')), 'state must refresh after an action')
    const afterTest = mainText(mounted.rendered)
    assert.match(afterTest, /加速完成，已选好最快线路/)
    assert.match(afterTest, /约 0\.1 秒/)
    assert.equal(afterTest.includes('raw host text'), false)
    assert.ok(mounted.rendered.elements.some((element) => element.props.style?.position === 'fixed' && element.text.includes('加速完成')))

    assert.equal(findButton(mounted.rendered, '开启自动优化'), undefined)
    assert.equal(findButton(mounted.rendered, '关闭自动优化'), undefined)
    assert.equal(mainText(mounted.rendered).includes('自动优化'), false)
    assert.equal(mainText(mounted.rendered).includes('当前：'), false)
    assert.equal(mainText(mounted.rendered).includes('raw host text'), false)

    await mounted.click('技术详情（仅供排查）')
    const expanded = mainText(mounted.rendered)
    assert.match(expanded, /诊断与策略/)
    assert.match(expanded, /raw host text/, 'raw action detail is available once technical details are open')
    assert.ok(mounted.rendered.elements.some((element) => element.props.id === 'oeb-advanced'))

    await mounted.click('收起技术详情')
    assert.equal(mainText(mounted.rendered).includes('诊断与策略'), false)
    assert.equal(mounted.rendered.elements.some((element) => element.props.id === 'oeb-advanced'), false)
  } finally {
    if (previousFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = previousFetch
  }
})

test('retry button refreshes state and clears the error view', async () => {
  const previousFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return { json: async () => ({ ok: true, value: baseData() }) }
  }
  try {
    const mounted = client.mount({ data: baseData(), error: 'timeout waiting for state' })
    assert.match(mainText(mounted.rendered), /暂时读不到状态/)
    await mounted.click('重试')
    const text = mainText(mounted.rendered)
    assert.equal(calls, 1)
    assert.equal(text.includes('暂时读不到状态'), false)
    assert.match(text, /加速已开启，一切正常/)
  } finally {
    if (previousFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = previousFetch
  }
})
