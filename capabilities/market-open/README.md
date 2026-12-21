# market-open（酉鸡 · 开盘钟楼）

三个开盘到点的盘前/盘中判断：**过去 8 小时怎么走 → 是谁在推 → 后面 8 小时盯什么 → 动作**。
不等信号、不追涨跌、不给点位。

## 管什么 / 不管什么

- **管**：盘口五问（问题题面、每问读数白名单、四段顺序、三场常态先验、第二轮动作 prompt、
  `sessionPlan` 判据、上一个盘口读数比对）；三场开盘的节奏（08:00 / 16:00 / 24:00、覆盖窗 2h、
  补跑窗 24h、每拍一场、每场两次自动尝试）；盘口成功行的记录内容（`session` + `queuedAt` + 摘要前两段）；
  酉鸡主代理人声明与 `session-open` 技能；盘口五问读数归属表的登记。
- **不管**：行情 / 持仓 / 费率 / ETF / 情绪 / 日历读数本体（各归 `market-watch` / `derivatives` /
  `funds-ledger` / `sentiment` / `event-watch`，本包消费它们经公开入口提供、产品编排冻进快照的读数）；
  产品级分析编排（run / orchestrator / 冻结 / 发布 / 推送 / 结论 / 时间轴与殿的挂载）；
  平台（jobs 运行时、模型调用、通知、留痕机制、存储）。

## 入口与声明

### 公开入口面（有什么、为什么没有别的）

| 入口 | 现状 | 说明 |
|---|---|---|
| `index.ts` | **有**，唯一运行时公开入口（主进程/服务） | 按层转出 `analysis/`、`jobs/`、`records/` 的纯判定与记录内容、manifest 与酉鸡角色声明、读数归属表、能力分析钩子贡献数组；不导出 `.tsx`/CSS |
| `browser.ts` | **无** | 本能力没有渲染层/客户端要用的纯值（没有自己的采集客户端与卡片），等有 UI 或客户端消费者时再建 |
| `ui/index.ts` | **有**（`@capabilities/market-open/ui`） | 只转出头像资源（`ui/assets/rooster.png` → `MARKET_OPEN_AGENT_AVATAR_URL` / `marketOpenAgentAvatarUrls`）；能力卡片与可见面尚未做（等界面设计出原型、用户点头后另建并声明 `cards`） |
| `settings/` | **无** | 读者无可配设置：三场时刻固定、分析总开关是产品级设置 |
| `sources/` / `store/` / `entry/` | **无** | 本能力不采数、不拥有数据表、没有自己的工具入口（读数由五个能力包公开入口给，工具 handler 仍产品） |
| manifest `jobs` | **已声明**（`MARKET_OPEN_SESSION_SLOTS_JOB`，迁移期 id `<productId>.analysisSessionSlots`） | 盘口的 job 定义（`jobs/sessionSlotJobDefinition.ts` 的 `marketOpenSessionSlotsJobDefinition`）在本包；平台 `capabilityJobs` 按声明注册，产品 `jobs/registerMarketAnalysisJobs.ts` 现阶段仍调定义注册/排程 |
| manifest `texts` | **未声明** | 文案仍留产品 i18n |

### 关键文件

- `index.ts` —— **唯一运行时公开入口**（主进程/服务）：按层转出 `analysis/`、`jobs/`、`records/` 的纯判定与
  记录内容、manifest 与酉鸡角色声明、读数归属表、能力分析钩子贡献数组。不导出 `.tsx`/CSS、不被包内文件 import。
- `capability.manifest.ts` —— `id: 'market-open'`、`version: 5`、name（开盘钟楼 / Market bell）、summary；
  `dependsOn`：`briefing`（导读正文）与五个读数能力（`market-watch`、`derivatives`、`funds-ledger`、`sentiment`、`event-watch`）；
  `agents` 取 `./agents/roles.ts`；`analysis.hooks` 指向 `./analysis/hooks.ts` 的 `marketOpenAnalysisHookContributions`。
  **无** `sources`（本包不采数）、**无** `settings`（读者无可配设置）、
  **无** `cards` / `surfaces`（能力卡片待界面设计出原型、用户点头）、**无** `entrypoints`（本包不拥有自己的
  工具入口）、**无** `jobs` / `texts`（见上表）。声明内容每变一次 version 必 +1。
