# funds-ledger（未羊 · 资金账房）

稳定币总量与净流、链上池子、BTC/ETH 现货 ETF 净流的读数、存储、卡片与判读。设计口径见
`docs-private/02-architecture/capability-layer-design-2026-12-17.md` §11.5（W1 第一只）。

## 已进包（2026-12-19）

| 目录 | 内容 |
|---|---|
| `agents/` | 未羊（`zodiac-goat`）一位主代理人，无小弟；双轨期产品 `contracts/agentRoles.ts` 仍是运行时名册（C3 才切） |
| `skills/funds/` | 资金面三步（流向 → 持续性 → 背离）的 SKILL.md，内容随搬未改 |
| `sources/` | ETF 源策略、刷新节奏、DeFiLlama TVL 解析器 + 响应夹具（G11-4） |
| `contracts/` | `etfFlows`（9 符号，含 27 例用例）、`stablecoinDailySeries`、`capitalConditionsQueryTypes`、`capitalConditionsQueryContracts`、`capitalFlowNotificationSentences` |
| `capital-conditions/` | 8 生产 + 8 测试：刷新、HTTP、快照查询、源集成、审决算漂移、状态存储、稳定币解析器 |
| `etf/` | 5 生产 + 5 测试 + 2 份 0xRouter 历史夹具 |
| `store/` | ETF 当前状态表（SQLite + schema），别的包不许直接读 |
| `signals/` | ETF 流出异常信号（用 `@capabilities/shared-contracts` 的 `ModuleSignal`，不调产品 `isModuleSignal`） |

`capability.manifest.ts` 现为 v3：`agents`、`sources`（`defillama-tvl` → `./sources/defillamaParser.ts`）、
`dependsOn: ['event-watch']`（`contracts/etfFlows.ts` 的连续美股交易日判据取自丑牛包浏览器入口，是真边）。
`cards` / `texts` / `entrypoints` / `cryptoetf-etf-flows` 的 parser 等 UI 批次落定后补。

公开入口：`index.ts`（主进程与产品服务）；`browser.ts`（渲染层纯值，G3 按包名显式名额——和 `ui/` 的通配
刻意不同：browser 决定哪些纯值能进渲染包，要逐包人看）；`ui/index.ts`（**待落**：`desktop/features/industry/capital-conditions`
的 39 个生产文件 + 纯模型测试）。

产品侧留 **14 个转发壳**（资金域 11 个 + `contracts` 三个：`etfFlows`、`stablecoinDailySeries`、
`capitalConditionsQueryContracts`），只转发包入口，消费者一行未改；C8 删旧时删壳。

## 留产品（不在本包，按裁定）

- `stablecoinCapitalUpdateNotifier.ts` + 其用例：产品通知编排（提醒链路 P1「值变了」），import 产品
  `notificationEventKeys` 与 `signals/notificationSentenceTemplate`，唯一调用方是产品装配
  `intelligenceModuleMarketData.ts`。键 `capital-flow-stablecoin-update:{day}`、一天一条、弹框+桌面、
  不穿透免打扰，全部原样。**到期条件**：通知事件键或句式模板将来提到平台、或进另一只能力包时再收。
- `stablecoinSeriesSurfaces.test.ts`：跨「卡片/简报/AI 上下文/通知」四面的用例，读 `projectCapital` 与
  `buildMarketPulseRows`，属产品集成测试。
- 资金面 UI 里依赖产品 `productText`／IPC 客户端／CSS 路径的 20 个用例：留产品做集成测试，从
  `@capabilities/funds-ledger/ui` 取组件、照旧用真 `productText` 与真客户端。

## 已知不自足（下一手别把包当完整搬走）

- **卡片的部分布局仍在产品** `products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css`
  （约 131 行命中 capital：`.mi-capital-conditions` 及 `__header`/`__flow-head`/`__content-row` 等，
  加 `--mi-dashboard-capital-content-column-gap`、`-row-gap`、`-summary-allocation` 三个页面级变量）。
  本包三个自有 CSS 对这些变量引用 0 处。**到期条件**：卡片出现第二个消费方，或页面样式表拆分时——只移
  规则、一条声明都不改，逐选择器核层叠顺序，报用户看。
- `etfStaleAfterMs`（96h）按 2026-12-19 裁定将由本包 ETF 契约持有，产品 `contracts/marketPulse.ts`
  反向从 `@capabilities/funds-ledger/browser` 取这一颗（渲染层与装配的取值路径不变）。落地后 C8 判据
  「删掉整包产品照常启动」对本包**不成立**。**到期条件**：C8 前把阈值收进平台契约，或产品留一份、包内注入。
- UI 批次仍有三处产品 UI 依赖待定（`SignalDetail`、`SignalReadIssue`、`toSignalAnalysisBadge`），
  未落定前 `ui/` 为空目录。

维护者：殿开发（共享文件唯一写者）；本包 `capability.manifest.ts`、`index.ts`、`agents/`、`skills/`
由未羊单写。
