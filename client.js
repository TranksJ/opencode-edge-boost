// opencode-edge-boost / Harness Web 设置页（中英文）。
// 默认展示面向普通用户的大字号简版：状态、三项指标、「一键加速」和按钮下方的切换日志。
// 数据来自 Host 的 /api/opencode-edge-boost 接口；口径与 edge_ip 工具一致。
window.__ModuleLoader__.load({
  id: 'opencode-edge-boost',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef, useSyncExternalStore } = React

    const BASE = '/api/opencode-edge-boost'
    const NS = 'opencode-edge-boost'

    const DICT = {
      en: {
        nav: 'Network boost',
        title: 'Network boost',
        intro: 'Faster, steadier chats.',
        apply: 'Boost now',
        testing: 'Checking…',
        loadFailed: 'Failed to read state',
        actionFailed: 'Action failed',
        loading: 'Loading…',
        logTitle: 'Switch log',
        logTarget: 'Current address',
        logEmpty: 'No switches recorded yet.',
        routePillTitle: 'Current request path',
        routeIp: 'IP',
        routeDomain: 'Domain',
        routeFixed: 'Fixed IP',
        routeNotApplicable: 'Boost not used',
        routeNotApplicableHint: 'The current model route does not go through opencode.ai, so network boost is not used.',
        routeUnconfirmed: 'Route unconfirmed',
        routeUnavailable: 'Route info unavailable',
        routeUnavailableHint: 'Could not read the network boost state. Retrying automatically.',
        routeUnverified: 'Not verified yet',
        statusGoodTitle: 'Boost is on, all good',
        statusGoodText: 'Route optimized. Just chat as usual.',
        statusGoodTextRetry: 'One recent check failed, but it does not affect you.',
        statusIdleTitle: 'Not boosted yet',
        statusIdleText: 'Click below; it takes a few seconds.',
        statusWorkingTitle: 'Finding the fastest route…',
        statusWorkingText: 'Please wait and keep this page open.',
        statusPendingTitle: 'Confirming boost…',
        statusPendingText: 'Usually a few seconds. If stuck, click below to retry.',
        statusPartialTitle: 'Boost is on, finishing switch',
        statusPartialText: 'Old connections still use the old route; new ones use the new route.',
        statusWarnTitle: 'Boost may not be working',
        statusWarnText: 'Click below to retry.',
        statusBadTitle: 'Boost is not working',
        statusBadText: 'Click below to retry.',
        statusErrorTitle: "Can't read status right now",
        statusErrorText: 'Please try again in a moment.',
        statusRouteTitle: 'No boost needed for this chat',
        statusRouteText: 'Another route is in use — just chat as usual.',
        statusNoRouteTitle: 'No chat route to boost yet',
        statusNoRouteText: 'Set up a chat route in Settings → Models first.',
        statSpeed: 'Connection speed',
        statRetry: 'Boost on retry',
        statLast: 'Last check',
        speedFast: 'Fast',
        speedGood: 'Good',
        speedSlow: 'Slow',
        speedUnknown: 'Not checked yet',
        speedNeedsCheck: 'Recheck needed',
        speedNotUsed: 'Not used',
        speedAboutPrefix: 'about ',
        speedAboutSuffix: ' s',
        retryOnState: 'On',
        retryOffState: 'Not applicable',
        retry: 'Try again',
        doneTest: 'Boost complete — fastest route chosen.',
        doneGeneric: 'Done.',
        actionFailedFriendly: 'That did not work. Please try again.',
        today: 'Today',
        notYet: 'Not yet',
      },
      zh: {
        nav: '网络加速',
        title: '网络加速',
        intro: '让聊天更快、更稳。',
        apply: '一键加速',
        testing: '检测中…',
        loadFailed: '读取状态失败',
        actionFailed: '操作失败',
        loading: '正在读取状态…',
        logTitle: '切换日志',
        logTarget: '当前地址',
        logEmpty: '还没有切换记录。',
        routePillTitle: '当前请求线路',
        routeIp: 'IP',
        routeDomain: '域名',
        routeFixed: '固定 IP',
        routeNotApplicable: '未使用加速',
        routeNotApplicableHint: '当前模型路由不经过 opencode.ai，因此没有使用网络加速。',
        routeUnconfirmed: '线路未确认',
        routeUnavailable: '线路信息不可用',
        routeUnavailableHint: '未能读取网络加速状态，稍后会自动重试。',
        routeUnverified: '尚未验证',
        statusGoodTitle: '加速已开启，一切正常',
        statusGoodText: '网络已优化，照常聊天即可。',
        statusGoodTextRetry: '刚才有一次检查没成功，不影响使用。',
        statusIdleTitle: '还没有开始加速',
        statusIdleText: '点下方按钮，几秒完成。',
        statusWorkingTitle: '正在检测最快线路…',
        statusWorkingText: '请稍候，不要关闭页面。',
        statusPendingTitle: '正在确认加速效果',
        statusPendingText: '稍等几秒；若卡住，请点下方按钮重试。',
        statusPartialTitle: '加速已开启，正在切换',
        statusPartialText: '旧连接仍走旧线路，新连接已用新线路。',
        statusWarnTitle: '加速可能没生效',
        statusWarnText: '请点下方按钮重试。',
        statusBadTitle: '加速没有生效',
        statusBadText: '请点下方按钮重试。',
        statusErrorTitle: '暂时读不到状态',
        statusErrorText: '请稍后重试。',
        statusRouteTitle: '当前聊天不用加速',
        statusRouteText: '走的是另一条线路，照常使用即可。',
        statusNoRouteTitle: '还没找到可加速的聊天线路',
        statusNoRouteText: '请先在「设置 → 模型」里配置聊天线路。',
        statSpeed: '连接速度',
        statRetry: '重试时优选',
        statLast: '上次检测',
        speedFast: '很快',
        speedGood: '正常',
        speedSlow: '偏慢',
        speedUnknown: '还没测过',
        speedNeedsCheck: '需要重测',
        speedNotUsed: '用不到',
        speedAboutPrefix: '约 ',
        speedAboutSuffix: ' 秒',
        retryOnState: '已开启',
        retryOffState: '不适用',
        retry: '重试',
        doneTest: '加速完成，已选好最快线路。',
        doneGeneric: '操作完成。',
        actionFailedFriendly: '这次没成功，请稍后再试。',
        today: '今天',
        notYet: '还没测过',
      },
    }

    const S = {
      page: { display: 'flex', flexDirection: 'column', gap: 18, padding: '6px 2px 28px', width: '100%', maxWidth: 820, minWidth: 0, boxSizing: 'border-box' },
      hero: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 },
      heroTitle: { fontSize: 28, fontWeight: 700, color: 'var(--dsw-alias-label-primary)', margin: 0, lineHeight: 1.35 },
      heroSub: { fontSize: 16, color: 'var(--dsw-alias-label-secondary)', margin: 0, lineHeight: 1.75 },
      main: { display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 },
      loadingCard: {
        minWidth: 0, boxSizing: 'border-box', border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)', borderRadius: 16, padding: 20,
      },
      loadingText: { fontSize: 16, color: 'var(--dsw-alias-label-primary)', margin: 0, lineHeight: 1.7 },
      statusCard: {
        flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16,
        padding: '20px 20px', borderRadius: 16,
      },
      statusIcon: {
        width: 56, height: 56, borderRadius: 28, border: '2px solid currentColor', flex: 'none',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 30, fontWeight: 700, lineHeight: 1, background: 'var(--dsw-alias-bg-layer-1)',
      },
      statusBody: { minWidth: 200, flex: 1 },
      statusTitle: { fontSize: 24, fontWeight: 700, color: 'var(--dsw-alias-label-primary)', margin: 0, lineHeight: 1.4 },
      statusText: { fontSize: 16, color: 'var(--dsw-alias-label-primary)', margin: '6px 0 0', lineHeight: 1.75 },
      bigCard: {
        minWidth: 0, boxSizing: 'border-box', border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)', borderRadius: 16, padding: 20,
        display: 'flex', flexDirection: 'column', gap: 16,
      },
      simpleStats: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 12, minWidth: 0 },
      simpleStat: {
        minWidth: 0, padding: '14px 16px', borderRadius: 12,
        border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)',
      },
      simpleStatLabel: { fontSize: 15, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 },
      simpleStatValue: { fontSize: 24, fontWeight: 700, lineHeight: 1.4, marginTop: 4, overflowWrap: 'anywhere' },
      simpleStatHint: { fontSize: 15, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5, marginTop: 2 },
      cta: {
        width: '100%', minHeight: 58, padding: '12px 18px', borderRadius: 12, border: 'none',
        cursor: 'pointer', fontFamily: 'inherit', fontSize: 20, fontWeight: 700, lineHeight: 1.35,
        background: 'var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary))',
        color: 'var(--dsw-alias-label-primary-foreground, #fff)',
      },
      ctaDisabled: { cursor: 'default', opacity: 0.6 },
      logBox: {
        display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0,
        borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: 16,
      },
      logHead: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', minWidth: 0 },
      logTitle: { fontSize: 16, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', margin: 0, lineHeight: 1.5 },
      logTarget: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 14, fontWeight: 600,
        color: 'var(--dsw-alias-label-primary)', lineHeight: 1.5, overflowWrap: 'anywhere',
      },
      logList: { display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 },
      logRow: {
        display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0,
        padding: '10px 12px', borderRadius: 10,
        background: 'var(--dsw-alias-bg-base)', border: '1px solid var(--dsw-alias-border-l1)',
      },
      logMain: { display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 10, minWidth: 0 },
      logTime: { fontSize: 14, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6, whiteSpace: 'nowrap' },
      logAction: { fontSize: 14, fontWeight: 700, color: 'var(--dsw-alias-label-primary)', lineHeight: 1.6, whiteSpace: 'nowrap' },
      logRoute: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 14,
        color: 'var(--dsw-alias-label-primary)', lineHeight: 1.6, overflowWrap: 'anywhere',
      },
      logReason: { fontSize: 14, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6, overflowWrap: 'anywhere' },
      logEmpty: { fontSize: 14, color: 'var(--dsw-alias-label-secondary)', margin: 0, lineHeight: 1.6 },
      banner: {
        display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 14px', borderRadius: 12,
        border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)', fontSize: 16, lineHeight: 1.65, minWidth: 0,
      },
      bannerGood: {
        borderColor: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, transparent)',
        background: 'var(--dsw-alias-state-success-tertiary, var(--dsw-alias-bg-base))',
      },
      bannerWarn: {
        borderColor: 'color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent)',
        background: 'var(--dsw-alias-state-warn-tertiary, var(--dsw-alias-bg-base))',
      },
      bannerBad: {
        borderColor: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, var(--dsw-alias-bg-layer-1))',
      },
      bannerIcon: { fontSize: 22, fontWeight: 700, lineHeight: 1.45, flex: 'none' },
      bannerBody: { minWidth: 0, flex: 1 },
      bannerTitle: { fontSize: 17, fontWeight: 700, lineHeight: 1.5, margin: 0 },
      bannerText: { fontSize: 16, lineHeight: 1.65, overflowWrap: 'anywhere' },
      bannerDetail: { fontSize: 13, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)', marginTop: 6, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
      retryBtn: {
        minHeight: 44, padding: '0 16px', borderRadius: 10, cursor: 'pointer', flex: 'none',
        fontFamily: 'inherit', fontSize: 16, fontWeight: 600,
        border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
      },
      toastDock: {
        position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)',
        width: 'min(560px, calc(100vw - 32px))', zIndex: 1000, pointerEvents: 'none',
        boxSizing: 'border-box',
      },
      toastBanner: { boxShadow: '0 10px 30px rgba(0, 0, 0, 0.18)' },
      // Matches the built-in composer stat pills (turns/steps and token usage)
      // so the route indicator sits in the same footer row without shifting it.
      routePill: {
        display: 'inline-flex', alignItems: 'center', gap: 6, padding: '1px 8px',
        minWidth: 0, maxWidth: '100%', boxSizing: 'border-box',
        fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
        lineHeight: 'calc(20px + var(--dsh-content-font-delta-secondary, 0px))',
        color: 'var(--dsw-alias-label-tertiary)', whiteSpace: 'nowrap',
        fontVariantNumeric: 'tabular-nums', borderRadius: 'var(--dsw-radius-sm)',
      },
      routeIcon: { display: 'inline-flex', flex: 'none', width: 14, height: 14 },
      routeLabel: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
    }

    // State tokens are bright; mix them toward the label color so large status
    // text keeps a readable contrast on both light and dark themes.
    const TONE = {
      good: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 62%, var(--dsw-alias-label-primary))',
      warn: 'color-mix(in srgb, var(--dsw-alias-state-warn-primary) 68%, var(--dsw-alias-label-primary))',
      bad: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 82%, var(--dsw-alias-label-primary))',
      muted: 'var(--dsw-alias-label-secondary)',
    }
    const toneColor = (tone) => TONE[tone] || TONE.muted
    const STATUS_CARD_TONE = {
      good: {
        background: 'var(--dsw-alias-state-success-tertiary, var(--dsw-alias-bg-base))',
        borderColor: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, transparent)',
      },
      warn: {
        background: 'var(--dsw-alias-state-warn-tertiary, var(--dsw-alias-bg-base))',
        borderColor: 'color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent)',
      },
      bad: {
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, var(--dsw-alias-bg-layer-1))',
        borderColor: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent)',
      },
      muted: {
        background: 'var(--dsw-alias-bg-base)',
        borderColor: 'var(--dsw-alias-border-l1)',
      },
    }

    function SimpleStat(props) {
      const color = props.tone === 'muted' || !props.tone
        ? 'var(--dsw-alias-label-primary)'
        : toneColor(props.tone)
      return h('div', { style: S.simpleStat },
        h('div', { style: S.simpleStatLabel }, props.label),
        h('div', { style: { ...S.simpleStatValue, color } }, props.value),
        props.hint ? h('div', { style: S.simpleStatHint }, props.hint) : null,
      )
    }

    function Banner(props) {
      const tone = props.tone || 'muted'
      const toneStyle = tone === 'good' ? S.bannerGood : tone === 'warn' ? S.bannerWarn : tone === 'bad' ? S.bannerBad : null
      const icon = props.icon ?? (tone === 'good' ? '✓' : tone === 'warn' || tone === 'bad' ? '!' : '')
      return h('div', {
        style: { ...S.banner, ...(toneStyle || {}), ...(props.style || {}) },
        role: props.role || (props.live ? 'status' : undefined),
        'aria-live': props.live ? 'polite' : undefined,
      },
        icon ? h('span', { style: { ...S.bannerIcon, color: toneColor(tone) }, 'aria-hidden': true }, icon) : null,
        h('div', { style: S.bannerBody },
          props.title ? h('div', { style: S.bannerTitle }, props.title) : null,
          h('div', { style: S.bannerText }, props.children),
          props.detail ? h('div', { style: S.bannerDetail }, props.detail) : null,
        ),
        props.action || null,
      )
    }

    function parseMs(value) {
      if (typeof value === 'number' && Number.isFinite(value)) return value
      const raw = String(value ?? '')
      // Host fmtMs writes values >= 1000 as "2.83 s"; keep smaller values as "212 ms".
      const match = /(-?\d+(?:\.\d+)?)\s*(ms|s)\b/i.exec(raw)
      if (match) return match[2].toLowerCase() === 's' ? Number(match[1]) * 1000 : Number(match[1])
      const fallback = /-?\d+(?:\.\d+)?/.exec(raw)
      return fallback ? Number(fallback[0]) : NaN
    }

    // Translate the technical first-byte P50 into a short, human speed label.
    function speedSummary(edge, t) {
      const ms = parseMs(edge?.firstByte)
      if (!Number.isFinite(ms) || ms < 0) return { value: t('speedUnknown'), hint: '', tone: 'muted' }
      const seconds = Math.max(0.1, ms / 1000).toFixed(1)
      const hint = t('speedAboutPrefix') + seconds + t('speedAboutSuffix')
      if (ms <= 300) return { value: t('speedFast'), hint, tone: 'good' }
      if (ms <= 600) return { value: t('speedGood'), hint, tone: 'good' }
      return { value: t('speedSlow'), hint, tone: 'warn' }
    }

    function checkTimeLabel(value, locale, t) {
      const raw = String(value ?? '').trim()
      if (!raw || raw === '—') return t('notYet')
      const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(raw)
      if (!match) return raw
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]))
      const now = new Date()
      const hm = `${match[4]}:${match[5]}`
      const zh = String(locale || '').toLowerCase().startsWith('zh')
      const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
      if (zh) {
        if (sameDay) return `${t('today')} ${hm}`
        if (date.getFullYear() === now.getFullYear()) return `${Number(match[2])}月${Number(match[3])}日 ${hm}`
        return `${match[1]}年${Number(match[2])}月${Number(match[3])}日 ${hm}`
      }
      if (sameDay) return `${t('today')} ${hm}`
      const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][date.getMonth()]
      return date.getFullYear() === now.getFullYear()
        ? `${month} ${Number(match[3])}, ${hm}`
        : `${month} ${Number(match[3])}, ${match[1]}, ${hm}`
    }

    function decisionTimeLabel(item, locale, t) {
      const at = Number(item?.at)
      if (!Number.isFinite(at) || at <= 0) return String(item?.time || '')
      const date = new Date(at)
      const pad = (value) => String(value).padStart(2, '0')
      return checkTimeLabel(
        `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`,
        locale, t,
      )
    }

    // Show "from → to" when both ends differ. An empty side means no pinned IP
    // yet, so the ordinary domain is the honest thing to display there.
    function decisionRoute(item, host) {
      const from = String(item?.from || '').trim()
      const to = String(item?.to || '').trim()
      const left = from || host
      const right = to || from || host
      return left === right ? left : `${left} → ${right}`
    }

    function friendlyActionText(action, ok, t) {
      if (!ok) return t('actionFailedFriendly')
      switch (action) {
        case 'test': return t('doneTest')
        default: return t('doneGeneric')
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }),
          'opencode-edge-boost: locale',
        )
        const t = ctx.locale.bind(NS)

        function NavIcon(props) {
          const size = typeof props?.size === 'number' ? props.size : 18
          return h('svg', {
            width: size, height: size, viewBox: '0 0 36 36', fill: 'none',
            'aria-hidden': true, style: { display: 'block', opacity: props?.active ? 1 : 0.75 },
          },
            h('circle', { cx: 18, cy: 18, r: 11, stroke: 'currentColor', strokeWidth: 2.2 }),
            h('path', { d: 'M18 7c-3.2 3-3.2 19 0 22M18 7c3.2 3 3.2 19 0 22M7 18h22', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', opacity: 0.55 }),
            h('path', { d: 'M19.6 9 13.2 19.2h4.2L15.8 27l6.5-10.4h-4.1L19.6 9Z', fill: 'currentColor' }),
          )
        }

        function RouteIcon() {
          return h('svg', {
            width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
            'aria-hidden': true, style: { display: 'block' },
          },
            h('circle', { cx: 8, cy: 8, r: 6.25, stroke: 'currentColor', strokeWidth: 1.2 }),
            h('path', {
              d: 'M1.75 8h12.5M8 1.75c-1.65 1.9-2.5 4.08-2.5 6.25S6.35 12.35 8 14.25M8 1.75c1.65 1.9 2.5 4.08 2.5 6.25S9.65 12.35 8 14.25',
              stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round',
            }),
          )
        }

        function isIpLiteral(value) {
          const text = String(value || '').trim()
          if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(text)) return true
          return text.includes(':') && /^[0-9a-f:.]+$/i.test(text)
        }

        // Compact footer pill beside the built-in turns/steps and usage stats.
        // It shows the actually observed remote address, falling back to the
        // hostname while there is no IP evidence (for example with no pin).
        function AddressPill() {
          const snapshot = useSyncExternalStore(
            (callback) => ctx.locale.subscribe(callback),
            () => ctx.locale.getSnapshot(),
          )
          const locale = snapshot?.active || 'en'
          const [addressData, setAddressData] = useState(null)
          const [addressUnavailable, setAddressUnavailable] = useState(false)
          const failures = useRef(0)
          const latestRequest = useRef(0)
          const alive = useRef(true)

          const loadAddress = useCallback(async () => {
            const requestId = ++latestRequest.current
            try {
              const response = await fetch(`${BASE}/state?locale=${encodeURIComponent(locale)}`, {
                credentials: 'same-origin', cache: 'no-store',
              })
              if (response && response.ok === false) throw new Error(`state ${response.status}`)
              const body = await response.json()
              if (!body?.ok) throw new Error('state unavailable')
              // Ignore a late response from a previous locale or an unmounted pill.
              if (!alive.current || requestId !== latestRequest.current) return
              failures.current = 0
              setAddressUnavailable(false)
              setAddressData(body.value)
            } catch {
              if (!alive.current || requestId !== latestRequest.current) return
              failures.current += 1
              // Keep one transient miss out of the UI; two in a row mean the
              // last reading is too old to keep presenting as "current".
              if (failures.current >= 2) setAddressUnavailable(true)
            }
          }, [locale])

          useEffect(() => {
            alive.current = true
            loadAddress()
            const handle = setInterval(() => {
              if (!document.hidden) loadAddress()
            }, 4000)
            return () => {
              alive.current = false
              clearInterval(handle)
            }
          }, [loadAddress])

          if (addressUnavailable) {
            return h('span', {
              style: S.routePill, 'data-composer-route': 'unavailable',
              title: t('routeUnavailableHint'), 'aria-label': t('routeUnavailableHint'),
            }, h('span', { style: S.routeLabel }, t('routeUnavailable')))
          }
          if (!addressData) return null
          const fixed = addressData.fixed || addressData.edge?.fixed
          const host = String(addressData.host || '').trim() || 'opencode.ai'
          const selected = addressData.currentRoute
          const route = addressData.route
          if ((selected && selected.opencode === false) || (route && route.opencode === false)) {
            return h('span', {
              style: S.routePill, 'data-composer-route': 'not-applicable',
              title: t('routeNotApplicableHint'), 'aria-label': t('routeNotApplicableHint'),
            }, h('span', { style: S.routeLabel }, t('routeNotApplicable')))
          }

          const pin = String(fixed?.pin || '').trim()
          const remote = String(fixed?.remoteAddress || '').trim()
          if (pin && !remote) {
            const unconfirmed = `${t('routePillTitle')}: ${host} (${t('routeUnverified')}) · ${t('routeFixed')}: ${pin}`
            return h('span', {
              style: S.routePill, 'data-composer-route': 'unconfirmed',
              title: unconfirmed, 'aria-label': unconfirmed,
            },
              h('span', { style: S.routeIcon }, h(RouteIcon)),
              h('span', { style: S.routeLabel }, t('routeUnconfirmed')),
            )
          }
          const value = remote || host
          const kind = isIpLiteral(value) ? 'ip' : 'domain'
          const label = `${kind === 'ip' ? t('routeIp') : t('routeDomain')} ${value}`
          let detail = `${t('routePillTitle')}: ${value}`
          if (pin && remote && pin !== remote) detail += ` · ${t('routeFixed')}: ${pin}`
          return h('span', {
            style: S.routePill, 'data-composer-route': kind,
            title: detail, 'aria-label': detail,
          },
            h('span', { style: S.routeIcon }, h(RouteIcon)),
            h('span', { style: S.routeLabel }, label),
          )
        }

        function Panel() {
          const snapshot = useSyncExternalStore(
            (callback) => ctx.locale.subscribe(callback),
            () => ctx.locale.getSnapshot(),
          )
          const locale = snapshot?.active || 'en'
          const [data, setData] = useState(null)
          const [error, setError] = useState('')
          const [busy, setBusy] = useState('')
          const [toast, setToast] = useState(null)

          const load = useCallback(async () => {
            try {
              const response = await fetch(`${BASE}/state?locale=${encodeURIComponent(locale)}`, {
                credentials: 'same-origin', cache: 'no-store',
              })
              const body = await response.json()
              if (body?.ok) { setData(body.value); setError('') }
              else setError(body?.message || t('loadFailed'))
            } catch (cause) {
              setError(String(cause?.message || cause))
            }
          }, [locale, t])

          useEffect(() => {
            load()
            const handle = setInterval(() => { if (!document.hidden) load() }, 4000)
            return () => clearInterval(handle)
          }, [load])

          useEffect(() => {
            if (!toast) return
            const handle = setTimeout(() => setToast(null), 12000)
            return () => clearTimeout(handle)
          }, [toast])

          const act = useCallback(async (action, extras = {}) => {
            setBusy(action)
            setToast(null)
            try {
              const response = await fetch(`${BASE}/action`, {
                method: 'POST', credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ...extras, action, locale }),
              })
              const body = await response.json()
              if (body?.ok) {
                setData(body.value.state)
                const ok = body.value.actionOk !== false
                setToast({ ok, text: friendlyActionText(action, ok, t) })
              } else {
                setToast({ ok: false, text: t('actionFailedFriendly') })
              }
            } catch (cause) {
              setToast({ ok: false, text: t('actionFailedFriendly') })
            } finally {
              setBusy('')
              load()
            }
          }, [locale, t, load])

          const running = data?.busy || {}
          const localBusy = !!busy
          const routeOk = !!data?.route?.opencode
          const retryOn = routeOk
          const edge = data?.edge
          const fixed = edge?.fixed
          const diag = edge?.diag
          const host = String(data?.host || '').trim() || 'opencode.ai'
          const target = String(fixed?.pin || '').trim() || host
          const decisions = Array.isArray(diag?.decisions) ? diag.decisions : []

          const hasPin = !!fixed?.pin
          const fixedTone = fixed?.tone || 'muted'
          const working = busy === 'test' || !!running.rank
          const routeUnavailable = !!data && data.route !== null && data.route !== undefined && !data.route.opencode
          const routeHasProvider = !!data?.route?.provider
          const lastErrorHint = !!data && !working && hasPin && fixedTone === 'good' && fixed?.effective === true && edge?.tone === 'warn'
          let status = null
          if (data) {
            if (working) {
              status = { tone: 'warn', icon: '…', title: t('statusWorkingTitle'), text: t('statusWorkingText') }
            } else if (routeUnavailable) {
              status = routeHasProvider
                ? { tone: 'warn', icon: '!', title: t('statusRouteTitle'), text: t('statusRouteText') }
                : { tone: 'warn', icon: '!', title: t('statusNoRouteTitle'), text: t('statusNoRouteText') }
            } else if (!fixed || !hasPin) {
              status = { tone: 'muted', icon: '→', title: t('statusIdleTitle'), text: t('statusIdleText') }
            } else if (fixedTone === 'good') {
              status = { tone: 'good', icon: '✓', title: t('statusGoodTitle'), text: lastErrorHint ? t('statusGoodTextRetry') : t('statusGoodText') }
            } else if (fixedTone === 'warn') {
              status = fixed.effective === true
                ? { tone: 'warn', icon: '!', title: t('statusPartialTitle'), text: t('statusPartialText') }
                : { tone: 'warn', icon: '!', title: t('statusWarnTitle'), text: t('statusWarnText') }
            } else if (fixedTone === 'bad') {
              status = { tone: 'bad', icon: '!', title: t('statusBadTitle'), text: t('statusBadText') }
            } else {
              status = { tone: 'warn', icon: '…', title: t('statusPendingTitle'), text: t('statusPendingText') }
            }
          }
          const speedView = speedSummary(edge, t)
          const speedNotUsed = routeUnavailable
          const speedNeedsCheck = !!fixed && hasPin && (fixedTone === 'bad' || (fixedTone === 'warn' && fixed?.effective !== true))
          const speedStat = speedNotUsed
            ? { value: t('speedNotUsed'), hint: '', tone: 'muted' }
            : speedNeedsCheck
              ? { value: t('speedNeedsCheck'), hint: '', tone: 'muted' }
              : speedView
          // After "clear pin", the host keeps the old lastRun timestamp; with no
          // pin there was no successful optimization to show, so say "not yet".
          const lastCheck = hasPin ? checkTimeLabel(edge?.lastRun, locale, t) : t('notYet')
          const statusDisabled = localBusy || !!running.rank || !!running.chain || !!running.speed

          return h('div', { style: S.page },
            h('div', { style: S.hero },
              h('h2', { style: S.heroTitle }, t('title')),
              h('p', { style: S.heroSub }, t('intro')),
            ),
            error
              ? h(Banner, {
                  tone: 'bad',
                  role: 'alert',
                  title: t('statusErrorTitle'),
                  action: h('button', { type: 'button', style: S.retryBtn, onClick: () => { load() } }, t('retry')),
                }, t('statusErrorText'))
              : null,
            !data && !error
              ? h('div', { style: S.loadingCard, role: 'status', 'aria-live': 'polite' }, h('p', { style: S.loadingText }, t('loading')))
              : null,
            data && status && !error
              ? h('div', { style: S.main },
                  h('div', {
                    style: { ...S.bigCard, ...S.statusCard, ...(STATUS_CARD_TONE[status.tone] || {}) },
                    role: 'status',
                    'aria-live': 'polite',
                  },
                    h('div', { style: { ...S.statusIcon, color: toneColor(status.tone), borderColor: toneColor(status.tone) }, 'aria-hidden': true }, status.icon),
                    h('div', { style: S.statusBody },
                      h('h3', { style: S.statusTitle }, status.title),
                      h('p', { style: S.statusText }, status.text),
                    ),
                  ),
                  h('div', { style: S.bigCard },
                    h('div', { style: S.simpleStats },
                      h(SimpleStat, { label: t('statSpeed'), value: speedStat.value, hint: speedStat.hint, tone: speedStat.tone }),
                      h(SimpleStat, { label: t('statRetry'), value: retryOn ? t('retryOnState') : t('retryOffState'), tone: retryOn ? 'good' : 'muted' }),
                      h(SimpleStat, { label: t('statLast'), value: lastCheck }),
                    ),
                    h('button', {
                      type: 'button',
                      style: { ...S.cta, ...(statusDisabled ? S.ctaDisabled : null) },
                      disabled: statusDisabled,
                      'aria-busy': working ? true : undefined,
                      onClick: () => act('test'),
                    }, working ? t('testing') : t('apply')),
                    h('div', { style: S.logBox },
                      h('div', { style: S.logHead },
                        h('h3', { style: S.logTitle }, t('logTitle')),
                        h('span', { style: S.logTarget, 'aria-label': t('logTarget'), title: t('logTarget') }, target),
                      ),
                      decisions.length
                        ? h('div', { style: S.logList }, decisions.map((item, index) =>
                            h('div', { key: item?.at ?? index, style: S.logRow },
                              h('div', { style: S.logMain },
                                h('span', { style: S.logTime }, decisionTimeLabel(item, locale, t)),
                                h('span', { style: S.logAction }, String(item?.action || '')),
                                h('span', { style: S.logRoute }, decisionRoute(item, host)),
                              ),
                              item?.reason ? h('span', { style: S.logReason }, String(item.reason)) : null,
                            )))
                        : h('div', { style: S.logEmpty }, t('logEmpty')),
                    ),
                  ),
                )
              : null,
            toast
              ? h('div', { style: S.toastDock },
                  h(Banner, {
                    tone: toast.ok ? 'good' : 'bad',
                    live: true,
                    style: S.toastBanner,
                  }, toast.text),
                )
              : null,
          )
        }

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'opencode-edge-boost-address',
          order: -1,
          label: () => t('routePillTitle'),
        }, AddressPill))
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'opencode-edge-boost',
          order: 48,
          label: () => t('nav'),
        }, Panel))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'opencode-edge-boost',
          order: 48,
        }, NavIcon))
      },
    }
  },
})