- `agents/roles.ts` —— 酉鸡（`zodiac-rooster`，lead，酉鸡 / Rooster，开盘钟楼 / Market bell，lime，order 1000）
  的纯数据声明；`skills: ['session-open', 'plain-speech']`；没有小弟。头像已迁 `ui/assets/rooster.png` 并经 `ui/agentAvatar.ts` 导出；manifest `agents[].avatar` 声明与打包由统一收口批处理（当前未声明）。
- `entry.test.ts` —— 守卫：`index.ts` 不碰 `.tsx`/CSS/react/antd；包内生产文件不 import 产品、不点名产品 id。
- `README.md` —— 本文件（逐目录/关键文件说明、留产品与到期条件、验证方式）。

## analysis/ —— 纯判定层

| 文件 | 管什么 / 导出 | 谁在调 |
|---|---|---|
| `sessionOpenQuestions.ts` | 盘口五问的题面（`sessionOpenQuestions`）与问题集（`sessionOpenQuestionSet`，id `session-open`）：过去 8 小时 / 是谁在推 / 后面 8 小时 / 动作 / 方向 | 包内 `sessionOpenProfile`；产品 `analysisSessionDialogueRun` 默认问题集 |
| `sessionOpenProfile.ts` | `sessionOpenProfile`：五问的 metric 白名单、族名、四段顺序与取段（previous → judgement → expectation → plan），`planQuestionId`/`chipQuestionId` | 产品 `analysisSessionProfiles.ts` 把它注册进 `SESSION_PROFILES['session-open']`，编排器按它切读数 |
| `sessionOpenSlices.ts` | 盘口旧切片函数 `sessionOpenSlicesOf` + `SessionOpenSliceFact`：Q1=8h 收益、Q2=持仓/费率/ETF/情绪/偏斜、Q3=只认还没到点的日历事件（`scheduled-at` > asOf） | 仅包内/产品旧测试在用；运行时切片由产品 `profileSlicesOf` 按 `sessionOpenProfile.questions[].metrics` 做 |
| `sessionOpenContext.ts` | `analysisSessionContext` 三场常态（asia/europe/us 的流动性、波动、驱动、checkpoints）、`sessionBriefForTriggerKey`、`analysisSessionPromptRules`（先验不是结论） | 产品 `analysis-runtime/analysisRuntime.ts` / `analysisRuntimeDeps.ts`（共享运行时代理，Agent 框架收口） |
| `sessionOpenPlanPrompt.ts` | `buildSessionOpenActionMessages`：第二轮只问两段动作（建议 / 避免），不重发快照 | 产品 `analysis-runtime/analysisRuntime.ts` 第二轮 |
| `sessionOpenPlanRound.ts` | `runSessionPlanRound` / `sessionPlanFrom` / `sessionPlanGap` / `SessionPlanRoundOutcome`：第二轮的调用与结果判定（两段齐合入、缺段拒收、没跑起来写缺口）；A3 从产品 `analysisSessionPlanRound.ts` 搬入 | 产品 `analysis-runtime/analysisRuntimeDeps.ts` / `analysisRuntime.ts`（改引本包入口；旧产品路径已删） |
| `sessionOpenPlanRule.ts` | `isSessionOpenTrigger`（三键闭集，走共享 slot 闭集）、`isSessionPlanBlock`、`sessionPlanDefect`（盘口必须两段齐，别的档写了才查） | 产品 `analysis-runtime/analysisOutputValidator.ts`；包内 `sessionOpenWorkLog`、`sessionOpenPlanRound` 同判据 |
| `previousSession.ts` | `previousSessionOf` / `PreviousSession` / `PreviousSessionReading`：上一次盘口运行自己的快照里可跨时比较的读数（价格、相对强弱、持仓、费率、情绪），无则 `undefined` | 产品 `analysis-runtime/analysisRuntime.ts` / `dshAuthorMessages.ts`（上一盘的读数） |
| `slotCatchUp.ts` | `slotCatchUpOf`（按触发键）/ `sessionSlotCatchUpOf`（按场次）：这一跑服务哪个开盘、是否迟到补跑（晚于开盘 ≥ 60 秒；2 小时覆盖窗只用于调度，不上屏） | 本包 `triggerStatusProjection.ts` 的 `withSlotOpen` 与殿读口 `workLogReader.ts` 的 `lateCatchUp` 现算（同一判据） |
| `triggerStatusProjection.ts` | `triggerStatusPolicy`（可解释原因码与可解释触发键闭集）、`isExplainableTriggerKey`、`projectTriggerStatus`（按本跑归属选账本判定并给 `signalBasis`、`slotOpenAt`/`slotDelayed`）、`signalBasisOfKey`、`TriggerStatus*` 形状；证据解析选项（模块闭集/成员上限）由调用方注入 | 产品时间轴 `analysisTimelineService`（旧路径壳绑定产品选项）、`analysisTimelineTriggerBasis`、`analysisSessionDialogueRecord`（`signalBasisOfKey`） |
| `analysisVocabulary.ts` | `marketOpenAnalysisVocabulary`：开盘场次与盘口叫法（`term`）、开盘缺口词（`caveat`）；开盘读数指标名归各自数据系列能力，这里不抄第二份 | 包内 `hooks.ts` 的可读名与缺口槽位 |
| `hooks.ts` | `marketOpenAnalysisHookContributions`（身份 `market-open / market / session-open`）：`triggerKeys` 三条 `schedule.<slot>.open` 精确键（category `scheduledOpen`、`moduleId: null`）、`readableNames`、`caveats`、`contextMetrics`（取 `sessionOpenProfile` 各问 metric 白名单）、`profiles`（`sessionOpenProfile`，promptVersion `09-session-open@1`）、`dialogue`、`agentRole`（酉鸡 lead）；`base` 齐五项：`matchTrigger`/`buildPrompt`（`sessionOpenBase.ts`）、`buildSnapshot`（`sessionOpenSnapshot.ts`）、`validateOutput`（`sessionOpenValidate.ts`）、`buildWorkRecord`（`sessionOpenWorkRecord.ts`）；未造 `contentChecks`/`selfReview` 空槽 | 生成物 `capabilities/generated/capabilityAnalysisHooks.ts` 聚合；S2 开关（`hooksSwitch.ts`）已开，运行期走 hooks 驱动 |
| `sessionOpenBase.ts` | `matchSessionOpenTrigger`（三场开盘/无模块手动认领）、`buildSessionOpenPrompt`（导读/档位/题面/切片四段 prompt 材料 + 领域规则 + `MARKET_OPEN_OUTPUT_CONTRACT` 领域契约扩展 + 可读名）、`MARKET_OPEN_PROMPT_SYSTEM_RULES`（切前旧 system 中带领域名的 5 条规则原文，按原顺序）、`MARKET_OPEN_OUTPUT_CONTRACT`，以及 `marketOpenReadableNames`；盘口常态属于运行载荷（`user.session`），由装配方注入 | 包内 `hooks.ts` 的 `base.matchTrigger`/`base.buildPrompt` |
| `sessionOpenWorkRecord.ts` | `buildSessionOpenWorkRecord`（W2 能力侧 `base.buildWorkRecord`：只产 actor/workKey/titleKey/detailRef 与 payload 内容，不写库；非盘口触发返回 `undefined`；payload 与内容 provider 同一份口径） | 包内 `hooks.ts` 的 `base.buildWorkRecord` |
| `sessionOpenSnapshot.ts` | `buildSessionOpenSnapshot`：从 `configureMarketOpenRuntime` 注入的五个读数能力公开读口取数（行情窗口/持仓费率/ETF/情绪偏斜/日历），用平台 `prepareSnapshot` 装订为冻结形状的 `EvidenceSnapshot`；未配置运行时抛具名 `analysis-read-runtime-unconfigured`；同时导出 `MarketOpenRuntimePorts`/`MarketOpenReadPorts`/`configureMarketOpenRuntime`/`marketOpenRuntimeConfigured` | 包内 `hooks.ts` 的 `base.buildSnapshot`；产品/平台装配启动时调用 `configureMarketOpenRuntime` 一次（见下「接线现状」） |
| `sessionOpenValidate.ts` | `validateSessionOpenOutput`：平台 `validateAnalysisOutput` 骨架 + 盘口 `sessionPlanDefect`（两段齐）。顶层/段落键表、方向枚举、脱敏、概率与散文百分数出处规则按产品盘口档配置对齐；不做句式/词表内容闸 | 包内 `hooks.ts` 的 `base.validateOutput` |
| `sessionOpenReadings.ts` | `sessionOpenReadingOwners`（读数 → 归属能力）、`sessionOpenReadingCapabilities`、`sessionOpenReadingOwnerOf`；`dependsOn` 与它一致（另加 `briefing` 供导读正文） | 守卫 `sessionOpenReadings.test.ts`；供后续接线查归属 |
| `sessionSlotSignificance.ts` | `marketOpenSessionSlotChangeHash(slot, now)`：盘口定时档去重键 `session-slot:<slot>:<UTC 日>`（复用 `slotDedupeDay`） | 产品 `analysisSignificanceGate.ts` 传给平台 `configureAnalysisSignificancePolicy`（与旧内联逐字一致） |
| `sessionOpenContext.test.ts` | 对应 `sessionOpenContext.ts`：三场常态逐场有值且三场措辞不同；只从槽位触发键解析，手动/日历/空键返回 null | 随包 |
| `previousSession.test.ts` | 对应 `previousSession.ts`：手动无名模块的「立即分析」算上一盘；带模块的重跑不算 | 随包 |
| `sessionOpenReadings.test.ts` | 对应 `sessionOpenReadings.ts`：profile 的 metric 集合 = 归属表；`dependsOn` = 五个归属能力 + `briefing`；五个归属能力公开入口确实导出对应读口 | 随包 |
| `sessionOpenPlanRound.test.ts` | 对应 `sessionOpenPlanRound.ts`：两段齐合入 / 抛错或返回失败写缺口（errorCode 透传）/ 缺段拒收；`sessionPlanFrom` 解析字符串与对象 | 随包 |
| `triggerStatusProjection.test.ts` | 对应 `triggerStatusProjection.ts`：可解释码/键闭集、按本跑归属取判定、盘口开盘与迟到补跑、规则信号 `signalBasis`（读不出证据只给规则 id）、注入的模块闭集选项 | 随包 |
| `hooks.test.ts` | 对应 `hooks.ts`：身份与 canonical 一致、三条开盘触发键经注册表解析且不占手动/其他 schedule 键、可读名/缺口/读数指标/档位/对话档/署名角色、不造内容检查与自审空槽、base 四项在位与合并规则 | 随包 |
| `sessionOpenBase.test.ts` | 对应 `sessionOpenBase.ts`：触发认领边界（三场开盘/无模块手动，不认别档）、提示词四段（导读/档位/题面/切片）、旧领域规则原文与顺序（开盘追加 session 规则、手动不挂）、英文题面、输出版本/领域契约扩展/可读名 | 随包 |
| `golden.test.ts` | S2 切前 golden 夹具（`analysis/__fixtures__/golden/`）：`buildSessionOpenSnapshot` 与快照 fixture 逐字段/哈希相等、`buildSessionOpenPrompt` 形状与领域契约扩展、`validateSessionOpenOutput` 与切前产品 verdict 逐项相等、落库 summary/predictions/timeline/推送与会话行内容基线 | 随包 |
| `sessionOpenWorkRecord.test.ts` | W2：内容 provider 走标准入参且与切前 workRecord 基线一致、`buildSessionOpenWorkRecord` 与 provider 同一份 payload 且只产内容不写库、非本线/非成功状态返回 `undefined`、缺正文两条路径都不写具名占位，base 挂上 `buildWorkRecord` | 随包 |
| `sessionOpenSnapshot.test.ts` | 对应 `sessionOpenSnapshot.ts`：未配置运行时抛 `analysis-read-runtime-unconfigured`；注入后 ETF 事实/缺口/快照哈希与形状；测试结束清理全局配置 | 随包 |
| `sessionOpenValidate.test.ts` | 对应 `sessionOpenValidate.ts`：缺口/键表/方向枚举/散文数字出处等接受与拒绝与产品盘口档对齐；`sessionPlan` 形状规则、`settleContent`/`contentNotes` 透传 | 随包 |
| `sessionOpenHooksDriverGolden.test.ts` | S2 切前 hooks driver 四项对拍：messages/validateOutput/snapshot/workRecord 与切前 golden 逐项相等（`createHooksAnalysisRunDriver`） | 随包 |
| `sessionOpenDialogue.test.ts` | 盘口五问编排、动作段窗口词数字判据、第四问真实原文（平台 `runSessionDialogue` + 本包 `sessionOpenQuestionSet`） | 随包 |
| `sessionOpenProfile.test.ts` | 盘口档位配置：五问、前两问骨架、四段顺序、第二问自带价格窗口 | 随包 |
| `sessionOpenSlices.test.ts` | 盘口五问切片（Q1 只带 8h、Q3 只带未来日历）、读数行渲染/资金费率精度、题面不自指 | 随包 |
| `sessionSlotSignificance.test.ts` | 去重键同场同日一致、跨 UTC 日/场次变化、非法时刻不编日期 | 随包 |

