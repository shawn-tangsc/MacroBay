# platform/ai/agent/frameworks/dsh/

DSH（含其多 agent 团队形态）这一套框架的**适配层**。代码已按能力分批搬入；对外能力声明见
`dshCapabilities.ts`，产品与壳经 `../../capabilities/` 门面取用，不直接 import 本目录。

三条边界（架构师 2026-12-16 定）：

- 框架自己管团队、角色、技能、会话与进程；这里只把它接成「观潮按契约调用」的提供方。
- 只搬原桌面宿主层里属于 DSH/团队的那批模块；
  **消息通道投递语义**与 **Electron 宿主接线**不搬：前者归通道那条线，后者留在 `platform/desktop`。
- 目录按能力命名；文件与符号里的旧名（`bypass…`）另开一批改，不和搬家混在一笔。

搬入时同笔要做：两侧 import、`scripts/release/dsh-packaging.test.mjs` 的 import、
`scripts/file-size-baseline.json` 里跟着路径走的条目。

## 任务前换段（用户 2026-12-24/25 定）

口径：**所有「call 单个智能体、且复用该智能体长期会话」的任务，在第一问前默认换一段干净 part**
（旧 part 留档不删）。同一任务链（`${runId}:q1…`、自审、修复轮、重试）只换一次；任务之间不共享；
换段按 bot 隔离。**同一 bot 的任务在进程级 `conversationLane`（`dshBotLane.ts`）里整段串行**
（分析作者、`ask_bot`、频道应答、`wakeBot`、日报生成、日历解读、热点/博主帖共用同一把按
botId 的锁）：后一单排队等前一单结束，再换段并发出第一问，不落旧 part；
`dshInvocationPort` 自己的队列只兜底同一端口实例内并发。自检 bot 是专用 bot、兜底补投目标
`chief` 已排除强制换段，不占这把锁；`turnPort` 暂无生产调用方。
换段本身失败/不支持/抛错只记具名 `MI_DSH_FRESH_PART` 日志、不阻塞这一单；环境变量
`MACROBAY_FRESH_PART_BEFORE_TASK=0`（兼容旧 `MACROBAY_FRESH_PART_AFTER_NEWS`）只作全入口回滚。

**固定角色例外**：`chief`（小道童一卦）与 `channel-bot`（祖师爷）服务用户、需要连续上下文，
按角色身份（`platform/ai/agent/roles/contextRoles.ts`）排除强制换段：不替它们调 `new-part`。
它们交给 DSH 自带的阈值换段自然处理，`dshDsBot.ts` 的 `checkRatio: 0.5` 保持原样、不因本机制改动。
这是用户 2026-12-25 的明确口径（原话「小道童和祖师爷，就让他们自然的超过阈值换段就好了」），
不是实现遗漏；`resumePendingRevisionWakes` 叫醒祖师爷沿用同一豁免。

**不在平台派发入口内的**：用户直接在 DSH 页面发的消息不经过平台的任务派发口，平台只在
平台发起的任务第一问前换段；DSH 页面直连消息由 DSH 宿主按自己的阈值机制处理，若要按
「一条用户消息 = 一个任务」强制换段，需要 DSH 宿主/殿框架侧提供任务边界钩子。

**已清理**：旧的「写完一单后延时换段」实验（`MACROBAY_FRESH_PART_AFTER_WRITE`）已移除，
它会在任务链中途再切一次段，与「任务第一问前换一次、链内不换」冲突；现在只保留
`MACROBAY_FRESH_PART_BEFORE_TASK` 这一个整体回滚开关。

**复用长期会话 → 需要换段（默认开）**

| 入口 | 任务边界 | 换段位置 |
| --- | --- | --- |
| 分析作者 `createAnalysisInvocation`（全部生肖/分析档） | 一次 analysis run（`authorLane.ts` 登记 begin/end，`runKeyOf` 归并多问链） | `invocation.ts` 第一问前，经 `startFreshPartBeforeTask` |
| `ask_bot` / `askOther`（跨 bot 点名、工作流追问） | 一个 `requestKey`（主问题与 `:ask` 追问同键） | `askBotPlatformTool.ts` 调 `port.invoke` 前 |
| 频道一问一答（`dshDsBotChat.sendToDsBot`） | 一条频道任务 | `dshDsBotChat.ts` 发送前 |
| `wakeDshBotByName`（叫醒某只 bot 续单/改版） | 一次叫醒（重试沿用同一段） | `dshWakeBot.ts` 首次 `send` 前 |
| 日报生成（`dailyBriefProviderRunner`） | 一期 × 语言的一次生成 | 整段经 `runInBotLane`（按卯兔 botId），`start` 前换段 |
| 日历解读（`calendarInterpretationInvoke`） | 一次解读 | 整段经 `runInBotLane`（按丑牛 botId），`invoke` 前换段 |
| 热点/博主帖（`squareHotTopicsRuntime`，青尾/墨尾） | 一次分类/判定/解读任务 | 整段经 `runAgentTaskInBotLane`（按对应 botId），第一问前换段 |
| 每日自检探针（`runDailySelfCheck`） | 一次探针（每天最多一次） | 自检 bot 的 `invoke` 前，经 `startFreshPartBeforeTask` |
| 派活结果兜底补投（`dshWorkFallback` 的 `resolveWorkFallbackInjection`） | 一次补投（一个 `workId:callId`） | 补投 `send` 前，经 `startFreshPartViaPoster`（new-part 失败仍发进当前会话） |
| 殿 AI 轮次端口（`platform/agent-hall/ai/turnPort`，`runAgentTask`） | 一个 `workKey`（同一任务多轮共用） | 每轮 `invoke` 前，经 `startFreshPartBeforeTask`（按 `workKey` 只换一次） |

以上入口里，`chief` / `channel-bot` 目标按固定角色身份跳过换段（`ask_bot` 透传 `roleId`；
频道应答、叫醒、兜底补投按固定显示名识别）。

**每次新群 / 新会话 → 不换段（不要发 `new-part`）**

| 入口 | 为什么不换 |
| --- | --- |
| 群任务 `runGroupTask` / `dshHostRooms`（`create-room` + 向新群 `send`） | 每次任务都开一个新群，房间本身就是全新会话，没有旧上下文可清 |
| 应用启动换段 `dshDsBotNewPart` | 那是启动时统一开新段，不是任务边界 |

巳蛇的群任务走 `runGroupTask` → `dshHostRooms`，不经过 `authorLane`/`lifecycle`，也不调用
`startFreshPartBeforeTask`；守卫用例 `dshHostRooms.test.ts` 固定「建群 + 向新群发消息只打
`create-room` / `send`，绝不发 `new-part`」。
