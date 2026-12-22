# opencode-edge-boost

**简体中文** · opencode.ai 边缘加速 | [English](#english)

在 DeepSeek Harness 桌面版进程内，把 `opencode.ai` 固定到实测更快的 Cloudflare 边缘 IP。

不做后台自动优选：只有你点「一键加速」，或模型请求失败、内置重试器决定重试时，才会重新探测并切换。只影响当前 DSH 进程内的 Node DNS，不改系统 hosts。

面向 Windows 和 macOS 上的 DeepSeek Harness 桌面版（`engines.dsh: ^0.3.0-rc.2`）。原始设计来自 [yueguangwangzuo/opencode-go-boost](https://github.com/yueguangwangzuo/opencode-go-boost)（MIT），详见 [LICENSE](https://github.com/TranksJ/opencode-edge-boost/blob/main/LICENSE)。

## 目录

- [功能特性](#功能特性)
- [设置页与操作](#设置页与操作)
- [`edge_ip` 工具](#edge_ip-工具)
- [配置](#配置)
- [安装与测试](#安装与测试)
- [兼容与限制](#兼容与限制)
- [文件结构](#文件结构)
- [状态文件与许可](#状态文件与许可)

## 功能特性

- **按需优选**：不跑后台巡检。仅当点击「一键加速」，或模型请求失败、内置重试策略决定重试时重新探测。
  - **一键加速**：按评分选最快的候选；只有明显更快（默认至少快 10%）且有效样本足够（默认 ≥ 3）时才切换，否则保持当前固定。
  - **重试触发**：等内置退避结束后开始，跳过当前 IP，选排名最前的健康备选（trace 与静态端点均通过、样本数达标）并立即切换；当前 IP 不可达时直接选可达候选。
- **多源候选与分层探测**：并行收集当前固定 IP、有效历史 IP、系统解析和 15 个 Cloudflare 网段；依次做 TCP 快筛 → 严格 trace 验证（HTTP 200、`h=opencode.ai`、带 `colo` 且 cf-ray 一致）→ `/robots.txt` warm 采样。默认预算：候选 1.8 s，trace / 静态阶段各 2.6 s，单轮 10 s。
- **综合评分**：`P50 + 0.35 × (P90 − P50) + 置信度罚时 + 封顶的近区 colo 先验（≤ 64 ms）`。评分只使用静态端点采样，模型速度不参与。
- **生效诊断**：通过 DNS hook 命中、主动 `remoteAddress` 验证和 undici 被动观测确认固定是否生效，并提示代理 / DoH / 非 Cloudflare 解析告警。切换后仍走旧 IP 的 keep-alive 连接会显示为「部分生效」，过期后自动恢复为完全生效。
- **底部线路胶囊**：聊天输入框下方、轮次/步数与 token 用量左侧会显示当前请求实际走的地址。有已观测到的远端 IP 时显示 `IP 104.24.153.174`；未固定时显示 `域名 opencode.ai`；已固定但还没有远端证据时显示「线路未确认」；当前模型路由不经过 `opencode.ai` 时显示「未使用加速」。
- **链路与模型测速分离**：`chain` 只测链路（TCP / TLS / 首字节）；`chainFull`、`speed1`、`speed3` 才会经 `ctx.llm.stream` 发模型请求。不读取、不保存 API key。
- **仅影响当前进程**：只修改本进程 Node `dns.lookup` / `dns.promises.lookup` 对 `opencode.ai` 的 IPv4 解析；不写 hosts，停用或卸载后恢复。

## 设置页与操作

打开 **设置 → 网络加速**，页面只有：

- **状态卡**：用一句话说明当前加速状态（如已开启、部分生效、不适用等）。
- **三项指标**：连接速度、重试时优选、上次检测。
- **「一键加速」**：立即重新探测并固定最快边缘 IP。
- **切换日志**（按钮下方）：标题右侧显示当前地址——有固定 IP 时显示当前固定 IP，否则显示域名 `opencode.ai`；每条记录显示时间、动作、线路（`from → to`）和原因。

聊天页输入框下方的状态栏也会显示一个线路胶囊，位置在「几轮几步」和 token 用量左侧。它每 4 秒读取一次状态：展示的是实际观测到的 `remoteAddress`（有 IP 证据时就是 IP；未固定时回退为域名；已固定但尚未观测到远端时显示「线路未确认」），悬停可看到固定 IP 与验证情况。连续两次读取失败后会显示「线路信息不可用」，恢复后自动回到线路显示。这不改动 DSH 的会话记录，也不会写入模型请求日志。

候选排名、链路延迟、模型测速、诊断与策略、阈值编辑、验证固定等高级界面已从设置页移除，需要通过下面的 `edge_ip` 工具使用。

## `edge_ip` 工具

让 Agent 调用 `edge_ip`（例如 `edge_ip(action="status")`）：

| 动作 | 作用 | 发模型请求 |
|---|---|---|
| `status` | 读取当前固定 IP、生效情况、最近决策和候选摘要 | 否 |
| `test` | 重新探测并固定最快边缘 IP（同「一键加速」） | 否 |
| `chain` | 链路快检：TCP / TLS / 首字节，报告实际 `remoteAddress` | 否 |
| `chainFull` | 链路全检，并额外测模型首 token | 是（1 条小请求，约 8 输出 token） |
| `speed1` / `speed3` | 经 `ctx.llm.stream` 测 1 / 3 轮模型速度 | 是（每轮最多 160 输出 token） |
| `diagnose` | 发 1 条静态 `/cdn-cgi/trace`，验证固定是否真正生效 | 否 |
| `config` | 用 `settings` 对象修改可编辑阈值 | 否 |
| `clear` | 清除固定，恢复系统 DNS | 否 |

旧动作 `autoOn` / `autoOff` 仅为兼容保留，不能重新开启后台自动优选。

## 配置

阈值保存在状态文件的 `settings` 中，通过 `edge_ip` 的 `config` 动作或直接编辑状态文件修改；越界值会被自动钳制。完整键、默认值与范围见 [`lib/config.js`](https://github.com/TranksJ/opencode-edge-boost/blob/main/lib/config.js)。

| 键 | 默认 | 说明 |
|---|---|---|
| `manualSwitchMarginPct` | `10` | 手动「一键加速」切换阈值（新 IP 至少快 %） |
| `manualMinSamples` | `3` | 手动 / 重试切换的最小样本数 |
| `runBudgetMs` | `10000` | 单轮优选总预算（ms） |
| `traceTimeoutMs` | `3000` | 单条 trace 请求超时（ms） |
| `staticSamples` / `staticShortlist` | `3` / `5` | 静态采样数 / 短列表长度 |
| `traceStageBudgetMs` / `staticStageBudgetMs` | `2600` / `2600` | trace / 静态阶段预算（ms） |
| `p90Weight` / `uncertaintyPenaltyMs` | `0.35` / `80` | P90 尾部权重 / 置信度罚时（ms） |
| `coloPriorCapMs` / `coloPriorStepMs` | `64` / `8` | 近区 colo 先验上限 / 步长（ms） |
| `ewmaAlpha` / `sampleWindow` / `sampleMaxAgeMs` | `0.4` / `9` / `1200000` | EWMA 平滑系数 / 滑动窗口 / 样本有效期（ms） |
| `autoSwitchMarginPct` / `autoMinSamples` / `confirmDelayMs` | — | 旧版自动优选参数，仅为兼容保留，不再生效 |

## 安装与测试

- **环境**：Windows 或 macOS 上的 DeepSeek Harness 桌面版（`engines.dsh: ^0.3.0-rc.2`）。
- **安装**：在 DSH 的「插件」页添加本地插件并选择本目录；或让 Agent 用 `plugin_manager` 的 `install_bundle` 安装本目录。
- **离线测试**：`node --test test/*.test.mjs`（或 `npm test`），不需要联网。

## 兼容与限制

- 候选探测、主动验证、`diagnose` 和 `chain` 快检不发模型请求；`chainFull` 仅在调用时发 1 条约 8 输出 token 的请求；`speed1` / `speed3` 每轮最多 160 输出 token，3 轮约 ≤ 480。
- 只覆盖 DSH Host 进程内 Node `dns.lookup` 对 `opencode.ai` 的 IPv4 精确解析。代理、DoH、`dns.resolve*`、自定义 transport / Agent、Electron `net`、IPv6 和其他进程不覆盖；能检测并提示代理，但不会阻止。
- 默认 provider 可能不经过 `opencode.ai`；已建立的 keep-alive 连接不会随切换迁移；链路 TTFB 只代表边缘 / 静态端点，不代表模型后端；3 样本 P90 较粗。
- 重试触发的优选要等内置退避结束后才运行，会增加一轮优选的耗时（默认预算 10 s）。
- 面向 Windows 和 macOS 上的 DeepSeek Harness 桌面版。离线 UI 测试覆盖设置页，更新后请刷新设置页确认效果。

## 文件结构

| 路径 | 作用 |
|---|---|
| `lib/index.js` | Host 入口：状态、编排、切换决策、HTTP 路由、`edge_ip` 工具 |
| `lib/candidates.js`、`lib/stages.js`、`lib/transport.js`、`lib/probe.js` | 候选生成、分阶段探测、严格 trace / 静态校验 |
| `lib/rank.js`、`lib/stats.js`、`lib/policy.js` | 评分统计、切换策略（重试 / 手动） |
| `lib/diag.js`、`lib/resolver.js`、`lib/chain.js`、`lib/speed.js` | 生效诊断、DNS 钩子、链路与模型测速 |
| `lib/config.js`、`lib/engine.js` | 配置钳制与单轮优选引擎 |
| `client.js`、`locale/*.json` | 中英文设置页与插件元数据 |
| `test/*.test.mjs` | Node 内置测试运行器的离线测试 |
| `cordis.patch.yml`、`package.json`、`icon.svg`、`LICENSE` | 插件清单、资源与许可 |

## 状态文件与许可

状态保存在 `<DSH_PROFILE_DIR>/opencode-edge-boost/state.json`；未设置 `DSH_PROFILE_DIR` 时为 `~/.dsh/opencode-edge-boost/state.json`。

MIT。原始设计与部分代码版权归 yueguangwangzuo 所有，详见 [LICENSE](https://github.com/TranksJ/opencode-edge-boost/blob/main/LICENSE)。

---

# English

opencode.ai Edge Boost (opencode-edge-boost)

[简体中文](#opencode-edge-boost) | **English**

A DeepSeek Harness desktop plugin that pins `opencode.ai` to a faster, measured Cloudflare edge IP inside the DSH process.

No background auto-selection runs: the plugin re-probes and switches only when you click **Boost now**, or after a model request fails and the built-in retry policy decides to retry. It only changes Node DNS inside the current DSH process and never edits the system hosts file.

Works on DeepSeek Harness Desktop for Windows and macOS (`engines.dsh: ^0.3.0-rc.2`). Based on [yueguangwangzuo/opencode-go-boost](https://github.com/yueguangwangzuo/opencode-go-boost) (MIT); see [LICENSE](https://github.com/TranksJ/opencode-edge-boost/blob/main/LICENSE).

## Contents

- [Features](#features)
- [Settings page](#settings-page)
- [The edge_ip tool](#the-edge_ip-tool)
- [Configuration](#configuration)
- [Install and test](#install-and-test)
- [Limits and compatibility](#limits-and-compatibility)
- [Project layout](#project-layout)
- [State file and license](#state-file-and-license)

## Features

- **On-demand selection**: no background polling. Selection runs only when you click **Boost now**, or when a model request fails and the built-in retry policy decides to retry.
  - **Boost now** picks the fastest candidate by the score below and switches only when it is clearly faster (manual margin, 10% by default) with enough valid samples (at least 3 by default); otherwise it keeps the current pin.
  - **Retry-triggered selection** starts after the built-in backoff, skips the current IP, picks the top healthy alternative (trace and static endpoint both pass, enough samples) and switches immediately; if the current IP is unreachable, it switches to the best reachable candidate.
- **Candidate discovery and staged probing**: current pin, valid history, system DNS and 15 Cloudflare ranges in parallel; TCP screen → strict trace (HTTP 200, `h=opencode.ai`, `colo` present, matching cf-ray) → warm `/robots.txt` samples. Default budgets: 1.8 s for candidates, 2.6 s for each of trace and static stages, 10 s per run.
- **Scoring**: `P50 + 0.35 × (P90 − P50) + uncertainty penalty + capped near-colo prior (≤ 64 ms)`. Only static-endpoint samples are scored; model speed is never an input.
- **Effectiveness checks**: DNS hook hits, active `remoteAddress` verification and passive undici observation confirm whether the pin is really in effect, with warnings for proxy / DoH / non-Cloudflare resolution. After a switch, old keep-alive connections still using the previous IP show as "partially effective" and settle to fully effective once they disappear.
- **Composer footer route pill**: below the chat composer, to the left of turns/steps and token usage, a compact pill shows the address actually used: `IP 104.24.153.174` once a remote IP has been observed, `Domain opencode.ai` when unpinned, "Route unconfirmed" when pinned before any remote evidence, and "Boost not used" when the current model route does not go through `opencode.ai`.
- **Link and model speed kept apart**: `chain` measures the link only (TCP / TLS / first byte); only `chainFull`, `speed1` and `speed3` send model requests through `ctx.llm.stream`. API keys are never read or stored.
- **Current process only**: patches Node `dns.lookup` / `dns.promises.lookup` for IPv4 `opencode.ai` only; no hosts changes, restored on unload.

## Settings page

Open **Settings → Network boost**. The page contains only:

- **Status card**: one sentence summarizing the current boost state (active, partially effective, not applicable, and so on).
- **Three stats**: Connection speed, Boost on retry, Last check.
- **Boost now**: re-probe and pin the fastest edge IP immediately.
- **Switch log** (below the button): the right side of the heading shows the current address — the current fixed IP when a pin exists, otherwise the domain `opencode.ai`; each entry shows time, action, route (`from → to`) and reason.

The chat composer footer also carries a route pill to the left of the turns/steps and token-usage stats. It polls the state endpoint every 4 seconds and shows the observed `remoteAddress` when there is IP evidence, the hostname when unpinned, or "Route unconfirmed" while a pin has no remote evidence yet; hover reveals the pinned IP and verification state. After two consecutive read failures it says "Route info unavailable" and recovers automatically. It does not alter DSH session records or write to a model-request log.

Candidate ranking, link latency, model speed, diagnostics & policy, threshold editing and pin verification are no longer part of the settings page; use the `edge_ip` tool below instead.

## The edge_ip tool

Ask the Agent to call `edge_ip` (for example `edge_ip(action="status")`):

| Action | What it does | Model request? |
|---|---|---|
| `status` | Read the current fixed IP, effectiveness, recent decisions and candidate summary | No |
| `test` | Re-probe and pin the fastest edge IP (same as **Boost now**) | No |
| `chain` | Quick link check: TCP / TLS / first byte, reports actual `remoteAddress` | No |
| `chainFull` | Full link check plus a model first-token check | Yes (one tiny request, ~8 output tokens) |
| `speed1` / `speed3` | Model speed test for 1 / 3 rounds via `ctx.llm.stream` | Yes (≤ 160 output tokens per round) |
| `diagnose` | Send one static `/cdn-cgi/trace` request to verify the pin | No |
| `config` | Update editable thresholds with a `settings` object | No |
| `clear` | Clear the pin and restore system DNS | No |

Legacy `autoOn` / `autoOff` actions remain only for compatibility and cannot re-enable background auto-selection.

## Configuration

Thresholds live in the state file under `settings`; change them with the `edge_ip` `config` action or by editing the state file directly. Out-of-range values are clamped. All keys, defaults and ranges are in [`lib/config.js`](https://github.com/TranksJ/opencode-edge-boost/blob/main/lib/config.js).

| Key | Default | Meaning |
|---|---|---|
| `manualSwitchMarginPct` | `10` | Manual **Boost now** switch margin (new IP must be at least this much faster, %) |
| `manualMinSamples` | `3` | Minimum samples for manual / retry switching |
| `runBudgetMs` | `10000` | Total budget per selection run (ms) |
| `traceTimeoutMs` | `3000` | Per-request trace timeout (ms) |
| `staticSamples` / `staticShortlist` | `3` / `5` | Static samples / shortlist size |
| `traceStageBudgetMs` / `staticStageBudgetMs` | `2600` / `2600` | Trace / static stage budget (ms) |
| `p90Weight` / `uncertaintyPenaltyMs` | `0.35` / `80` | P90 tail weight / uncertainty penalty (ms) |
| `coloPriorCapMs` / `coloPriorStepMs` | `64` / `8` | Near-colo prior cap / step (ms) |
| `ewmaAlpha` / `sampleWindow` / `sampleMaxAgeMs` | `0.4` / `9` / `1200000` | EWMA smoothing / sliding window / sample max age (ms) |
| `autoSwitchMarginPct` / `autoMinSamples` / `confirmDelayMs` | — | Legacy automatic-optimization settings, kept for compatibility only; no longer active |

## Install and test

- **Requirements**: DeepSeek Harness Desktop on Windows or macOS (`engines.dsh: ^0.3.0-rc.2`).
- **Install**: add this local directory from the DSH **Plugins** page, or let the Agent install it with the `plugin_manager` `install_bundle` action.
- **Offline tests**: `node --test test/*.test.mjs` (or `npm test`); no network access is needed.

## Limits and compatibility

- Candidate probing, active verification, `diagnose` and `chain` quick checks send no model requests. `chainFull` sends one tiny request (~8 output tokens) only when called; `speed1` / `speed3` send at most 160 output tokens per round, about 480 for three rounds.
- Only Node `dns.lookup` for IPv4 exact host `opencode.ai` inside the DSH host process is covered. Proxies, DoH, `dns.resolve*`, custom transports / Agents, Electron `net`, IPv6 and other processes are not covered; proxy use is detected and reported, but not blocked.
- The default provider may not route through `opencode.ai`; existing keep-alive connections do not migrate on a switch; link TTFB measures edge / static endpoints, not the model backend; a 3-sample P90 is coarse.
- Retry-triggered selection starts only after the built-in backoff and adds one selection pass (default budget 10 s).
- Targets DeepSeek Harness Desktop on Windows and macOS. Offline UI tests cover the settings page; refresh it after updating to confirm the live view.

## Project layout

| Path | Purpose |
|---|---|
| `lib/index.js` | Host entry: state, orchestration, switch decisions, HTTP routes, `edge_ip` tool |
| `lib/candidates.js`, `lib/stages.js`, `lib/transport.js`, `lib/probe.js` | Candidate discovery, staged probing, strict trace / static validation |
| `lib/rank.js`, `lib/stats.js`, `lib/policy.js` | Scoring, statistics, switch policy (retry / manual) |
| `lib/diag.js`, `lib/resolver.js`, `lib/chain.js`, `lib/speed.js` | Effectiveness diagnostics, DNS hook, link and model speed tests |
| `lib/config.js`, `lib/engine.js` | Config clamping and the single-run selection engine |
| `client.js`, `locale/*.json` | Chinese / English settings page and plugin metadata |
| `test/*.test.mjs` | Offline tests for Node's built-in test runner |
| `cordis.patch.yml`, `package.json`, `icon.svg`, `LICENSE` | Plugin manifest, assets and license |

## State file and license

State is stored at `<DSH_PROFILE_DIR>/opencode-edge-boost/state.json`, or `~/.dsh/opencode-edge-boost/state.json` when `DSH_PROFILE_DIR` is not set.

MIT. Original design and portions of the code copyright (c) 2026 yueguangwangzuo; see [LICENSE](https://github.com/TranksJ/opencode-edge-boost/blob/main/LICENSE).