## jobs/ —— 盘口节奏（到点 / 覆盖窗 / 补跑 / 次数）

| 文件 | 管什么 / 导出 | 谁在调 |
|---|---|---|
| `sessionSlotSchedule.ts` | `marketOpenSchedulePolicy`：三场墙钟（asia 8 / europe 16 / us 0）、`coverageWindowMs`（2h）、`catchUpWindowMs`（24h）、`maxRunsPerTick`（1）；`tickIntervalMs` 复用 `@capabilities/market-watch/browser` 的共享分析拍（不另起一个钟） | 包内 jobs；`sessionSlotCoverage`/`sessionSlotTick`/`sessionSlotChecks` |
| `sessionSlotCoverage.ts` | `slotDedupeDay`（UTC 日去重）、`slotInstantsWithin`、`dueSessionSlots`、`slotInstantAtOrBefore`、`SessionSlotInstant`：按读者时区算开盘瞬时，只补最新一场 | 包内 tick；产品 `analysisSignificanceGate.ts`（去重键经本包 `marketOpenSessionSlotChangeHash`）；本包 `triggerStatusProjection`；`analysisNewsSentimentEvidence` |
| `sessionSlotTick.ts` | `analysisSlotTickPolicy`（v2：拍间隔取共享拍、每场每日最多两次自动尝试、用尽记 `slot-attempts-exhausted`）、`hasSlotAnchor`、`createAnalysisSlotTick`（到点/跳过/排队的唯一决策） | 产品 `jobs/registerMarketAnalysisRuntime.ts` 组装 tick；`jobs/registerMarketAnalysisJobs.ts` 调本包 `marketOpenSessionSlotsJobDefinition` 定义 job（handler 注册/排程仍留产品） |
| `sessionSlotJobDefinition.ts` | `marketOpenSessionSlotsJobDefinition(productId)`：三场开盘定时作业定义（id `<productId>.analysisSessionSlots`、interval 取 `analysisSlotTickPolicy.intervalMs`；不自行排期） | 产品 `jobs/registerMarketAnalysisJobs.ts` 调用；handler 注册与 `applySchedules` 开关仍由产品统一控制 |
| `sessionSlotJobDefinition.test.ts` | job id/handlerId/trigger 节拍与 `analysisSlotTickPolicy` 一致、按 productId 命名空间隔离 | 随包 |
| `sessionSlotChecks.ts` | `createSessionSlotChecks`：`isDelivered`（覆盖窗内成功过一次）、`isAbandoned`（窗内试过、窗关）、`attemptsToday`（从运行行计数，没有第二个计数器） | 产品 `registerMarketAnalysisRuntime.ts` 注入数据源 |
| `sessionSlotCoverage.test.ts` | 对应 `sessionSlotCoverage.ts`：去重日用 UTC（换时区不重不漏）、开盘瞬时按读者时区算 | 随包 |
| `sessionSlotTick.test.ts` | 对应 `sessionSlotTick.ts`：只服务最新一场、每场每日最多两次尝试、无锚点判 `no-anchor`、拍间隔取自共享拍 | 随包 |

