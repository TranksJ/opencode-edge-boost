# opencode.ai 边缘加速（opencode-edge-boost）

运行在 DeepSeek Harness 进程内的插件：把 `opencode.ai` 固定到实测最优的 Cloudflare 边缘 IP，并把**链路延迟**与**模型速度**严格分开。适用于 Windows + DSH `0.3.0-rc.2`。原始设计来自 [yueguangwangzuo/opencode-go-boost](https://github.com/yueguangwangzuo/opencode-go-boost)（MIT），详见 [LICENSE](LICENSE)。

## 功能

- **候选与探测**：并行使用当前 pin、有效历史 IP、系统解析和 15 个 Cloudflare 网段；TCP 快筛 → 严格 trace（HTTP 200 + `h=opencode.ai` + `colo` + cf-ray 一致）→ `/robots.txt` warm 采样。候选阶段预算 1.8 s，阶段各 2.6 s，单轮总预算 10 s。
- **评分与切换**：`P50 + 0.35×(P90−P50) + 置信度罚时 + 封顶 colo 先验（≤64 ms）`；EWMA/滑动窗口、最少 3 样本、自动 25%/手动 10%、P90 守卫、2 s 确认；当前 IP 不可达时立即应急切换。
- **健康检查与回滚**：经 pin 的真实 HTTPS `/cdn-cgi/trace`（`remoteAddress == pin`）；首次失败 1.5 s 快速复核，连续失败升级为回滚或重选，指数退避并记录事件。
- **生效诊断**：hook 命中、真实 `remoteAddress` 验证、undici 被动观测、代理/DoH/非 CF 告警；切换后仍走旧 IP 的 keep-alive 连接显示为「部分生效」。
- **模型测速独立**：只在显式 `speed1`/`speed3`/`chainFull` 动作中经 `ctx.llm.stream` 调用，不读取或保存 API key，不参与链路评分。
- **仅影响当前进程**：只修改本进程 Node `dns.lookup`/`dns.promises.lookup` 对 `opencode.ai` 的解析，不写 hosts，停用或卸载后恢复。

## 设置与操作

打开 **设置 → 网络加速**。默认页只显示大字状态、连接速度、自动优化开关、上次检测时间和「一键加速」；诊断内容默认折叠在底部的 **「技术详情（仅供排查）」**，包括候选排名、链路延迟、模型测速、诊断与策略、**验证固定**和阈值编辑。

`edge_ip` 动作：`status`、`test`、`chain`、`chainFull`、`speed1`、`speed3`、`autoOn`、`autoOff`、`clear`、`diagnose`、`config`（`settings` 对象）。

## 配置

阈值保存在 `state.json` 的 `settings` 中，可在设置页或通过 `config` 修改，越界自动钳制。完整键与规则见 [`lib/config.js`](lib/config.js)。

| 键 | 默认 | 说明 |
|---|---|---|
| `autoSwitchMarginPct` / `manualSwitchMarginPct` | 25 / 10 | 自动 / 手动切换阈值（%） |
| `autoMinSamples` / `manualMinSamples` | 3 / 3 | 最小窗口样本数 |
| `confirmDelayMs` | 2000 | 短确认延迟；`0` 关闭确认 |
| `healthFailThreshold` / `healthIntervalMs` / `healthRetryDelayMs` | 2 / 90000 / 1500 | 健康阈值、周期、首次快速复核 |
| `runBudgetMs` | 10000 | 单轮总预算 |
| `staticSamples` / `staticShortlist` | 3 / 5 | 静态采样数 / 短列表长度 |
| `coloPriorCapMs` / `coloPriorStepMs` | 64 / 8 | 近区先验上限 / 步长 |
| `p90Weight` / `uncertaintyPenaltyMs` | 0.35 / 80 | P90 尾部权重 / 置信度罚时 |
| `ewmaAlpha` / `sampleWindow` / `sampleMaxAgeMs` | 0.4 / 9 / 1200000 | EWMA 与滑动窗口 |
| `traceStageBudgetMs` / `staticStageBudgetMs` | 2600 / 2600 | 各阶段预算 |
| `healthBackoffInitialMs` / `healthBackoffMaxMs` | 30000 / 900000 | 健康退避 |
| `healthRollback` / `misSwitchWindowMs` | true / 600000 | 回滚开关 / 窗口 |

## 费用与限制

- 候选探测、健康检查、主动验证和快检不发模型请求；全检仅在点击时发送 1 条约 8 输出 token 的请求；模型测速每轮最多 160 输出 token，3 轮约 ≤480。
- 只覆盖 DSH Host 进程内 Node `dns.lookup` 对 `opencode.ai` 的 IPv4 精确解析；代理、DoH、`dns.resolve*`、自定义 transport/Agent、Electron `net`、IPv6 与其它进程不覆盖，代理只能检测告警不能阻止。
- 默认 provider 可能不经过 `opencode.ai`；已有 keep-alive 连接不会随切换迁移；链路 TTFB 只代表边缘/静态端点，不代表模型后端；3 样本 P90 较粗，短时抖动可能触发额外扫描；回滚要求旧 pin 在窗口内且当前真实可用。
- 仅在 Windows + DSH `0.3.0-rc.2` 验证；设置页有离线 UI 测试守卫，更新后请刷新设置页确认实际效果。

## 测试

```powershell
cd D:\app\dsh-plugin\opencode-edge-boost
npm test                                  # 84 项，无网络
```

## 文件

| 文件 | 作用 |
|---|---|
| `lib/index.js` | Host 插件：状态、编排、切换/健康决策、HTTP 路由、`edge_ip` 工具 |
| `lib/candidates.js`、`lib/stages.js`、`lib/transport.js`、`lib/probe.js` | 候选生成、分阶段探测、严格 trace / 静态校验 |
| `lib/rank.js`、`lib/stats.js`、`lib/policy.js`、`lib/health.js` | 评分统计、切换策略、健康检查与回滚 |
| `lib/diag.js`、`lib/resolver.js`、`lib/chain.js`、`lib/speed.js` | 生效诊断、DNS 钩子、链路与模型测速 |
| `lib/config.js`、`lib/engine.js` | 配置钳制与单轮优选引擎 |
| `client.js`、`locale/*.json` | 中英文设置页与插件管理元数据 |

状态保存在 DSH profile 下：有 `DSH_PROFILE_DIR` 时为 `<profile>/opencode-edge-boost/state.json`，否则为 `~/.dsh/opencode-edge-boost/state.json`。

## License

MIT。原始设计与部分代码版权归 yueguangwangzuo 所有，详见 [LICENSE](LICENSE)。

---

# opencode.ai Edge Boost (English)

A DeepSeek Harness desktop/web plugin that pins `opencode.ai` to the best measured Cloudflare edge IP inside the DSH process and keeps **link latency** separate from **model speed**. Verified on Windows + DSH `0.3.0-rc.2`. Based on [yueguangwangzuo/opencode-go-boost](https://github.com/yueguangwangzuo/opencode-go-boost) (MIT); see [LICENSE](LICENSE).

## Features

- **Candidates and probing**: current pin, valid history, system DNS and 15 Cloudflare ranges in parallel; TCP screen -> strict trace (HTTP 200 + `h=opencode.ai` + `colo` + matching cf-ray) -> warm `/robots.txt` samples. Budgets: 1.8 s candidates, 2.6 s per probe stage, 10 s total.
- **Scoring and switching**: `P50 + 0.35*(P90-P50) + uncertainty penalty + capped colo prior (<=64 ms)`; EWMA/sliding window, min 3 samples, 25% auto / 10% manual margin, P90 guard, 2 s confirmation; emergency switch when the current IP is unreachable.
- **Health and rollback**: real HTTPS `/cdn-cgi/trace` through the pinned IP (`remoteAddress == pin`); 1.5 s quick retry after the first failure, escalation to rollback or re-selection, exponential backoff and persisted events.
- **Effectiveness diagnostics**: hook hits, active `remoteAddress` checks, passive undici observation, proxy/DoH/non-CF warnings; old keep-alive connections are reported as "partially effective".
- **Separate model speed**: only explicit `speed1`/`speed3`/`chainFull` actions call `ctx.llm.stream`; API keys are never read or stored and model data never affects link scores.
- **In-process only**: patches Node `dns.lookup`/`dns.promises.lookup` for `opencode.ai` in the host process; no hosts changes, restored on unload.
## Settings, actions and configuration

Open **Settings -> Network boost**. The default view shows only a large status message, connection speed, the auto-optimization switch, last check time and **Boost now**; diagnostics are collapsed under **Technical details** and include candidate ranking, link latency, model speed, policy/health events, **Verify pin** and threshold editing.

`edge_ip` actions: `status`, `test`, `chain`, `chainFull`, `speed1`, `speed3`, `autoOn`, `autoOff`, `clear`, `diagnose`, `config` (`settings` object).

Thresholds live in `state.json` under `settings`, are editable from Settings or `config`, and are clamped; all keys are in [`lib/config.js`](lib/config.js).

| Key | Default | Meaning |
|---|---|---|
| `autoSwitchMarginPct` / `manualSwitchMarginPct` | 25 / 10 | Auto / manual switch margin (%) |
| `autoMinSamples` / `manualMinSamples` | 3 / 3 | Minimum window samples |
| `confirmDelayMs` | 2000 | Short confirmation delay; `0` disables it |
| `healthFailThreshold` / `healthIntervalMs` / `healthRetryDelayMs` | 2 / 90000 / 1500 | Health threshold, interval, first quick retry |
| `runBudgetMs` | 10000 | Total budget per selection run |
| `staticSamples` / `staticShortlist` | 3 / 5 | Static samples / shortlist size |
| `coloPriorCapMs` / `coloPriorStepMs` | 64 / 8 | Near-colo prior cap / step |
| `p90Weight` / `uncertaintyPenaltyMs` | 0.35 / 80 | P90 tail weight / uncertainty penalty |
| `ewmaAlpha` / `sampleWindow` / `sampleMaxAgeMs` | 0.4 / 9 / 1200000 | EWMA and sliding window |
| `traceStageBudgetMs` / `staticStageBudgetMs` | 2600 / 2600 | Stage budgets |
| `healthBackoffInitialMs` / `healthBackoffMaxMs` | 30000 / 900000 | Health backoff |
| `healthRollback` / `misSwitchWindowMs` | true / 600000 | Rollback toggle / window |
## Costs and limits

- Candidate probing, health checks, active verification and quick link checks send no model requests. Full link check sends one tiny request (~8 output tokens) only on click; model speed uses up to 160 output tokens per round (3 rounds <=480).
- Only Node `dns.lookup` for `opencode.ai` (IPv4, exact host) inside the DSH host process is covered. Proxy, DoH, `dns.resolve*`, custom transports/Agents, Electron `net`, IPv6 and other processes are not covered; proxy use is warned about, not blocked.
- The default provider may not route through `opencode.ai`; existing keep-alive connections are not migrated; link TTFB measures edge/static endpoints, not the model backend; 3-sample P90 is coarse and short blips may trigger an extra scan; rollback requires a healthy previous pin within the window.
- Verified only on Windows + DSH `0.3.0-rc.2`. Offline UI tests cover the settings page; refresh it after updating to confirm the live view.

## Tests and files

```powershell
cd D:\app\dsh-plugin\opencode-edge-boost
npm test                                  # 84 tests, no network
```

Runtime files: `lib/` (host plugin, candidates, probing, ranking, policy, health, diagnostics, DNS hook, link/model speed, config, engine), `client.js` (zh/en settings page), `locale/*.json`, `cordis.patch.yml`, `icon.svg`, `LICENSE`.

State is stored at `<DSH_PROFILE_DIR>/opencode-edge-boost/state.json` when `DSH_PROFILE_DIR` is set, otherwise `~/.dsh/opencode-edge-boost/state.json`.

## License

MIT. Original design and portions of the code copyright (c) 2026 yueguangwangzuo; see [LICENSE](LICENSE).
