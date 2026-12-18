# opencode.ai 边缘加速（opencode-edge-boost）

运行在 DeepSeek Harness 桌面版进程内的插件：把 `opencode.ai` 固定到实测最优的 Cloudflare 边缘 IP，并把**链路延迟**与**模型速度**严格分开。适用于 Windows 和 macOS 上的 DeepSeek Harness 桌面版。原始设计来自 [yueguangwangzuo/opencode-go-boost](https://github.com/yueguangwangzuo/opencode-go-boost)（MIT），详见 [LICENSE](LICENSE)。

## 功能

- **候选与探测**：并行使用当前 pin、有效历史 IP、系统解析和 15 个 Cloudflare 网段；TCP 快筛 → 严格 trace（HTTP 200 + `h=opencode.ai` + `colo` + cf-ray 一致）→ `/robots.txt` warm 采样。候选阶段预算 1.8 s，阶段各 2.6 s，单轮总预算 10 s。
- **评分与切换**：`P50 + 0.35×(P90−P50) + 置信度罚时 + 封顶 colo 先验（≤64 ms）`。已移除后台自动优选；只有你点「一键加速」，或模型请求失败、内置重试器已决定重试时，才重新探测并换 IP。重试触发会等内置退避结束后开始，跳过当前 IP，选排名最前的健康备选（trace 与静态端点均通过、至少 3 个样本）并立即切换；当前 IP 不可达时直接选可达候选。定时健康检查和健康事件记录也已移除。
- **生效诊断**：hook 命中、真实 `remoteAddress` 验证、undici 被动观测、代理/DoH/非 CF 告警；切换后仍走旧 IP 的 keep-alive 连接显示为「部分生效」，停止出现后自动恢复为完全生效。
- **模型测速独立**：只在显式 `speed1`/`speed3`/`chainFull` 动作中经 `ctx.llm.stream` 调用，不读取或保存 API key，不参与链路评分。
- **仅影响当前进程**：只修改本进程 Node `dns.lookup`/`dns.promises.lookup` 对 `opencode.ai` 的解析，不写 hosts，停用或卸载后恢复。

## 设置与操作

打开 **设置 → 网络加速**。页面只显示大字状态、连接速度、重试时优选状态、上次检测时间、「一键加速」，以及按钮下方的 **切换日志**（最近切换记录的时间、动作、线路与原因）。有固定 IP 时显示当前固定 IP，没有固定时显示域名 `opencode.ai`。「重试时优选」说明卡片和底部「技术详情（仅供排查）」折叠区已移除；候选排名、链路延迟、模型测速、诊断与策略、阈值编辑不再出现在设置页，仍可通过 `edge_ip` 工具（`status`、`diagnose`、`chain`、`speed1`、`speed3`、`config` 等动作）使用。

`edge_ip` 动作：`status`、`test`、`chain`、`chainFull`、`speed1`、`speed3`、`clear`、`diagnose`、`config`（`settings` 对象）。旧动作 `autoOn` / `autoOff` 已不能开启后台优选。

## 配置

阈值保存在 `state.json` 的 `settings` 中，可在设置页或通过 `config` 修改，越界自动钳制。完整键与规则见 [`lib/config.js`](lib/config.js)。

| 键 | 默认 | 说明 |
|---|---|---|
| `manualSwitchMarginPct` | 10 | 手动「一键加速」切换阈值（%） |
| `manualMinSamples` | 3 | 重试 / 手动切换的最小样本数 |
| `autoSwitchMarginPct` / `autoMinSamples` / `confirmDelayMs` | — | 旧版自动优选参数，仅为兼容保留，不再生效 |
| `runBudgetMs` | 10000 | 单轮总预算 |
| `staticSamples` / `staticShortlist` | 3 / 5 | 静态采样数 / 短列表长度 |
| `coloPriorCapMs` / `coloPriorStepMs` | 64 / 8 | 近区先验上限 / 步长 |
| `p90Weight` / `uncertaintyPenaltyMs` | 0.35 / 80 | P90 尾部权重 / 置信度罚时 |
| `ewmaAlpha` / `sampleWindow` / `sampleMaxAgeMs` | 0.4 / 9 / 1200000 | EWMA 与滑动窗口 |
| `traceStageBudgetMs` / `staticStageBudgetMs` | 2600 / 2600 | 各阶段预算 |

## 费用与限制

- 候选探测、主动验证和快检不发模型请求；全检仅在点击时发送 1 条约 8 输出 token 的请求；模型测速每轮最多 160 输出 token，3 轮约 ≤480。
- 只覆盖 DSH Host 进程内 Node `dns.lookup` 对 `opencode.ai` 的 IPv4 精确解析；代理、DoH、`dns.resolve*`、自定义 transport/Agent、Electron `net`、IPv6 与其它进程不覆盖，代理只能检测告警不能阻止。
- 默认 provider 可能不经过 `opencode.ai`；已有 keep-alive 连接不会随切换迁移；链路 TTFB 只代表边缘/静态端点，不代表模型后端；3 样本 P90 较粗。重试触发的优选在内置退避结束后才运行，会额外增加一次单轮优选的耗时（预算默认 10 s）。
- 已在 Windows 和 macOS 上的 DeepSeek Harness 桌面版验证；设置页有离线 UI 测试守卫，更新后请刷新设置页确认实际效果。


## 文件

| 文件 | 作用 |
|---|---|
| `lib/index.js` | Host 插件：状态、编排、切换决策、HTTP 路由、`edge_ip` 工具 |
| `lib/candidates.js`、`lib/stages.js`、`lib/transport.js`、`lib/probe.js` | 候选生成、分阶段探测、严格 trace / 静态校验 |
| `lib/rank.js`、`lib/stats.js`、`lib/policy.js` | 评分统计、切换策略（重试/手动） |
| `lib/diag.js`、`lib/resolver.js`、`lib/chain.js`、`lib/speed.js` | 生效诊断、DNS 钩子、链路与模型测速 |
| `lib/config.js`、`lib/engine.js` | 配置钳制与单轮优选引擎 |
| `client.js`、`locale/*.json` | 中英文设置页与插件管理元数据 |

状态保存在 DSH profile 下：有 `DSH_PROFILE_DIR` 时为 `<profile>/opencode-edge-boost/state.json`，否则为 `~/.dsh/opencode-edge-boost/state.json`。

## License

MIT。原始设计与部分代码版权归 yueguangwangzuo 所有，详见 [LICENSE](LICENSE)。

---

# opencode.ai Edge Boost (English)

A DeepSeek Harness desktop plugin that pins `opencode.ai` to the best measured Cloudflare edge IP inside the DSH process and keeps **link latency** separate from **model speed**. Works with DeepSeek Harness Desktop on Windows and macOS. Based on [yueguangwangzuo/opencode-go-boost](https://github.com/yueguangwangzuo/opencode-go-boost) (MIT); see [LICENSE](LICENSE).

## Features

- **Candidates and probing**: current pin, valid history, system DNS and 15 Cloudflare ranges in parallel; TCP screen -> strict trace (HTTP 200 + `h=opencode.ai` + `colo` + matching cf-ray) -> warm `/robots.txt` samples. Budgets: 1.8 s candidates, 2.6 s per probe stage, 10 s total.
- **Scoring and switching**: `P50 + 0.35*(P90-P50) + uncertainty penalty + capped colo prior (<=64 ms)`. Background automatic optimization is removed. Selection and an IP switch run only when you click **Boost now**, or when a model request fails and the built-in retry policy has decided to retry. The retry-triggered path starts after the built-in backoff, skips the current IP, picks the top healthy alternative (trace and static endpoint both pass, at least 3 samples), and switches immediately; an unreachable current IP falls back to the best reachable candidate. Periodic health checks and health-event logging are removed too.
- **Effectiveness diagnostics**: hook hits, active `remoteAddress` checks, passive undici observation, proxy/DoH/non-CF warnings; old keep-alive connections are reported as "partially effective" and automatically settle once they stop being observed.
- **Separate model speed**: only explicit `speed1`/`speed3`/`chainFull` actions call `ctx.llm.stream`; API keys are never read or stored and model data never affects link scores.
- **In-process only**: patches Node `dns.lookup`/`dns.promises.lookup` for `opencode.ai` in the host process; no hosts changes, restored on unload.
## Settings, actions and configuration

Open **Settings -> Network boost**. The page shows only a large status message, connection speed, the retry-boost state, last check time, **Boost now**, and a **Switch log** below the button (time, action, route and reason of recent switch decisions). The current fixed IP is shown when a pin exists; otherwise the domain `opencode.ai` is shown. The retry explainer card and the **Technical details** section are gone from the page: candidate ranking, link latency, model speed, diagnostics, policy editing and pin verification are no longer rendered there, but remain available through the `edge_ip` tool (`status`, `diagnose`, `chain`, `speed1`, `speed3`, `config`, etc.).

`edge_ip` actions: `status`, `test`, `chain`, `chainFull`, `speed1`, `speed3`, `clear`, `diagnose`, `config` (`settings` object). Legacy `autoOn` / `autoOff` actions can no longer enable background selection.

Thresholds live in `state.json` under `settings`, are editable from Settings or `config`, and are clamped; all keys are in [`lib/config.js`](lib/config.js).

| Key | Default | Meaning |
|---|---|---|
| `manualSwitchMarginPct` | 10 | Manual **Boost now** switch margin (%) |
| `manualMinSamples` | 3 | Minimum samples for retry/manual switching |
| `autoSwitchMarginPct` / `autoMinSamples` / `confirmDelayMs` | — | Legacy automatic-optimization settings, kept for compatibility but no longer active |
| `runBudgetMs` | 10000 | Total budget per selection run |
| `staticSamples` / `staticShortlist` | 3 / 5 | Static samples / shortlist size |
| `coloPriorCapMs` / `coloPriorStepMs` | 64 / 8 | Near-colo prior cap / step |
| `p90Weight` / `uncertaintyPenaltyMs` | 0.35 / 80 | P90 tail weight / uncertainty penalty |
| `ewmaAlpha` / `sampleWindow` / `sampleMaxAgeMs` | 0.4 / 9 / 1200000 | EWMA and sliding window |
| `traceStageBudgetMs` / `staticStageBudgetMs` | 2600 / 2600 | Stage budgets |
## Costs and limits

- Candidate probing, active verification and quick link checks send no model requests. Full link check sends one tiny request (~8 output tokens) only on click; model speed uses up to 160 output tokens per round (3 rounds <=480).
- Only Node `dns.lookup` for `opencode.ai` (IPv4, exact host) inside the DSH host process is covered. Proxy, DoH, `dns.resolve*`, custom transports/Agents, Electron `net`, IPv6 and other processes are not covered; proxy use is warned about, not blocked.
- The default provider may not route through `opencode.ai`; existing keep-alive connections are not migrated; link TTFB measures edge/static endpoints, not the model backend; 3-sample P90 is coarse. Retry-triggered selection runs only after the built-in backoff and adds one selection pass (default budget 10 s) before the retry starts.
- Verified on DeepSeek Harness Desktop for Windows and macOS. Offline UI tests cover the settings page; refresh it after updating to confirm the live view.


Runtime files: `lib/` (host plugin, candidates, probing, ranking, policy, diagnostics, DNS hook, link/model speed, config, engine), `client.js` (zh/en settings page), `locale/*.json`, `cordis.patch.yml`, `icon.svg`, `LICENSE`.

State is stored at `<DSH_PROFILE_DIR>/opencode-edge-boost/state.json` when `DSH_PROFILE_DIR` is set, otherwise `~/.dsh/opencode-edge-boost/state.json`.

## License

MIT. Original design and portions of the code copyright (c) 2026 yueguangwangzuo; see [LICENSE](LICENSE).