## records/ —— 记录内容

| 文件 | 管什么 / 导出 | 谁在调 |
|---|---|---|
| `sessionOpenWorkLog.ts` | `SESSION_OPEN_SUMMARY_MISSING`（缺口句，点名 8 小时不全；诊断码不上屏）、`sessionOpenWorkLogSummary`（`sessionNarrative` 的前两段，原样搬、不裁句）、同判据 `isSessionOpenTrigger`（包入口转出的是 `analysis/sessionOpenPlanRule` 那一份，同一判据） | 产品 `workLogRunContent`；包内 `sessionOpenRowContent` |
| `sessionOpenRowContent.ts` | `sessionOpenRowPayload`（纯投影：摘要 + 场次 + 排队时刻）、`sessionOpenRowContent` / `SessionOpenRowRun` / `SessionOpenRowContent`、`sessionOpenWorkLogRunContentProvider`（W2 平台 `WorkLogRunContentProvider` 规范入参）；盘口成功行的 payload 只写 `summary`（前两段）、`session`（从触发键推三场）、`queuedAt`（UTC 原值）；**不存** `lateCatchUp` 布尔（换时区会打架，殿读口按当前读者时区现算）、**不写** `focusRef`（无生产者）；摘要缺失时只记具名诊断 `MI_WORKLOG_SUMMARY_MISSING` | 产品 `registerProductAgentHallPorts` 注册 provider；包内 `sessionOpenWorkRecord` |
| `roosterRecord.ts` | `roosterActorDeclaration`（`WorkLogActorDeclaration`）：酉鸡记录结构，`payloadSchemaVersion: 2`，三格 `session` / `lateCatchUp`（读口现算）/ `focusRef`（保留缺口，无生产者无读口），`labelKeys` 与 `valueKeys` 两语 | 产品写点与殿读口经本包公开入口读取；详情按这份结构显示 |
| `sessionOpenWorkLog.test.ts` | 对应 `sessionOpenWorkLog.ts`：摘要只取前两段、空白段当没有、两段全缺返回 undefined（不写「无数据」）、缺口句点名 8 小时、三键闭集 | 随包 |
| `sessionOpenRowContent.test.ts` | 对应 `sessionOpenRowContent.ts`：三场各对一格、认不出的触发键的行无内容；只写 `session`/`queuedAt` 不写迟到布尔与 `focusRef`；缺摘要仍写场次与排队时刻并留 `MI_WORKLOG_SUMMARY_MISSING` 诊断 | 随包 |
| `workLogLateCatchUp.test.ts` | 殿行迟到补跑现算：同跑换读者时区殿/时间轴一起变、旧布尔行不信任、缺读者时区不画这一格（平台 `createWorkLogStoreCore` + 注册本包 `sessionSlotDelayed` 端口） | 随包 |

