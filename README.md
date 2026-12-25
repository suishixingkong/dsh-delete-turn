# dsh-delete-turn

**DeepSeek Harness 的「统计页步骤删除」插件。** 在会话的官方 **统计** 页签里，对每一步给出删除按钮与勾选框：单步删除，或多选几步一次删除。删除经官方 surface-replace 契约追加替换事件，把该步的 `assistant/message` 与它请求的全部 `tool/result` 一并移出模型上下文；原始会话日志仍然只追加、不改写。

**对话页保留原有单步删除与标题栏多选。** 从 0.5.1 起，对话页恢复原有「删除这一步」入口：思考卡、工具调用卡（以及尚未拿到最终 `messageId` 的助手步骤卡）上仍可单步删除；Session 标题栏右上角也恢复多选开关，开启后用户消息、注入上下文、步骤、回复与 turn 尾部等可多选行都会出现勾选框，可一次批量删除。消息/整轮/回复的单个删除按钮仍不显示（这些行只在多选模式下以勾选框参与），旧版「按钮落点选择器」设置已移除；对话里已经删掉的行仍会折叠隐藏。

[中文](#中文) · [English](#english)

---

## 中文

### 为什么改成统计页

官方统计页（`@deepseek-ai/dsh-experimental-client-ui-stats`，DSH 桌面版 0.3.0 随「开发者工具」组合默认挂载）已经按轮次和步骤列出每一步的上下文、输出、缓存命中、首 token、模型/工具用时与总用时。要判断「删哪一步」，这里比对话页的信息更直接；因此主要删除入口（单步 + 多选）放在统计页，同时保留对话页原有的单步删除。

### 功能

- **统计页每步单删** —— 每个可删除步骤行的首列有一个垃圾桶按钮；确认后该步的 `assistant/message` 与它请求的全部 `tool/result` 合成一个连续窗口被替换，同回合其它步骤原样保留。
- **统计页多选批量删** —— 每个可删除步骤行首列还有一个勾选框，**不需要先进入任何模式**：勾第一项就出现底部浮条（「已选 N 项 / 取消 / 删除选中」）。一次请求提交全部目标，宿主把相邻窗口融合成一条替换；任何一步校验失败则整批不落。
- **已删除状态持久化** —— 删除后统计页对应行变成「已删除」徽标，不再显示删除/勾选入口；刷新、重启、换标签页后从日志里的替换事件重建。已删除行仍然保留，因为统计页的数字是历史用量。
- **模型上下文级删除** —— 追加一条官方 `surfaceOp: { op: 'replace', startSeq, endSeq }` 替换事件，并紧随一条带影子价格的 `compaction/prune`；被遮蔽内容不再进入 `deriveMessages()`，上下文计量也会相应下降。
- **日志即台账** —— 隐藏与已删除状态只从日志里的替换事件推导（替换事件的 source 标记为本插件），不依赖 localStorage，不与官方 `/compact` 或兄弟插件的替换混淆。
- **对话页恢复原有单步删除与标题栏多选** —— 思考卡、工具调用卡（以及尚无最终 `messageId` 的助手步骤卡）上恢复「删除这一步」垃圾桶按钮，点击仍只删这一步的助手消息与工具结果。Session 标题栏恢复多选开关：开启后用户消息、注入上下文、步骤、回复/尾部等可多选行出现勾选框，底部浮条「已选 N 项 / 取消 / 删除选中」可一次批量删除（消息、步骤、回复目标可混合）。仍不注册 `conversation.chat.assistant-actions`、`conversation.chat.user-actions` 槽；用户消息/整轮/回复的单个删除按钮与队列撤回入口保持下线。已删除的转录行仍会折叠退场。
- **原生视觉与双语** —— 复用官方 primitives 的 Modal / Button 与主题 token；中英文案随系统语言切换。
- **安全边界** —— 只接受回环地址且 Host 为本机的请求；目标必须是当前表面节点、不能碰系统提示词头；回合进行中删除仍会先走官方 `sessionController.cancel` 停住当前生成再继续（与旧版相同）；已删除目标给出稳定原因码。

### 要求

- 兼容宿主：DeepSeek Harness **0.3.0 及以上**（profile `desktop`，含官方统计页；本次实测运行环境为 0.3.0-rc.3）。
- 需要在 profile 中挂载 `@deepseek-ai/dsh-experimental-client-ui-stats`（桌面版随 `@deepseek-ai/dsh-experimental-inspector-profile` 默认挂载；没有统计页的 profile 上本插件不提供任何界面）。
- 插件不修改官方 `app.asar`，不写私有事件类型。

### 安装与更新

```sh
# npm（需要宿主 profile 已有统计页；desktop profile 默认有）
dsh plugin --profile desktop add dsh-delete-turn

# 本地开发
dsh plugin --profile desktop add link:/path/to/dsh-delete-turn
```

安装或更新后必须**完全重启 DSH 进程**（宿主侧插件树只在启动时读取）；浏览器端 bundle 由宿主按请求动态 serve，重启后硬刷新页面即可。

### 使用

1. 打开任意有内容的会话，切到 **统计** 页签，展开相应轮次。
2. 每一步行的首列有 **垃圾桶**（删这一步）和 **勾选框**（加入多选）。
3. 单删：点垃圾桶 → 确认「删除这一步？」→ 该行变为「已删除」。
4. 多选：勾选任意多个可删除步骤 → 右下浮条显示已选数量 → 点「删除选中」→ 确认「删除选中的内容？」→ 整批落地，所有选中行变为「已删除」。
5. 切回 **对话** 页签：思考卡/工具卡上原有的「删除这一步」可用（单步删除）；Session 标题栏右上角也恢复多选入口，开启后各可多选行出现勾选框，配合底部浮条批量删除；用户消息、助手最终回复与 turn 尾部没有单删按钮。刚刚删掉的内容如果还有对应的转录行，会被隐藏。
6. 已删除的步骤不会再次提供入口。官方 `/compact` 已经移出上下文的内容也不会提供入口（原因见限制）。

### 工作原理

```
统计页步骤行（官方 DOM）
  ├─ 轮次行：tr[data-turn="N"]，给出轮号
  └─ 步骤行：紧随其后的 tr，类名词元带 stepRow，
             首列本地化文本「第 N 步 / Step N / ...」给出步骤号
  → 首列 td 内注入：删除按钮 + 勾选框 + 已删除徽标
  → 点击删除 / 勾选删除选中
  → POST /dsh-delete-turn/delete { sessionId, mode: 'step', turn, step }
     或 { sessionId, targets: [{ mode:'step', turn, step }, ...] }

宿主：
  sessionQuery.readSession() 读完整日志（live 优先）
  surfaceOf() → 当前表面节点
  resolveTargetSeq(mode='step', turn, step)
    → 该步骤当前表面上最后一个 assistant/message 或 tool/result
  planRange 原有 step 分支
    → 收集同 (turn, step) 的全部存活 assistant/message 与 tool/result
    → 形成连续 replace 窗口（工具配对不悬空）
  planBatch 对 targets 去重（key 含 step）并融合相邻窗口
  写入：compaction/prune（影子价格）+ 无 turn 载体（replace + sourceEventSeqs）
  等待 session/flush 持久化检查点
  → { hidden: [{ seq, mode }, ...] }

GET /dsh-delete-turn/state：
  hidden        本插件遮蔽的全部 seq（含 replacement）
  stepStates    [{ turn, step, state: 'deletable' | 'deleted', seqs }]
                由 stepStatesOf(events, surfaceNodes, hidden) 生成
  surface / turnSeqs / replyTurns / edits / markerTurns 等旧字段保留
客户端：
  解析 stepStates → applyStatsDom 给步骤行打状态
  删除响应里的 hidden.seqs 立刻折回 stepStates（不必等下一次 /state）
  多选保存在 controller 内存，统计页勾选与标题栏多选共用；切换标签页保留，取消/标题栏开关/批量完成后清空
```

设计要点：

- **统计页做单步 + 多选；对话页保留原有单步删除与标题栏多选**：插件注册三个槽——`conversation.input.overlay`（确认弹窗与多选浮条，默认不渲染任何可见内容）、`conversation.session.header.utilities`（标题栏多选开关）和 `plugins.bundle.config`（设置卡）。对话页通过 DOM 增强恢复思考卡/工具卡上的「删除这一步」；其余可多选行（用户消息、注入上下文、回复/尾部等）使用 badge-only 宿主，只在多选模式显示勾选框，不显示单删按钮。仍不注册聊天操作槽。
- **步骤身份 = `(turn, step)`**：官方统计页的步骤行没有 `data-seq`；宿主按同一对编号解析，和统计页折叠事件用的是同一份 `(turn, step)` 坐标。`stepStates` 的 `seqs` 是该步当前存活（或已遮蔽）的 `assistant/message` + `tool/result` seq，用于把删除响应映射回统计行。
- **对官方 DOM 的最小依赖**：识别 `tr[data-turn]` 的轮次行和类名词元含 `stepRow` 的步骤行；步骤号先按 8 种 shipped 语言（中/英/日/西/法/葡/德/俄）的本地化标签解析，类名被完全哈希掉时仍可靠；遇到未知语言且无类名时不会硬猜，宁可不注入。所有写入都先比较再写，空闲 pass 不产生 DOM 写入。
- **统计页勾选常驻，对话页由标题栏开关控制多选**：统计页每个可删除步骤行常驻勾选框，勾第一项就出现浮条；对话页通过 Session 标题栏右上角的多选开关进入模式，各可多选行才出现勾选框；取消、再次点击标题栏或批量完成后退出并清空。浮条是 session 级的，两个标签页共享已选项。
- **为什么载体是 turn-less 的零宽空格 user 消息**：开合成 turn 会损坏日志（旧版 README 记录的真实故障）；载体退回 turn-less，使用 DeepSeek 适配器时可为空内容，其余适配器使用单个零宽空格，内容从不含可读标记。
- **计量与载体原子提交**：支持批量 append 的宿主上一次 `Session.append([...])` 写入 `compaction/prune` 与载体；任何一条被拒都在写日志前抛出，避免悬挂的影子价格 claim。老宿主退回只写载体。
- **多选仍是一次请求、全有或全无**：所有窗口在写第一笔前一起校验；只有两次 append 之间日志被别处改动的极端情况才可能返回 `partial`，此时界面重读状态显示真实结果。已删除/压缩/不存在 stepStates 的步骤不显示入口（「广告即承诺」）。

### 已知限制

- **统计数字不重算**：官方统计页按原始事件窗口展示历史开销；删除步骤后本插件只给对应行加「已删除」徽标并禁用入口，**不会**改写官方统计数字、合计行或耗时条。这些数字仍然包含已删除步骤，反映的是历史用量。
- **对话页的隐藏依赖 Chat 快照**：刚刚删除后，当前转录里属于该步骤的行会折叠；若宿主以后改变转录 DOM 契约，隐藏可能失效（页面其它部分不受影响，删除本身已经在模型上下文生效）。
- **官方 `/compact` 已移出上下文的内容不提供入口**：它既不在当前表面、也不在本插件台账里，统计页行保持原样但不显示删除按钮。
- **没有每步入口的行**：用户消息、提示词、非步骤事件行、压缩行、失败通知等不提供单步删除；对话页的思考卡/工具卡保留「删除这一步」，其余可多选行（用户消息、注入上下文、回复/尾部等）只在标题栏多选模式下出现勾选框参与批量删除；消息/整轮/回复的单个删除按钮与队列撤回入口仍下线（宿主旧 API 模式仍在，用于兼容既有日志与内部调用）。
- **步骤行必须是可删除的**：只拥有 `assistant/message` / `tool/result` 表面内容的步骤才会被广告；只含 `step/start` 与失败尝试、没有提交助手消息/工具结果的步骤没有入口。
- **进行中的回合**：删除会先停止当前生成（官方 `sessionController.cancel`，保留队列），与旧版一致；压缩没有停止语义，仍会拒绝。
- **依赖官方统计页 DOM**：针对 DSH 0.3.0 的统计表结构实现（`tr[data-turn]`、`stepRow` 类词元、本地化步骤标签）。如果官方改版改变了这些结构，需要更新 `statsStepRows`/`statsStepNumberOf`；插件不会因此修改官方代码。
- **必须完全重启 DSH**：安装/更新后宿主侧逻辑只在启动时读取；仅刷新浏览器不够。

### 验证

```sh
cd dsh-delete-turn
npm test
```

- 当前 `npm test`：**82 例全部通过**（逻辑 28、宿主路由 28、真实校验器契约 4、宿主时序 6、客户端 16）。
- 新增宿主测试：`mode:'step'` 按 `(turn, step)` 解析；批量里同回合两步不被去重、相邻窗口融合；`/state.stepStates` 广告 `deletable`/`deleted` 与 `seqs`；删除后状态持久；空会话。
- 新增客户端测试：标题栏多选入口恢复并可与消息/步骤/回复混合批量删除；聊天操作槽仍不注册；对话页工具卡与思考卡恢复「删除这一步」并指向单步 seq，用户消息/最终回复/整轮行只有 badge-only 勾选框宿主、无单删按钮；旧版遗留节点在 dispose 时清扫；统计页步骤行识别（真实编译类名 + 哈希兜底）；单删确认、强制确认、多选去重键与批量序列化、已删除徽标、多选状态跨标签页保留、空闲 pass 零写入、宿主被 React 移走后补回。
- 真实浏览器端到端（独立 DSH web 实例，实测环境 0.3.0-rc.3 + 真实会话副本）：统计页展开 7 步 → 单删第 1 步（`surfaceOp replace 18..25`）→ 该行变「已删除」；再勾选第 2、3 步 → 浮条「已选 2 项」→ 确认后一次批量写入 `replace 28..40`（两步融合）→ 两行变「已删除」；刷新后状态保持。0.5.1 在对话页展开工具详情后可见「删除这一步」按钮；确认后日志追加 `compaction/prune` 与 `replace 50..55`（`sourceEventSeqs [50,54,55]`），相关转录行隐藏。标题栏多选实测：顶部「多选删除」按钮点击后变为「取消」，21 个可多选行出现可见勾选框、底部浮条出现「已选 0项 / 取消 / 删除选中（禁用）」；勾选一条用户消息后变为「已选 1项」且「删除选中」可用；再次点击标题栏开关回到无勾选状态。页面没有消息/整轮/回复的单个删除按钮或队列撤回入口。

### 兼容性

- 兼容：DSH **0.3.0 及以上**；本次在 DSH 桌面版 0.3.0-rc.3 实测（Chromium/Edge，Windows；官方统计页挂载在 desktop profile）。
- 宿主侧零运行时依赖，所有服务经 cordis ctx 解析；缺少 `sessionQuery` 时回退到 live 会话快照。
- 会话格式 v3 / v4 均可读：隐藏台账同时识别 `{kind:'plugin', plugin:'dsh-delete-turn'}` 与 `{kind:'plugin:dsh-delete-turn'}`。
- 不修改 DSH 官方源码，不写任何私有事件类型。

### 许可证与版权声明

- **原始项目**：Copyright (c) 2026 DDDMUC，沿用 MIT License，见 [LICENSE](./LICENSE)。原始版权与许可声明保持不变。
- **本仓库后续修改**：自上游 v0.4.5（commit `1822e41`）起的修改（包括宿主 `turn+step` 步骤删除、统计页单步/多选删除、对话页还原、相关测试与文档），Copyright (c) 2026 suishixingkong，追加 **MIT + No Capture License（MITNC-1.1）**，见 [LICENSE-MITNC-1.1](./LICENSE-MITNC-1.1) 与 [NOTICE](./NOTICE)。该许可为源码可用许可（非 OSI 开源），对 Excluded Party 保留全部权利，详见许可正文。

---

## English

### Why the Statistics tab

DSH's desktop app already ships an official **Statistics** view (`@deepseek-ai/dsh-experimental-client-ui-stats`, mounted by default through the inspector bundle in DSH 0.3.0). It lists every step of a turn with its context size, output, cache hit rate, time-to-first-token, model/tool time and total wall time — exactly the information needed to decide *which step* to remove. This plugin makes the Statistics tab the main surface for step deletion (single + multi-select) while keeping the conversation tab's original per-step delete.

### Features

- **Per-step delete on the Statistics tab** — every deletable step row gets a trash button in its first cell. Confirming removes that step's `assistant/message` together with every `tool/result` it requested as one contiguous surface-replace window; other steps in the turn stay.
- **Multi-select on the Statistics tab** — every deletable step row also carries a checkbox with **no separate selection mode**: ticking the first item opens the floating bar (“Selected N / Cancel / Delete selected”). One request carries every target; the host fuses adjacent windows, and any refusal cancels the whole batch.
- **Persistent deleted state** — after deletion the row shows a “Deleted” badge and offers no further controls; refresh/restart/other tabs rebuild it from the append-only log. Deleted rows remain visible because the Statistics view reports historical usage.
- **Context-level removal** — appends the official `surfaceOp: { op: 'replace', startSeq, endSeq }` plus an adjacent shadow-price `compaction/prune`, so shadowed content stops reaching `deriveMessages()` and the context meter drops accordingly.
- **The log is the ledger** — hidden/deleted state is derived solely from this plugin's replacement events; no localStorage sidecar, no confusion with official `/compact` or sibling plugins.
- **Conversation tab keeps its original per-step delete and header multi-select** — since 0.5.1 reasoning cards and tool-call cards (and pending assistant-step cards without a final `messageId`) again carry the original “Delete this step” trash button, deleting only that step's assistant message and tool results. The Session-header multi-select toggle is restored too: turning it on reveals checkboxes on every multi-selectable row (user messages, injected context, steps, replies, turn tails) and the floating bar (“Selected N / Cancel / Delete selected”) deletes the mixed batch in one request. The chat action slots (`conversation.chat.assistant-actions`, `conversation.chat.user-actions`) remain unregistered; single-row user-message/turn/reply buttons and the queue-recall entry stay removed. Already-deleted transcript rows still collapse away.
- **Native look and bilingual copy** — official Modal / Button primitives and theme tokens; Chinese/English dictionaries follow the system locale.
- **Safety boundary** — loopback-only routes; targets must be live surface nodes; the system prompt head is protected; a running turn is stopped via the official `sessionController.cancel` first (same as before); already-deleted targets return stable machine codes.

### Requirements

- Compatible host: DeepSeek Harness **0.3.0 and later** (`desktop` profile with the official Statistics tab present; the local test environment was 0.3.0-rc.3).
- The profile must mount `@deepseek-ai/dsh-experimental-client-ui-stats` (the desktop profile does, via `@deepseek-ai/dsh-experimental-inspector-profile`). Without a Statistics tab there is no UI.
- No official `app.asar` modification; no private event types.

### Install / update

```sh
# npm (desktop profile already mounts the statistics view)
dsh plugin --profile desktop add dsh-delete-turn

# local development
dsh plugin --profile desktop add link:/path/to/dsh-delete-turn
```

Then **fully restart DSH** (the host plugin tree loads at startup only). The browser bundle is served on request; hard-refresh after the restart.

### Usage

1. Open a non-empty session and switch to the **Statistics** tab; expand the turn you care about.
2. Each step row's first cell shows a **trash** button (delete this step) and a **checkbox** (add to multi-select).
3. Single delete: click the trash → confirm “Delete this step?” → the row turns into “Deleted”.
4. Multi-select: tick any number of deletable steps → the floating bar shows the count → click “Delete selected” → confirm “Delete the selected items?” → the whole batch lands and every selected row turns into “Deleted”.
5. Switch back to the **Conversation** tab: the original “Delete this step” trash action is available on reasoning and tool cards; the Session-header multi-select toggle is back in the top-right corner, showing checkboxes on multi-selectable rows for one mixed batch delete; user messages, final assistant answers and turn tails carry no single-delete buttons. Transcript rows for content just removed are hidden if still present.
6. A deleted step never offers controls again. Content already removed by official `/compact` offers none either (see limitations).

### How it works

```
Statistics step row (official DOM)
  ├─ turn row: tr[data-turn="N"] → turn number
  └─ step row: the following tr with a class token containing stepRow;
               first-cell localized label (“Step N / 第 N 步 / …”) → step number
  → inject into the first td: trash button + checkbox + deleted badge
  → click trash / tick + Delete selected
  → POST /dsh-delete-turn/delete { sessionId, mode:'step', turn, step }
     or { sessionId, targets:[{ mode:'step', turn, step }, ...] }

Host:
  sessionQuery.readSession() reads the full log (live preferred)
  surfaceOf() → current surface nodes
  resolveTargetSeq(mode='step', turn, step)
    → last live assistant/message or tool/result of that step on the surface
  existing step branch of planRange
    → gather every live assistant/message + tool/result of that (turn, step)
    → one contiguous replace window (tool pairs never dangle)
  planBatch dedupe key includes step; adjacent windows fuse
  append: compaction/prune (shadow price) + turn-less carrier (replace + sourceEventSeqs)
  await session/flush durability checkpoint
  → { hidden:[{ seq, mode }, ...] }

GET /dsh-delete-turn/state:
  hidden        every seq shadowed by this plugin (with replacement)
  stepStates    [{ turn, step, state:'deletable'|'deleted', seqs }]
                produced by stepStatesOf(events, surfaceNodes, hidden)
  surface / turnSeqs / replyTurns / edits / markerTurns (legacy fields kept)
Browser:
  parses stepStates → applyStatsDom sets each row's state
  folds hidden.seqs from delete responses straight back into stepStates
  selection lives in the controller, shared by Statistics ticks and the header mode; it survives tab switches and clears on cancel/toggle/batch completion
```

Design notes:

- **Statistics does single + multi-delete; the conversation tab keeps its original single-step delete and header multi-select**: the plugin registers three slots — `conversation.input.overlay` (confirmation dialog and batch bar; renders nothing visible by default), `conversation.session.header.utilities` (the multi-select toggle) and `plugins.bundle.config` (settings card). The conversation tab restores “Delete this step” on reasoning/tool cards via DOM enhancement; every other multi-selectable row (user messages, injected context, replies, turn tails) uses a badge-only host whose checkbox appears only while the multi-select mode is on and which never shows a single-delete button. No chat action slots are registered.
- **Step identity = `(turn, step)`**: official step rows carry no data-seq; the host resolves the same pair and the statistics fold uses that same coordinate. `stepStates.seqs` names the step's live (or already shadowed) `assistant/message` + `tool/result` seqs so a delete response maps back to a row.
- **Minimal reliance on official DOM**: turn rows are `tr[data-turn]`; step rows are the following `tr`s whose class tokens contain `stepRow`. The step number is read from localized labels in all 8 shipped languages, with a class-token-first order; unknown languages without that token are skipped rather than guessed. Every write is compare-before-write so an idle pass writes nothing.
- **Statistics ticks are always available; the conversation tab uses the header toggle**: checkboxes are always present on deletable Statistics steps and the first tick opens the bar; on the conversation tab the Session-header toggle reveals checkboxes on multi-selectable rows; cancel, a second click on the toggle, or a landed batch exits and clears the selection. The bar is session-scoped and shares marks across both tabs.
- **Why a turn-less zero-width user carrier**: opening a synthetic turn corrupts the log (a production failure documented by earlier versions). The carrier stays turn-less; content is empty for DeepSeek adapters that prove empty user content is dropped, otherwise a single zero-width space, never a readable marker.
- **Metering and carrier commit atomically**: hosts that support batch `append` receive `compaction/prune` + carrier in one `Session.append([...])`; any refusal throws before the log grows, leaving no dangling shadow-price claim. Older hosts fall back to carrier-only.
- **A batch is still one request, all-or-nothing**: all windows are validated before the first append; only a log move between two appends can return `partial`, and the UI then re-reads the state. Steps absent from `stepStates` (deleted, compacted, unknown) show no controls (advertised = accepted).

### Known limitations

- **Statistics numbers are not recomputed**: the official statistics view reports historical usage from the raw event window. After a step delete this plugin only adds a “Deleted” badge and disables the controls; it does **not** rewrite official numbers, totals or time bars. Those still include the deleted step.
- **Chat hiding still depends on the Chat snapshot and DOM contract**: right after deleting, transcript rows for that step collapse; if the host changes that DOM contract the hide could stop working (the delete itself still affects the model context).
- **Content already removed by official `/compact` offers no entry**: it is neither on the current surface nor in this plugin's ledger; the statistics row stays but has no delete button.
- **Rows without a per-step entry**: user messages, prompts, non-step events, compaction rows and failure notices have no single-step delete. The conversation tab keeps “Delete this step” on reasoning/tool cards; other multi-selectable rows (user messages, injected context, replies/tails) only appear as checkboxes while the header multi-select mode is on, for batch deletion. Single-row message/turn/reply buttons and the queue-recall entry stay removed (legacy host API modes stay for log compatibility and internal callers).
- **Only steps with removable surface content**: a step is advertised only when it owns at least one live `assistant/message` or `tool/result`; steps that only have `step/start` and failed attempts have no entry.
- **Running turns**: deleting stops the current generation first via official `sessionController.cancel` (queued inputs kept), as before; a compaction has no stop semantics and is still refused.
- **Depends on the official Statistics DOM**: built for the DSH 0.3.0 table structure (`tr[data-turn]`, `stepRow` tokens, localized labels). If the official view changes these, `statsStepRows`/`statsStepNumberOf` need updating; the plugin never patches the official code.
- **Fully restart DSH after install/update**: browser refresh alone is not enough.

### Verification

```sh
cd dsh-delete-turn
npm test
```

- Current `npm test`: **82 pass / 0 fail** (logic 28, host route 28, real-validator contract 4, button timing 6, client 16).
- New host tests: `mode:'step'` resolves `(turn, step)`; two steps of one turn survive batch dedupe and adjacent windows fuse; `/state.stepStates` advertises `deletable`/`deleted` with `seqs`; deleted state persists; empty session.
- New client tests: the header multi-select entry is restored and deletes a mixed message/step/reply batch in one request; chat action slots remain unregistered; tool cards and reasoning cards again offer “Delete this step” aimed at the step seq while user messages, final answers and turn tails only carry a badge-only checkbox host with no single-delete action; legacy nodes are swept on dispose; stats row detection (compiled class name + hash fallback); single delete, forced confirmation, multi-select keys/serialization, deleted badge, selection survives tab switches, idle pass writes nothing, host restore after React re-render.
- Real-browser E2E (isolated DSH web instance, tested on 0.3.0-rc.3, real session copy): 7 steps on the Statistics tab → single delete step 1 (`replace 18..25`) → row becomes “Deleted”; tick steps 2 and 3 → bar shows “Selected 2” → confirm → one batch write `replace 28..40` (fusion of both steps) → both rows “Deleted”; state persists after reload. In 0.5.1, expanding the conversation tool details shows the visible “Delete this step” buttons; confirming one appended `compaction/prune` + `replace 50..55` (`sourceEventSeqs [50,54,55]`) and hid the matching transcript rows. Header multi-select live check: clicking the top-right “Select for multi-delete” button changes it to “Cancel”, 21 multi-selectable rows show visible checkboxes, and the floating bar shows “Selected 0 / Cancel / Delete selected (disabled)”; ticking one user message changes it to “Selected 1” with the delete button enabled; clicking the header toggle again leaves the mode and removes the row checkboxes. No single-row message/turn/reply button or queue-recall entry is present.

### Compatibility

- Compatible: DSH **0.3.0 and later**; tested on DSH desktop 0.3.0-rc.3 (Chromium/Edge, Windows; official Statistics tab mounted on the desktop profile).
- Host half has zero runtime dependencies and resolves every service through the cordis context; falls back to the live session snapshot when `sessionQuery` is absent.
- Reads both session formats v3 and v4: the hidden ledger recognizes `{kind:'plugin', plugin:'dsh-delete-turn'}` and `{kind:'plugin:dsh-delete-turn'}`.
- No DSH source is modified and no private event type is written.

### License and copyright notice

- **Original work**: Copyright (c) 2026 DDDMUC, licensed under the MIT License — see [LICENSE](./LICENSE). The original copyright and permission notices remain in effect.
- **Modifications in this repository**: changes made after upstream v0.4.5 (commit `1822e41`), including host `turn+step` step deletion, statistics-tab per-step delete and multi-select, conversation-tab restoration, and related tests and documentation, are Copyright (c) 2026 suishixingkong and are additionally licensed under the **MIT + No Capture License (MITNC-1.1)** — see [LICENSE-MITNC-1.1](./LICENSE-MITNC-1.1) and [NOTICE](./NOTICE). It is a source-available license (not OSI open source) that reserves all rights against Excluded Parties as defined in the license text.
