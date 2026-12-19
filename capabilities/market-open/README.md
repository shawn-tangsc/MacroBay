# market-open（酉鸡 · 开盘钟楼）

三个开盘到点的盘前/盘中判断：**过去 8 小时怎么走 → 是谁在推 → 后面 8 小时盯什么 → 动作**。
不等信号、不追涨跌、不给点位。

## 管什么 / 不管什么

- **管**：盘口五问（问题题面、每问读数白名单、四段顺序、三场常态先验、第二轮动作 prompt、
  `sessionPlan` 判据、上一个盘口读数比对）；三场开盘的节奏（08:00 / 16:00 / 24:00、覆盖窗 2h、
  补跑窗 24h、每拍一场、每场两次自动尝试）；盘口成功行的记录内容（`session` + `queuedAt` + 摘要前两段）；
  酉鸡主代理人声明与 `session-open` 技能；盘口五问读数归属表的登记（`analysis/sessionOpenReadings.ts`）。
- **不管**：行情 / 持仓 / 费率 / ETF / 情绪 / 日历读数本体（各归 `market-watch` / `derivatives` /
  `funds-ledger` / `sentiment` / `event-watch`，本包只经它们公开入口消费并由产品冻进快照）；
  产品级分析编排（run / orchestrator / 冻结 / 发布 / 推送 / 结论 / 时间轴与殿的挂载）；
  平台（jobs 运行时、模型调用、通知、留痕机制、存储）。

## 目录

| 目录 / 文件 | 内容 |
|---|---|
| `analysis/` | `sessionOpenQuestions`（五问题面）、`sessionOpenProfile`（五问白名单/段序）、`sessionOpenSlices`、`sessionOpenContext`（三场常态 + prompt 规则）、`sessionOpenPlanPrompt`、`sessionOpenPlanRule`、`previousSession`、`slotCatchUp`（可见迟到判据，60 秒容忍）、`sessionOpenReadings`（读数归属） |
| `jobs/` | `sessionSlotSchedule`（盘口节奏策略）、`sessionSlotCoverage`、`sessionSlotTick`（到点 / 两次尝试）、`sessionSlotChecks`（已交付 / 已放弃 / 次数） |
| `records/` | `sessionOpenWorkLog`（摘要前两段 + 缺口句）、`sessionOpenRowContent`（`session` + `queuedAt`，不存迟到布尔）、`roosterRecord`（酉鸡记录结构） |
| `skills/session-open/` | `SKILL.md`（盘口写法与取数清单） |
| `agents/roles.ts` | 酉鸡 lead 声明（`zodiac-rooster`） |
| `capability.manifest.ts` / `index.ts` | 声明与唯一运行时公开入口 |

## 依赖（读口）

`dependsOn`：`market-watch`（行情窗口：`price-return-8h/24h`、`relative-return-2h`）、
`derivatives`（持仓变化/名义额、`funding-rate-percent`）、`funds-ledger`（ETF 当日/5 日/20 日净流）、
`sentiment`（`fear-greed-index`、`option-skew-*`）、`event-watch`（日历事件四项）。

这些读数由各能力包公开入口提供，**产品分析编排**负责把它们冻进本次快照；盘口只消费快照事实，
不建第二个读口、不建端口/适配器（设计 §11.5.6 / §4.2）。归属表在 `analysis/sessionOpenReadings.ts`，
守卫钉住「profile 的 metric 集合 = 归属表 = manifest.dependsOn」。

## 今天仍留在产品侧（与到期）

- **角色名册与技能注册**：产品 `contracts/agentRoles.ts` 酉鸡行与 `contracts/agentSkills.ts` 的
  `session-open-skill-v1`（module 已指本包）双轨到 C3。
- **共享 7 文件（由殿开发落，本线已交清单）**：
  - `contracts/workLogActors.ts` 仍 import `products/.../workLogActorsRooster.ts`（转发壳）；改指
    `@capabilities/market-open` 后删该壳。
  - `store/workLogWritePoints.ts` 仍有 `import { sessionOpenRowContent, ... } from './workLogLateRows'`
    （未使用）；改指 `@capabilities/market-open` 后删 `workLogLateRows.ts` 的转发行。
- **产品读/写接线**：`store/workLogReader.ts`（按当前读者时区现算 `lateCatchUp`）、`store/workLogLateRows.ts`
  （只留丑牛 W7/W8）、`analysisOrchestrator` / `analysisSessionDialogueRun|Execution|Record` 等留产品；
  文案 `productText.ts` / `workLog.ts` 与时间轴、殿的页面挂载留产品（C 阶段再搬）。
- **能力卡片**：尚未做（新可见面，待界面设计出原型、用户点头）。本包暂无 `ui/`、`settings/`。
- **market-watch 的 `analysisSchedulePolicy`**：W2 搬迁时带过去的盘口三 slots / 覆盖窗 / 补跑窗仍在
  别包，本包用自己的 `marketOpenSchedulePolicy`（`tickIntervalMs` 复用该包共享拍）。盘口段该由谁摘、
  是否回收到共享槽位闭集，需 Chief 协调（本线不碰别包）。

## 守卫与验证

- `platform/product-registry/dataLayerBoundary.test.ts`：G1/G2/G3/G5/G6/G11。
- 包内用例：`analysis/*.test.ts`、`jobs/*.test.ts`、`records/*.test.ts`、`entry.test.ts`。
- 产品侧对账：`products/market-intelligence/contracts/marketOpenPackageManifest.test.ts`、
  `products/market-intelligence/agents/agents/sessionOpenSkillDataSources.test.ts`。
- 定向：`pnpm exec vitest run capabilities/market-open`；类型：`pnpm typecheck:products`。

维护者：酉鸡线（共享文件由殿开发落）。