## skills/

- `skills/session-open/SKILL.md` —— 盘口这一档的写法与取数清单（五问、四段无标题、动作只写动作不写点位与数字、
  缺口只写一次、每问取数表、能查到的读口、不能做什么）。内容从产品 `agents/skills/session-open/SKILL.md`
  原样移入；产品 `contracts/agentSkills.ts` 的 `session-open-skill-v1.module` 指向本目录。
- 包内 `skills/session-open/sessionOpenSkillDataSources.test.ts`：读本包 SKILL.md，校验五问齐全、Q4「不新取」在、
  引用的 `get_*` / `query_*` 工具名恰为 manifest 里酉鸡 agent 声明的 `tools`（平台生成期再校验这些 tools 存在于
  各能力 entrypoints）。
- 入口与包纯度见 `entry.test.ts`（`pnpm exec vitest run capabilities/market-open` 一并跑）。

## 依赖（读口）

`dependsOn`：`briefing`（`analysisProfileTexts['09-session-open.md']`，本档导读正文）、`market-watch`
（`price-return-8h/24h`、`relative-return-2h`）、`derivatives`
（`open-interest-change-24h-pct`、`open-interest-notional-usd`、`funding-rate-percent`）、`funds-ledger`
（`etf-net-flow-usd`/`5d`/`20d`）、`sentiment`（`fear-greed-index`、`option-skew-*`）、`event-watch`
（`scheduled-at`、`scheduled-date`、`event-name`、`importance`）。

