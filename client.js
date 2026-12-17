// opencode-edge-boost / Harness Web 设置页（中英文）。
// 默认展示面向普通用户的大字号简版；技术细节收在底部可展开的「技术详情」里。
// 数据来自 Host 的 /api/opencode-edge-boost 接口；口径与 edge_ip 工具一致。
window.__ModuleLoader__.load({
  id: 'opencode-edge-boost',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useSyncExternalStore } = React

    const BASE = '/api/opencode-edge-boost'
    const NS = 'opencode-edge-boost'

    const DICT = {
      en: {
        nav: 'Network boost',
        title: 'Network boost',
        intro: 'Faster, steadier chats.',
        route: 'Speed route',
        pinned: 'Pinned address',
        firstByte: 'Static first byte P50',
        auto: 'Automatic',
        lastPick: 'Last pick',
        apply: 'Boost now',
        testing: 'Checking…',
        autoOn: 'Turn auto on',
        autoOff: 'Turn auto off',
        clear: 'Clear pin & stop auto',
        refresh: 'Refresh',
        rankTitle: 'Candidate ranking',
        rankHint: 'Score = P50 + 0.35×(P90−P50) + confidence penalty + bounded near-colo prior (at most 64 ms). P50/P90 are warm static-endpoint samples; the near-colo list is only a prior, never a hard bucket. Auto switching: a new IP must be at least 25% faster with ≥3 samples, no worse P90 tail, and must survive one confirmation round 2 s later. Manual Boost now uses a 10% margin.',
        ip: 'IP',
        firstByteShort: 'First byte',
        colo: 'colo',
        rankEmpty: 'Not measured yet: click Boost now.',
        chainTitle: 'Link latency',
        chainHint: 'Quick check measures cold link latency (TCP, TLS, first byte) on pinned and system lanes in parallel, with the real remoteAddress reported; it sends no model request. Full check additionally sends one tiny request through the current opencode.ai route and reports model TTFT separately.',
        quick: 'Quick',
        full: 'Full',
        checking: 'Checking…',
        chainFirstByte: 'First byte (incl. connect)',
        chainModel: 'Model first token',
        chainEmpty: 'Not measured yet. Quick check reads the link only; full check sends one tiny model request.',
        progressRank: 'Layered probe: TCP screen → strict trace verification → warm static P50/P90, with a 10 s total budget (usually 4–8 s).',
        noRouteHint: 'No opencode.ai model route was found; configure an opencode-go route in Settings → Models before measuring model speed.',
        noRouteShort: 'Requires an opencode.ai model route',
        failed: 'Failed',
        notRun: 'Not run',
        speedTitle: 'Model speed',
        speedHint: 'Real requests on the current opencode.ai route. Only runs when you click: each round is capped at 160 output tokens, so three rounds use at most about 480. One run can differ 2x, so the default is three rounds and the median; variation over 60% is marked unstable.',
        speed3: 'Run 3 times',
        speed1: 'Run once',
        measuring: 'Measuring…',
        medianTps: 'Median tok/s',
        ttft: 'First token',
        spread: 'Spread',
        speedEmpty: 'Not measured yet: click Run 3 times.',
        round: 'Round',
        tokens: 'Output tokens',
        total: 'Total',
        loadFailed: 'Failed to read state',
        actionFailed: 'Action failed',
        loading: 'Loading…',
        fixed: 'Pin effectiveness',
        verifyPin: 'Verify pin',
        diagnosing: 'Verifying…',
        diagTitle: 'Diagnostics & policy',
        diagHint: 'Hook hits, actual remoteAddress, trace colo, stage timings, scoring details, health checks and switch decisions. “Verify pin” sends one real static /cdn-cgi/trace request and never calls a model.',
        stageTitle: 'Stage timings',
        stage: 'Stage',
        duration: 'Time',
        detail: 'Detail',
        decisions: 'Recent switch decisions',
        healthTitle: 'Health check',
        healthEvents: 'Recent health events',
        thresholds: 'Policy thresholds',
        saveThresholds: 'Save thresholds',
        saving: 'Saving…',
        hook: 'Hook hits',
        remote: 'Actual remote',
        traceColo: 'Trace colo',
        modelRequests: 'Observed model requests',
        noDecisions: 'No decisions recorded yet.',
        noHealth: 'No health checks yet.',
        time: 'Time',
        action: 'Action',
        routeFromTo: 'From → to',
        reason: 'Reason',
        evidence: 'Evidence',
        result: 'Result',
        noPinShort: 'Pin an IP first',
        footerNote: 'Only affects Node dns.lookup for opencode.ai inside this running DSH process; other apps and non-Node transports are untouched. Proxy/DoH/custom transports can bypass the pin — check the effectiveness warning above. Model TTFT and link latency are always reported separately.',
        advancedToggle: 'Technical details (support only)',
        advancedHide: 'Hide technical details',
        advancedTitle: 'Technical details',
        statusGoodTitle: 'Boost is on, all good',
        statusGoodText: 'Route optimized. Just chat as usual.',
        statusGoodTextRetry: 'One recent check failed, but it does not affect you.',
        statusIdleTitle: 'Not boosted yet',
        statusIdleAutoTitle: 'Auto is on, boost not started',
        statusIdleText: 'Click below; it takes a few seconds.',
        statusWorkingTitle: 'Finding the fastest route…',
        statusWorkingText: 'Please wait and keep this page open.',
        statusPendingTitle: 'Confirming boost…',
        statusPendingText: 'Usually a few seconds. If stuck, click below to retry.',
        statusPartialTitle: 'Boost is on, finishing switch',
        statusPartialText: 'Old connections still use the old route; new ones use the new route.',
        statusWarnTitle: 'Boost may not be working',
        statusWarnText: 'Click below to retry. If it still fails, ask whoever set this up.',
        statusBadTitle: 'Boost is not working',
        statusBadText: 'Click below to retry. If it still fails, ask whoever set this up.',
        statusErrorTitle: "Can't read status right now",
        statusErrorText: 'Please try again in a moment.',
        statusRouteTitle: 'No boost needed for this chat',
        statusRouteText: 'Another route is in use — just chat as usual.',
        statusNoRouteTitle: 'No chat route to boost yet',
        statusNoRouteText: 'Ask whoever set this up for help.',
        statSpeed: 'Connection speed',
        statAuto: 'Auto optimize',
        statLast: 'Last check',
        speedFast: 'Fast',
        speedGood: 'Good',
        speedSlow: 'Slow',
        speedUnknown: 'Not checked yet',
        speedNeedsCheck: 'Recheck needed',
        speedNotUsed: 'Not used',
        speedAboutPrefix: 'about ',
        speedAboutSuffix: ' s',
        autoOnState: 'On',
        autoOffState: 'Off',
        autoTitle: 'Auto optimize',
        autoDesc: 'Switches to a faster route if the network slows down.',
        autoBusy: 'Working…',
        mainHint: 'One click, a few seconds.',
        retry: 'Try again',
        doneTest: 'Boost complete — fastest route chosen.',
        doneAutoOn: 'Auto optimization turned on.',
        doneAutoOff: 'Auto optimization turned off.',
        doneClear: 'Boost settings cleared.',
        doneDiagnose: 'Check complete.',
        doneConfig: 'Settings saved.',
        doneChain: 'Network check complete.',
        doneSpeed: 'Speed test complete.',
        doneGeneric: 'Done.',
        actionFailedFriendly: 'That did not work. Please try again.',
        today: 'Today',
        notYet: 'Not yet',
      },
      zh: {
        nav: '网络加速',
        title: '网络加速',
        intro: '让聊天更快、更稳。',
        route: '测速路由',
        pinned: '固定地址',
        firstByte: '静态首字节 P50',
        auto: '自动优选',
        lastPick: '上次优选',
        apply: '一键加速',
        testing: '检测中…',
        autoOn: '开启自动优化',
        autoOff: '关闭自动优化',
        clear: '清除固定并停自动',
        refresh: '刷新',
        rankTitle: '链路排名',
        rankHint: '评分 = P50 + 0.35×(P90−P50) + 置信度罚时 + 有上限的近区 colo 先验（最多 64 ms）。P50/P90 来自静态端点 warm 采样；近区列表只是先验，不是硬分桶。自动切换：新 IP 至少快 25%、有效样本 ≥3、P90 不明显变差，并在 2 秒后确认一轮仍成立；手动「一键加速」阈值为 10%。',
        ip: 'IP',
        firstByteShort: '首字节',
        colo: 'colo',
        rankEmpty: '还没测过：点「一键加速」。',
        chainTitle: '链路延迟',
        chainHint: '快检并行测量固定/系统两条线路的冷连接链路延迟（TCP、TLS、首字节）并显示实际 remoteAddress，不消耗 token；全检额外通过当前 opencode.ai 路由发 1 条极小请求测模型首 token，模型 TTFT 与链路延迟分开显示。',
        quick: '快检',
        full: '全检',
        checking: '检测中…',
        chainFirstByte: '首字节（含建连）',
        chainModel: '模型首 token',
        chainEmpty: '还没测过。快检只测链路（不消耗 token）；全检会多发 1 次极小请求。',
        progressRank: '分层探测：TCP 快筛 → 严格 trace 验证 → 静态端点 warm P50/P90；总预算 10 秒（通常 4–8 秒）。',
        noRouteHint: '没找到 opencode.ai 模型路由；请先在「设置 → 模型」配置 opencode-go 路由，再测模型速度。',
        noRouteShort: '需要 opencode.ai 模型路由',
        failed: '失败',
        notRun: '未测',
        speedTitle: '模型速度',
        speedHint: '通过当前 opencode.ai 路由的真实请求测量。只在你点按时运行；每轮最多 160 输出 token，3 轮最多约 480。单次测量波动很大，默认 3 轮取中位数，波动 > 60% 标为不稳定。',
        speed3: '测 3 轮',
        speed1: '测 1 轮',
        measuring: '测速中…',
        medianTps: '中位 tok/s',
        ttft: '首 token',
        spread: '波动',
        speedEmpty: '还没测过：点「测 3 轮」。',
        round: '轮次',
        tokens: '输出 token',
        total: '总耗时',
        loadFailed: '读取状态失败',
        actionFailed: '操作失败',
        loading: '正在读取状态…',
        fixed: '固定生效',
        verifyPin: '验证固定',
        diagnosing: '验证中…',
        diagTitle: '诊断与策略',
        diagHint: '记录 hook 命中、实际 remoteAddress、trace colo、各阶段耗时、评分明细、健康检查与切换决策。“验证固定”只发 1 条真实静态 /cdn-cgi/trace 请求，不调用模型。',
        stageTitle: '各阶段耗时',
        stage: '阶段',
        duration: '耗时',
        detail: '明细',
        decisions: '最近切换决策',
        healthTitle: '健康检查',
        healthEvents: '最近健康事件',
        thresholds: '策略阈值',
        saveThresholds: '保存阈值',
        saving: '保存中…',
        hook: 'Hook 命中',
        remote: '实际远端',
        traceColo: 'Trace colo',
        modelRequests: '观测到的模型请求',
        noDecisions: '还没有决策记录。',
        noHealth: '还没有健康检查记录。',
        time: '时间',
        action: '动作',
        routeFromTo: '从 → 到',
        reason: '原因',
        evidence: '证据',
        result: '结果',
        noPinShort: '请先固定一个 IP',
        footerNote: '只影响运行中的 DSH 进程内、通过 Node dns.lookup 解析的 opencode.ai；其他程序、代理、DoH 或自定义传输不受控——请查看上方的固定生效提示。模型 TTFT 与链路延迟始终分开统计。',
        advancedToggle: '技术详情（仅供排查）',
        advancedHide: '收起技术详情',
        advancedTitle: '技术详情',
        statusGoodTitle: '加速已开启，一切正常',
        statusGoodText: '网络已优化，照常聊天即可。',
        statusGoodTextRetry: '刚才有一次检查没成功，不影响使用。',
        statusIdleTitle: '还没有开始加速',
        statusIdleAutoTitle: '自动优化已开启，还没开始加速',
        statusIdleText: '点下方按钮，几秒完成。',
        statusWorkingTitle: '正在检测最快线路…',
        statusWorkingText: '请稍候，不要关闭页面。',
        statusPendingTitle: '正在确认加速效果',
        statusPendingText: '稍等几秒；若卡住，请点下方按钮重试。',
        statusPartialTitle: '加速已开启，正在切换',
        statusPartialText: '旧连接仍走旧线路，新连接已用新线路。',
        statusWarnTitle: '加速可能没生效',
        statusWarnText: '请点下方按钮重试；还不行请联系帮您安装的人。',
        statusBadTitle: '加速没有生效',
        statusBadText: '请点下方按钮重试；还不行请联系帮您安装的人。',
        statusErrorTitle: '暂时读不到状态',
        statusErrorText: '请稍后重试。',
        statusRouteTitle: '当前聊天不用加速',
        statusRouteText: '走的是另一条线路，照常使用即可。',
        statusNoRouteTitle: '还没找到可加速的聊天线路',
        statusNoRouteText: '请联系帮您安装的人设置。',
        statSpeed: '连接速度',
        statAuto: '自动优化',
        statLast: '上次检测',
        speedFast: '很快',
        speedGood: '正常',
        speedSlow: '偏慢',
        speedUnknown: '还没测过',
        speedNeedsCheck: '需要重测',
        speedNotUsed: '用不到',
        speedAboutPrefix: '约 ',
        speedAboutSuffix: ' 秒',
        autoOnState: '已开启',
        autoOffState: '已关闭',
        autoTitle: '自动优化',
        autoDesc: '网络变慢时，会自动换到更快的线路。',
        autoBusy: '处理中…',
        mainHint: '点一下，几秒就好。',
        retry: '重试',
        doneTest: '加速完成，已选好最快线路。',
        doneAutoOn: '已开启自动优化。',
        doneAutoOff: '已关闭自动优化。',
        doneClear: '已清除加速设置。',
        doneDiagnose: '检查完成。',
        doneConfig: '设置已保存。',
        doneChain: '网络检测完成。',
        doneSpeed: '测速完成。',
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
      mainHint: { fontSize: 15, lineHeight: 1.65, color: 'var(--dsw-alias-label-secondary)', textAlign: 'center', margin: 0 },
      autoCard: {
        flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 14,
        padding: 20, borderRadius: 16,
      },
      autoText: { minWidth: 220, flex: 1 },
      autoTitle: { fontSize: 20, fontWeight: 700, color: 'var(--dsw-alias-label-primary)', margin: 0, lineHeight: 1.4 },
      autoDesc: { fontSize: 16, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary)', margin: '4px 0 0' },
      autoBtn: {
        minHeight: 50, padding: '0 20px', borderRadius: 12, cursor: 'pointer',
        fontFamily: 'inherit', fontSize: 17, fontWeight: 700, lineHeight: 1.35,
        border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)', flex: 'none',
      },
      autoBtnOn: {
        borderColor: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 55%, transparent)',
        color: 'var(--dsw-alias-label-primary)',
      },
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
      advancedWrap: {
        display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0,
        borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: 14, marginTop: 4,
      },
      advancedToggle: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%',
        minHeight: 48, padding: '8px 2px', border: 'none', background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)', fontFamily: 'inherit', fontSize: 15, fontWeight: 600,
        cursor: 'pointer', textAlign: 'left',
      },
      chevron: { fontSize: 16, color: 'var(--dsw-alias-label-secondary)', flex: 'none' },
      advanced: { display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0, paddingTop: 4 },
      toastDock: {
        position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)',
        width: 'min(560px, calc(100vw - 32px))', zIndex: 1000, pointerEvents: 'none',
        boxSizing: 'border-box',
      },
      toastBanner: { boxShadow: '0 10px 30px rgba(0, 0, 0, 0.18)' },
      card: {
        minWidth: 0, boxSizing: 'border-box', border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)', borderRadius: 12, padding: 16,
        display: 'flex', flexDirection: 'column', gap: 12,
      },
      title: { fontSize: 16, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', margin: 0 },
      sub: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', margin: 0, lineHeight: 1.6 },
      row: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', minWidth: 0 },
      space: { justifyContent: 'space-between' },
      routeLine: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      metrics: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10, minWidth: 0 },
      metric: {
        padding: '10px 12px', borderRadius: 10, background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-l1)', minWidth: 0,
      },
      mLabel: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 },
      mValue: { fontSize: 18, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', marginTop: 2, overflowWrap: 'anywhere' },
      btn: {
        height: 30, padding: '0 12px', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit', fontSize: 12,
        border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
      },
      btnPrimary: {
        border: '1px solid var(--dsw-alias-brand-primary)', background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-brand-primary)', fontWeight: 600,
      },
      btnDisabled: { cursor: 'default', opacity: 0.55 },
      field: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 },
      fieldLabel: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.4 },
      input: {
        height: 28, padding: '0 8px', borderRadius: 6, boxSizing: 'border-box',
        border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)', fontFamily: 'inherit', fontSize: 12, width: '100%',
      },
      tableWrap: { width: '100%', overflowX: 'auto', minWidth: 0 },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 12 },
      th: { textAlign: 'left', padding: '6px 8px', color: 'var(--dsw-alias-label-secondary)', fontWeight: 500, borderBottom: '1px solid var(--dsw-alias-border-l1)', whiteSpace: 'nowrap' },
      td: { padding: '6px 8px', color: 'var(--dsw-alias-label-primary)', borderBottom: '1px solid var(--dsw-alias-border-l1)', fontVariantNumeric: 'tabular-nums' },
      nowrap: { whiteSpace: 'nowrap' },
      callout: {
        fontSize: 12, lineHeight: 1.65, color: 'var(--dsw-alias-label-secondary)',
        background: 'var(--dsw-alias-bg-base)', border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 8, padding: '8px 10px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
      },
      calloutWarn: { borderLeft: '3px solid var(--dsw-alias-state-warn-primary)' },
      calloutBad: { borderLeft: '3px solid var(--dsw-alias-state-error-primary)' },
      calloutGood: { borderLeft: '3px solid var(--dsw-alias-state-success-primary)' },
      bars: { display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 },
      barRow: { display: 'grid', gridTemplateColumns: 'minmax(72px, 110px) minmax(40px, 1fr) 72px', alignItems: 'center', gap: 10, fontSize: 12, minWidth: 0 },
      barTrack: { height: 8, borderRadius: 4, background: 'var(--dsw-alias-bg-base)', overflow: 'hidden', border: '1px solid var(--dsw-alias-border-l1)', minWidth: 0 },
      bar: { height: '100%', borderRadius: 4, minWidth: 2 },
      barValue: { textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--dsw-alias-label-primary)' },
      lanes: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, minWidth: 0 },
      lane: {
        border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-base)',
        borderRadius: 8, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0,
      },
      laneHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
      laneTitle: { fontSize: 12, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      badge: { fontSize: 11, color: 'var(--dsw-alias-state-success-primary)' },
      kv: { display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 },
      kLabel: { color: 'var(--dsw-alias-label-secondary)' },
      kValue: { color: 'var(--dsw-alias-label-primary)', fontVariantNumeric: 'tabular-nums', textAlign: 'right', overflowWrap: 'anywhere' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12, color: 'var(--dsw-alias-label-primary)', overflowWrap: 'anywhere' },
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
    const calloutTone = (tone) => tone === 'warn' || tone === 'bad' ? tone : (tone === 'good' ? 'good' : '')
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

    function Metric(props) {
      return h('div', { style: S.metric },
        h('div', { style: S.mLabel }, props.label),
        h('div', { style: { ...S.mValue, color: props.tone ? toneColor(props.tone) : S.mValue.color } }, props.value ?? '—'),
        props.caption ? h('div', { style: S.mLabel }, props.caption) : null,
      )
    }

    function Table(props) {
      if (!props.rows || props.rows.length === 0) return h('div', { style: S.sub }, props.empty || '—')
      const nowrap = new Set(Array.isArray(props.nowrap) ? props.nowrap : [])
      return h('div', { style: S.tableWrap },
        h('table', { style: S.table },
          h('thead', null, h('tr', null, props.columns.map((column, index) => h('th', { key: index, style: S.th, scope: 'col' }, column)))),
          h('tbody', null, props.rows.map((row, rowIndex) =>
            h('tr', { key: rowIndex }, row.map((cell, cellIndex) =>
              h('td', { key: cellIndex, style: nowrap.has(cellIndex) ? { ...S.td, ...S.nowrap } : S.td }, String(cell ?? '—')))))),
        ),
      )
    }

    function Callout(props) {
      const tone = calloutTone(props.tone)
      const extra = tone === 'warn' ? S.calloutWarn : tone === 'bad' ? S.calloutBad : tone === 'good' ? S.calloutGood : null
      return h('div', { style: { ...S.callout, ...(extra || {}) } }, props.children)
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

    function friendlyActionText(action, ok, t) {
      if (!ok) return t('actionFailedFriendly')
      switch (action) {
        case 'test': return t('doneTest')
        case 'autoOn': return t('doneAutoOn')
        case 'autoOff': return t('doneAutoOff')
        case 'clear': return t('doneClear')
        case 'diagnose': return t('doneDiagnose')
        case 'config': return t('doneConfig')
        case 'chain':
        case 'chainFull': return t('doneChain')
        case 'speed1':
        case 'speed3': return t('doneSpeed')
        default: return t('doneGeneric')
      }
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
          const [configDraft, setConfigDraft] = useState(null)
          const [showAdvanced, setShowAdvanced] = useState(false)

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

          useEffect(() => {
            if (!configDraft && data?.edge?.diag?.config) setConfigDraft({ ...data.edge.diag.config })
          }, [data, configDraft])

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
                if (action === 'config') setConfigDraft(null)
                const ok = body.value.actionOk !== false
                const raw = String(body.value.message || '')
                setToast({ ok, text: friendlyActionText(action, ok, t), detail: raw })
              } else {
                setToast({ ok: false, text: t('actionFailedFriendly'), detail: String(body?.message || '') })
              }
            } catch (cause) {
              setToast({ ok: false, text: t('actionFailedFriendly'), detail: String(cause?.message || cause) })
            } finally {
              setBusy('')
              load()
            }
          }, [locale, t, load])

          const running = data?.busy || {}
          const localBusy = !!busy
          const routeOk = !!data?.route?.opencode
          const edge = data?.edge
          const fixed = edge?.fixed
          const diag = edge?.diag
          const chain = data?.chain
          const speed = data?.speed
          const button = (label, action, options = {}) => {
            const disabled = !!options.disabled
            return h('button', {
              key: options.key || action,
              style: {
                ...S.btn, ...(options.primary ? S.btnPrimary : null),
                ...(disabled ? S.btnDisabled : null),
              },
              disabled,
              title: options.title,
              'aria-busy': options.busy ? true : undefined,
              onClick: options.onClick || (() => act(action)),
            }, label)
          }

          const maxStage = Math.max(1, ...((chain?.stages || []).map((stage) => Number(stage.ms) || 0)))
          const maxDiagStage = Math.max(1, ...((diag?.stages || []).map((stage) => Number(stage.ms) || 0)))

          const autoOn = !!edge?.auto
          const hasPin = !!fixed?.pin
          const fixedTone = fixed?.tone || 'muted'
          const working = busy === 'test' || !!running.rank
          const autoBusy = busy === 'autoOn' || busy === 'autoOff'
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
              status = autoOn
                ? { tone: 'muted', icon: '…', title: t('statusIdleAutoTitle'), text: t('statusIdleText') }
                : { tone: 'muted', icon: '→', title: t('statusIdleTitle'), text: t('statusIdleText') }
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
          const toastDetail = showAdvanced && toast?.detail && toast.detail !== toast.text ? toast.detail : ''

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
                  detail: showAdvanced ? error : '',
                  action: h('button', { type: 'button', style: S.retryBtn, onClick: () => { load() } }, t('retry')),
                }, t('statusErrorText'))
              : null,
            !data && !error
              ? h('div', { style: S.loadingCard, role: 'status', 'aria-live': 'polite' }, h('p', { style: S.loadingText }, t('loading')))
              : null,
            data && status && !error
              ? h('div', { style: S.main },
                  h('div', {
                    style: { ...S.card, ...S.statusCard, ...(STATUS_CARD_TONE[status.tone] || {}) },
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
                      h(SimpleStat, { label: t('statAuto'), value: autoOn ? t('autoOnState') : t('autoOffState'), tone: autoOn ? 'good' : 'muted' }),
                      h(SimpleStat, { label: t('statLast'), value: lastCheck }),
                    ),
                    h('button', {
                      type: 'button',
                      style: { ...S.cta, ...(statusDisabled ? S.ctaDisabled : null) },
                      disabled: statusDisabled,
                      'aria-busy': working ? true : undefined,
                      onClick: () => act('test'),
                    }, working ? t('testing') : t('apply')),
                    h('p', { style: S.mainHint }, t('mainHint')),
                  ),
                  h('div', { style: { ...S.card, ...S.autoCard } },
                    h('div', { style: S.autoText },
                      h('h3', { style: S.autoTitle }, t('autoTitle')),
                      h('p', { style: S.autoDesc }, t('autoDesc')),
                    ),
                    h('button', {
                      type: 'button',
                      style: { ...S.autoBtn, ...(autoOn ? S.autoBtnOn : null), ...(localBusy ? S.btnDisabled : null) },
                      disabled: localBusy,
                      'aria-busy': autoBusy ? true : undefined,
                      onClick: () => act(autoOn ? 'autoOff' : 'autoOn'),
                    }, autoBusy ? t('autoBusy') : autoOn ? t('autoOff') : t('autoOn')),
                  ),
                )
              : null,
            data
              ? h('div', { style: S.advancedWrap },
                  h('button', {
                    type: 'button',
                    style: S.advancedToggle,
                    'aria-expanded': showAdvanced,
                    'aria-controls': 'oeb-advanced',
                    onClick: () => setShowAdvanced((value) => !value),
                  },
                    h('span', null, showAdvanced ? t('advancedHide') : t('advancedToggle')),
                    h('span', { style: S.chevron, 'aria-hidden': true }, showAdvanced ? '▾' : '▸'),
                  ),
                )
              : null,
            showAdvanced && data
              ? h('div', { id: 'oeb-advanced', style: S.advanced },
                  h('div', { style: S.card },
                    h('div', null,
                      h('h3', { style: S.title }, t('advancedTitle')),
                    ),
                    data ? h('div', { style: S.routeLine },
                h('span', null, t('route') + ':'),
                h('span', { style: S.mono }, data.routeLabel || '—'),
              ) : null,
              error ? h('div', { style: { ...S.sub, color: toneColor('bad') }, role: 'alert' }, `${t('loadFailed')}: ${error}`) : null,
              data && edge
                ? h('div', { style: S.metrics },
                    h(Metric, { label: t('pinned'), value: edge.ip, caption: edge.colo && edge.colo !== '—' ? edge.colo : '' }),
                    h(Metric, { label: t('firstByte'), value: edge.firstByte, tone: edge.tone }),
                    h(Metric, {
                      label: t('fixed'),
                      value: fixed?.label || '—',
                      tone: fixed?.tone || 'muted',
                      caption: fixed ? `${t('remote')} ${fixed.remoteAddress || '—'} · ${t('hook')} ${fixed.hook?.hits ?? 0}/${fixed.hook?.pinnedLookups ?? fixed.hook?.lookups ?? 0}` : '',
                    }),
                    h(Metric, { label: t('auto'), value: edge.autoLabel, tone: edge.autoTone }),
                    h(Metric, { label: t('lastPick'), value: edge.lastRun }),
                  )
                : null,
              edge?.note ? h(Callout, { tone: edge.tone }, edge.note) : null,
              fixed?.warning ? h(Callout, { tone: fixed.tone === 'good' ? 'muted' : (fixed.tone || 'warn') }, fixed.warning) : null,
              fixed?.note ? h(Callout, { tone: 'muted' }, fixed.note) : null,
              edge?.routeNotice ? h(Callout, { tone: 'warn' }, edge.routeNotice) : null,
              !data && !error ? h('div', { style: S.sub, role: 'status', 'aria-live': 'polite' }, t('loading')) : null,
              data
                ? h('div', { style: S.row },
                    button(busy === 'test' || running.rank ? t('testing') : t('apply'), 'test', {
                      primary: true, key: 'apply',
                      disabled: localBusy || !!running.rank || !!running.chain || !!running.speed,
                      busy: busy === 'test' || !!running.rank,
                    }),
                    button(edge?.auto ? t('autoOff') : t('autoOn'), edge?.auto ? 'autoOff' : 'autoOn', {
                      key: 'auto', disabled: localBusy, busy: busy === 'autoOn' || busy === 'autoOff',
                    }),
                    button(t('clear'), 'clear', {
                      key: 'clear', disabled: localBusy, busy: busy === 'clear',
                    }),
                    button(busy === 'diagnose' ? t('diagnosing') : t('verifyPin'), 'diagnose', {
                      key: 'diagnose', disabled: localBusy || !fixed?.pin || !!running.rank || !!running.chain || !!running.speed,
                      busy: busy === 'diagnose', title: fixed?.pin ? undefined : t('noPinShort'),
                    }),
                    button(t('refresh'), 'refresh', {
                      key: 'refresh', disabled: localBusy, onClick: () => { setToast(null); load() },
                    }),
                  )
                : null,
              (running.rank || busy === 'test')
                ? h('div', { style: S.sub, role: 'status', 'aria-live': 'polite' }, t('progressRank'))
                : null,
            ),

            data
              ? h('div', { style: S.card },
                  h('h3', { style: S.title }, t('rankTitle')),
                  h('p', { style: S.sub }, t('rankHint')),
                  h(Table, {
                    columns: edge?.rankColumns || [t('ip'), t('firstByteShort'), t('colo')],
                    rows: edge?.rankRows || edge?.rows || [],
                    empty: t('rankEmpty'),
                  }),
                )
              : null,

            data && diag
              ? h('div', { style: S.card },
                  h('div', { style: { ...S.row, ...S.space } },
                    h('h3', { style: S.title }, t('diagTitle')),
                    h('div', { style: S.row },
                      button(busy === 'diagnose' ? t('diagnosing') : t('verifyPin'), 'diagnose', {
                        key: 'diag-verify',
                        disabled: localBusy || !fixed?.pin || !!running.rank || !!running.chain || !!running.speed,
                        busy: busy === 'diagnose',
                        title: fixed?.pin ? undefined : t('noPinShort'),
                      }),
                      button(busy === 'config' ? t('saving') : t('saveThresholds'), 'config', {
                        key: 'config',
                        primary: true,
                        disabled: localBusy || !configDraft || !!running.rank || !!running.chain || !!running.speed,
                        busy: busy === 'config',
                        onClick: () => act('config', { settings: configDraft || {} }),
                      }),
                    ),
                  ),
                  h('p', { style: S.sub }, t('diagHint')),
                  h('div', { style: S.metrics },
                    h(Metric, {
                      label: t('hook'),
                      value: `${fixed?.hook?.hits ?? 0}/${fixed?.hook?.pinnedLookups ?? fixed?.hook?.lookups ?? 0}`,
                      caption: `${t('remote')} ${fixed?.remoteAddress || '—'}`,
                    }),
                    h(Metric, {
                      label: t('traceColo'),
                      value: fixed?.traceColo || '—',
                      caption: `pin ${fixed?.pin || '—'}`,
                    }),
                    h(Metric, {
                      label: t('healthTitle'),
                      value: diag.health?.fails ? `${diag.health.fails} fails` : 'OK',
                      tone: diag.health?.fails ? 'warn' : 'good',
                      caption: diag.health?.lastCheck && diag.health.lastCheck !== '—'
                        ? `${diag.health.lastCheck} · ${diag.health.lastTtfb}`
                        : t('noHealth'),
                    }),
                    h(Metric, {
                      label: t('duration'),
                      value: diag.duration || '—',
                      caption: fixed?.modelRequestsObserved ? `${t('modelRequests')}: ${fixed.modelRequestsObserved}` : '',
                    }),
                  ),
                  diag.stages && diag.stages.length
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                        h('div', { style: { ...S.sub, fontWeight: 600 } }, t('stageTitle')),
                        ...diag.stages.map((stage) => h('div', { key: stage.key, style: S.barRow },
                          h('span', { style: S.sub }, stage.label),
                          h('div', { style: S.barTrack },
                            h('div', {
                              style: {
                                ...S.bar,
                                width: `${Math.max(2, Math.round(((Number(stage.ms) || 0) / maxDiagStage) * 100))}%`,
                                background: 'var(--dsw-alias-brand-primary)',
                              },
                            }),
                          ),
                          h('span', { style: S.barValue }, stage.value),
                        )),
                        ...diag.stages.filter((stage) => stage.detail).map((stage) => h('div', { key: 'd-' + stage.key, style: { ...S.sub, paddingLeft: 2 } }, `${stage.label}: ${stage.detail}`)),
                      )
                    : null,
                  h('div', { style: { ...S.sub, fontWeight: 600 } }, t('decisions')),
                  h(Table, {
                    columns: [t('time'), t('action'), t('routeFromTo'), t('reason'), t('evidence')],
                    rows: (diag.decisions || []).map((item) => [item.time, item.action, item.route, item.reason, item.evidence]),
                    empty: t('noDecisions'),
                    nowrap: [0, 1],
                  }),
                  diag.health?.events?.length
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                        h('div', { style: { ...S.sub, fontWeight: 600 } }, t('healthEvents')),
                        h(Table, {
                          columns: [t('time'), 'IP', t('result'), 'TTFB', 'colo'],
                          rows: diag.health.events.map((event) => [event.time, event.ip, event.detail, event.ms, event.colo]),
                        }),
                      )
                    : null,
                  diag.configFields && diag.configFields.length
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                        h('div', { style: { ...S.sub, fontWeight: 600 } }, t('thresholds')),
                        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 } },
                          ...diag.configFields.map((field) => h('label', { key: field.key, style: S.field },
                            h('span', { style: S.fieldLabel }, field.label),
                            h('input', {
                              type: 'number', style: S.input, min: field.min, max: field.max, step: field.step,
                              value: configDraft ? (configDraft[field.key] ?? '') : field.value,
                              onChange: (event) => setConfigDraft({ ...(configDraft || diag.config || {}), [field.key]: Number(event.target.value) }),
                            }),
                          )),
                        ),
                      )
                    : null,
                )
              : null,

            data
              ? h('div', { style: S.card },
                  h('div', { style: { ...S.row, ...S.space } },
                    h('h3', { style: S.title }, t('chainTitle')),
                    h('div', { style: S.row },
                      button(busy === 'chain' ? t('checking') : t('quick'), 'chain', {
                        key: 'quick',
                        disabled: localBusy || !!running.rank || !!running.chain || !!running.speed,
                        busy: busy === 'chain',
                      }),
                      button(busy === 'chainFull' ? t('checking') : t('full'), 'chainFull', {
                        key: 'full',
                        disabled: localBusy || !!running.rank || !!running.chain || !!running.speed || !routeOk,
                        busy: busy === 'chainFull',
                        title: routeOk ? undefined : t('noRouteShort'),
                      }),
                    ),
                  ),
                  h('p', { style: S.sub }, t('chainHint')),
                  chain?.hasData
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
                        chain.stale && chain.staleNote ? h(Callout, { tone: 'warn' }, chain.staleNote) : null,
                        h('div', { style: S.metrics },
                          h(Metric, { label: t('chainFirstByte'), value: chain.headline, tone: chain.headlineTone, caption: chain.headCaption }),
                          h(Metric, {
                            label: t('chainModel'),
                            value: chain.model ? (chain.model.ok ? chain.model.ttft : t('failed')) : t('notRun'),
                            tone: chain.model ? (chain.model.ok ? 'good' : 'bad') : 'muted',
                            caption: chain.model
                              ? (chain.model.ok ? chain.model.route : (chain.model.error || ''))
                              : '',
                          }),
                        ),
                        chain.stages && chain.stages.length
                          ? h('div', { style: S.bars }, chain.stages.map((stage, index) =>
                              h('div', { key: index, style: S.barRow },
                                h('span', { style: S.sub }, stage.label),
                                h('div', { style: S.barTrack },
                                  h('div', {
                                    style: {
                                      ...S.bar,
                                      width: `${Math.max(2, Math.round(((Number(stage.ms) || 0) / maxStage) * 100))}%`,
                                      background: stage.tone === 'good' ? 'var(--dsw-alias-brand-primary)' : toneColor(stage.tone),
                                    },
                                  }),
                                ),
                                h('span', { style: S.barValue }, stage.value),
                              )))
                          : null,
                        chain.stale ? null : h(Callout, { tone: chain.tone }, chain.verdict),
                        chain.lanes && chain.lanes.length
                          ? h('div', { style: S.lanes }, chain.lanes.map((lane, laneIndex) =>
                              h('div', { key: laneIndex, style: S.lane },
                                h('div', { style: S.laneHead },
                                  h('span', { style: S.laneTitle }, lane.title),
                                  lane.badge ? h('span', { style: S.badge }, lane.badge) : null,
                                ),
                                h('div', { style: S.mono }, lane.ip || '—'),
                                (lane.rows || []).map((row, rowIndex) =>
                                  h('div', { key: rowIndex, style: S.kv },
                                    h('span', { style: S.kLabel }, row[0]),
                                    h('span', { style: S.kValue }, row[1]),
                                  )),
                              )))
                          : null,
                      )
                    : h('div', { style: S.sub }, t('chainEmpty')),
                )
              : null,

            data
              ? h('div', { style: S.card },
                  h('div', { style: { ...S.row, ...S.space } },
                    h('h3', { style: S.title }, t('speedTitle')),
                    h('div', { style: S.row },
                      button(busy === 'speed3' ? t('measuring') : t('speed3'), 'speed3', {
                        key: 'speed3',
                        disabled: localBusy || !!running.rank || !!running.chain || !!running.speed || !routeOk,
                        busy: busy === 'speed3',
                        title: routeOk ? undefined : t('noRouteShort'),
                      }),
                      button(busy === 'speed1' ? t('measuring') : t('speed1'), 'speed1', {
                        key: 'speed1',
                        disabled: localBusy || !!running.rank || !!running.chain || !!running.speed || !routeOk,
                        busy: busy === 'speed1',
                        title: routeOk ? undefined : t('noRouteShort'),
                      }),
                    ),
                  ),
                  h('p', { style: S.sub }, t('speedHint')),
                  speed?.hasData
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
                        h('div', { style: S.metrics },
                          h(Metric, { label: t('medianTps'), value: speed.tps, tone: speed.tone, caption: speed.caption }),
                          h(Metric, { label: t('ttft'), value: speed.ttft }),
                          h(Metric, { label: t('spread'), value: speed.spread, tone: speed.tone }),
                        ),
                        speed.route && speed.route !== '—' ? h('div', { style: S.routeLine },
                          h('span', null, t('route') + ':'), h('span', { style: S.mono }, speed.route),
                        ) : null,
                        h(Callout, { tone: speed.tone }, speed.verdict),
                        h(Table, {
                          columns: [t('round'), t('ttft'), 'tok/s', t('tokens'), t('total')],
                          rows: speed.rows || [],
                        }),
                      )
                    : h('div', { style: S.sub }, routeOk ? t('speedEmpty') : t('noRouteHint')),
                )
              : null,

            h('button', {
              type: 'button',
              style: S.advancedToggle,
              'aria-expanded': true,
              'aria-controls': 'oeb-advanced',
              onClick: () => setShowAdvanced(false),
            },
              h('span', null, t('advancedHide')),
              h('span', { style: S.chevron, 'aria-hidden': true }, '▴'),
            ),
            h('div', { style: S.sub }, t('footerNote')),
                )
              : null,
            toast
              ? h('div', { style: S.toastDock },
                  h(Banner, {
                    tone: toast.ok ? 'good' : 'bad',
                    live: true,
                    detail: toastDetail,
                    style: S.toastBanner,
                  }, toast.text),
                )
              : null,
          )
        }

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
