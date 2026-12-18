# funds-ledger（未羊 · 资金账房）

资金面这条线的能力包：稳定币总量与净流、ETF 现货净流的采集/解析/存储/读口，以及它们自己的契约形状。

## 管什么 / 不管什么

- **管**：`sources/`（ETF 源策略与刷新节奏、DeFiLlama TVL 解析器）、`contracts/`（ETF 净流、稳定币逐日序列、
  资金面查询 DTO 与校验、资金流通知句子）、`capital-conditions/`（稳定币刷新、解析、状态存储、快照查询、
  源集成、审决算漂移）、`etf/`（ETF 窗口、刷新、历史解析、源合并、结算修订）、`store/`（ETF 当前状态
  表与 SQLite 存储）、`signals/`（ETF 流出异常信号）。
- **不管**：产品装配（`intelligenceModule*` 仍是产品的唯一装配处）、通知事件的登记与模板
  （`notificationEventKeys` / `signals/notificationSentenceTemplate`）、分析编排与快照投影
  （`projectCapital`、`signalAnalysisRead`）、看板格子启停、产品文案表与角色名册。站点底座、凭据、
  限额与源健康归 `capabilities/data-sources`；**本包不反向 import data-sources，data-sources 也不 import 本包**（G11）。

## 当前批次与两个例外（W1，2026-12-19）

域代码搬入的是 **18 + 10**，不是 19 + 10。三个留在产品侧的文件与理由：

| 留在产品 | 理由 | 到期条件 |
|---|---|---|
| `capital-conditions/stablecoinCapitalUpdateNotifier.ts`（含 `.test`） | 它 import 产品的 `notificationEventKeys` 与 `signals/notificationSentenceTemplate`，唯一调用方是产品装配（`intelligenceModuleMarketData.ts:317`）：属通知编排，不属采集/解析 | 通知事件键或句子模板提到平台/共享契约，或第二个能力包也要发同类通知时再收 |
| `capital-conditions/stablecoinSeriesSurfaces.test.ts` | 「卡片/简报/AI 上下文/通知同一时刻同数」的跨面用例，读 `projectCapital`、`buildMarketPulseRows` 等产品面 | 那些面搬进能力包后随它们走 |

旧路径留了 **转发壳**（`service/intelligence/{capital-conditions,etf,store,signals}/…` 与 `contracts/capitalConditionsQueryContracts.ts`），
只转发 `@capabilities/funds-ledger` 入口：`intelligenceModule*` 四个共享文件这轮一行不改。**C8 删旧时删壳**。

## 入口与边界

- `index.ts`：主进程运行时入口（域代码、store、解析器、契约）。
- `browser.ts`：渲染层纯值入口（契约与类型，无 `node:`），产品壳与渲染层只从这里取。
- `capability.manifest.ts` / `agents/` / `skills/`：声明与名册（本包由未羊维护，单一写者）。

维护者：殿开发。