这些读数由各能力包公开入口提供。按 §4.1.14 裁定 C，`sessionOpenSnapshot.ts` 直接引用五个
`dependsOn` 能力的公开入口（不深引、不建第二套读口注册表）：
`readCrossAssetSnapshots`/`projectCrossAsset`（market-watch）、`projectFundingDomain`（derivatives）、
`computeEtfCumulativeFlow`（funds-ledger）、`readSentimentLegs`/`projectSentiment`（sentiment）、
`readAnalysisCalendarMonth`（event-watch）。运行时实例由装配层经 `configureMarketOpenRuntime(ports)`
注入一次（`MarketOpenRuntimePorts`：`now`、`idFactory`、`schemaVersion`、`policyVersion`、`reads`）；
未配置即抛 `analysis-read-runtime-unconfigured`，不返回空快照。归属表在 `analysis/sessionOpenReadings.ts`，
守卫钉住「profile 的 metric 集合 = 归属表」「manifest.dependsOn = 五个读数归属能力 + briefing」，
并逐个验证五个能力的公开入口真的导出对应读口。

## 今天仍留在产品侧（与到期条件）

- **角色名册与技能注册已归本包**：酉鸡行（`zodiac-rooster`）与 `session-open-skill-v1` 在
  `agents/roles.ts` / `skills/session-open/`，能力注册表统一读取；产品侧对齐仅剩
  `marketOpenPackageManifest.test.ts`（manifest ↔ 产品角色表 ↔ 技能文件）作 B4-5 前的交叉核对，
  技能引用守卫已随测试迁回本包 `sessionOpenSkillDataSources.test.ts`。
- **旧工作记录与分析转发壳**：均已在 C8/A3 删除；角色声明、记录内容与分析判定由本包直接提供。
- **近线扫描结论（2026-12-20，`jobs/`、`ipc/`、`application/`、`public-query/`、`desktop/`）**：没有
  盘口专属的**真实实现**留在产品侧；剩下的都是产品装配/运行接线与展示层，按 §4.1 不搬：
  - `jobs/`：`registerMarketAnalysisRuntime.ts`（运行时装配与 slot tick 接线，调本包
    `createSessionSlotChecks`/`createAnalysisSlotTick`）、`registerMarketAnalysisJobs.ts`（调本包
    `marketOpenSessionSlotsJobDefinition` 取 job 定义，注册/排程仍留产品）、`requestInitialMarketAnalysis.ts`
    （通用运行入队，P）、`marketAnalysisLedgerLink.ts`（通用账本链接，P）。
  - `ipc/`：`marketAnalysisIpc.ts` 是薄 IPC 注册（时间线/立即分析/设置；无模块的立即分析默认盘口），
    按 §4.1.4 留产品接线。
  - `application/`：无盘口实现。
  - `public-query/`：`publicQueryService` / `marketAnalysisContextQuery` 等是产品展示读模型（只读聚合，
    §4.1.4 D 组），盘口快照已由本包 `sessionOpenSnapshot.ts` 从五个能力公开读口自取。
  - `desktop/`：`AnalysisTriggerStatusLine.tsx`、`AnalysisConclusionSessionNarrative.tsx`、
    `AnalysisConclusionDetail.tsx`、`marketAnalysisTimeline*` / `marketAnalysisSessionNarrativeRead.ts` /
    文案与徽记是展示组件与产品壳（§4.1.4 / §4.1.9①），无盘口领域实现未迁。
- **产品读/写接线**：产品/平台 `agent-hall` 读口（`platform/agent-hall/read/workLogReader.ts`）的
  `lateCatchUp` 现算走注册的 `sessionSlotDelayed` 端口，端口实现调本包 `sessionSlotCatchUpOf`；产品
  `agent-hall/registerProductAgentHallPorts.ts` 注册 `sessionOpenWorkLogRunContentProvider` /
  `sessionSlotCatchUpOf`。各能力 base 钩子按 §4.1.14 的删除顺序接入；盘口 `session-open` 的 S2 开关
  已打开（`analysis/hooksSwitch.ts`），运行期走 hooks 驱动（`analysisCapabilityRuntimeWiring.ts` 注入
  `configureMarketOpenRuntime`）。
- **共享分析运行时（产品根 `analysis-runtime/`，Agent 框架/殿开发收口）**：`analysisSessionProfiles.ts`
  （注册表，只 import 包的 `sessionOpenProfile`）、`analysisSessionDialogueRecord.ts`、`analysisOutputValidator.ts`、
  `analysisRuntime.ts` / `analysisRuntimeDeps.ts`、`dshAuthorMessages.ts`、`analysisSessionInput.ts` —— 均直接引
  `@capabilities/market-open` 或 `@capabilities/shared-contracts`，本包不反向引用；`analysisSignificanceGate.ts`
  的 slot 去重键调本包 `marketOpenSessionSlotChangeHash`。`triggerStatusProjection` 已在本包，产品只经
  `@capabilities/market-open` 使用。

- **文案与界面**：`desktop/shared/i18n/productText.ts`（`triggerStatus` 盘的槽位词、`scheduledOpen` 类名等）、
  `desktop/shared/i18n/text/pages/workLog.ts`（`title.rooster.*`、`field.rooster.*`）、
  `MarketAnalysisTimeline.tsx` / `AnalysisConclusionDetail.tsx` / `AnalysisTriggerStatusLine.tsx` /
  `analysisPosterBadges.ts` / `zodiacBadgeImages.ts` / `hallBriefingRow.ts` / `desktop/home/*` 留产品（挂载位与渲染）。
- **头像**：已迁本包 `ui/assets/rooster.png`，经 `ui/agentAvatar.ts` 导出 `MARKET_OPEN_AGENT_AVATAR_URL` /
  `marketOpenAgentAvatarUrls`；产品 `agentHallAvatars.ts:17` 已改引 `@capabilities/market-open/ui`。
  manifest `agents[].avatar` 声明与打包配置由殿开发/Agent 框架统一收口（当前未声明）。
- **能力卡片**：尚未做（新可见面，须界面设计出原型、用户点头后再建并声明 `cards`）。本包 `ui/` 目前只有
  头像资源；**无** `settings/`（读者无可配设置：三场时刻固定、分析总开关是产品级设置）。
- **`market-watch` 的 `analysisSchedulePolicy`**：W2 搬迁时带走了盘口三 slots / 覆盖窗 / 补跑窗；它自己只用
  `tickIntervalMs`（本包复用它）。盘口段该由谁摘、是否回收到共享槽位闭集，需 Chief 协调；本线不碰别包。
- **生成物**：manifest 变更后运行 `pnpm generate:capabilities`，只把本次变更产生的
  `capabilities/generated/capabilityRegistry.ts` 版本/依赖差异随同笔提交；其它生成物有并行线在途时不捎带。

### 接线现状：`configureMarketOpenRuntime`（§4.1.14 裁定 C）

`base.buildSnapshot` 所需的运行时读口由产品/平台装配在启动时**调用一次** `configureMarketOpenRuntime(ports)`：

```ts
import { configureMarketOpenRuntime } from '@capabilities/market-open'
import { MARKET_ANALYSIS_CONTRACT_POLICY } from '@capabilities/briefing/browser'

configureMarketOpenRuntime({
  now,
  idFactory: () => `mi-es-${randomUUID()}`,
  schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
  policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
  reads: {
    queryCrossAssetSnapshot: queryInput => publicQueryService.queryCrossAssetSnapshot(queryInput),
    funding: publicQueryService, // queryFundingRateHistory / queryOpenInterestHistory（含可选 futures crowding 读口）
    queryCapitalConditionsSnapshot: queryInput => publicQueryService.queryCapitalConditionsSnapshot(queryInput),
    sentiment: publicQueryService, // queryFearGreedSnapshot / querySentimentOptionsCard
    queryMarketCalendarMonth: queryInput => publicQueryService.queryMarketCalendarMonth(queryInput)
  }
})
```

`MarketIntelligencePublicQueryService` 形状已逐项满足 `MarketOpenReadPorts`；产品装配在
`jobs/analysisCapabilityRuntimeWiring.ts`（由 `registerMarketAnalysisRuntime.ts` 每次装配调用一次
`configureAnalysisCapabilityRuntimes`）调用 `configureMarketOpenRuntime` 一次（与 `configureMarketWatchRuntime`
同一处）。未配置时 `base.buildSnapshot` 会抛 `analysis-read-runtime-unconfigured`（不是空快照）。所需端口类型
`MarketOpenRuntimePorts` / `MarketOpenReadPorts` 已从本包 `index.ts` 导出。`dispose` 时清理由装配线收口
（可调用 `configureMarketOpenRuntime(undefined)`）。

## 守卫与验证

- `platform/product-registry/dataLayerBoundary.test.ts`：G1/G2/G3/G5/G6/G11。
- 包内：`capabilities/market-open/**/*.test.ts`（`pnpm exec vitest run capabilities/market-open`，24 个文件 107 条）。
- 产品侧对账：`products/market-intelligence/contracts/marketOpenPackageManifest.test.ts`（manifest ↔ 产品角色表 ↔ 技能文件；B4-5 前保留）。
- 类型：`pnpm typecheck:products`；不提交生成物（由 Agent 框架统一落）。

维护者：酉鸡线（共享文件与生成物由殿开发落）。
