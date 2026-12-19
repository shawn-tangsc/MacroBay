# funds-ledger（未羊 · 资金账房）

稳定币总量与净流、链上池子、BTC/ETH 现货 ETF 净流的读数、存储、卡片与判读。设计口径见
`docs-private/02-architecture/capability-layer-design-2026-12-17.md` §11.5（W1 第一只）。

## 已进包（2026-12-19）

| 目录 | 内容 |
|---|---|
| `agents/` | 未羊（`zodiac-goat`）一位主代理人，无小弟；双轨期产品 `contracts/agentRoles.ts` 仍是运行时名册（C3 才切） |
| `skills/funds/` | 资金面三步（流向 → 持续性 → 背离）的 SKILL.md，内容随搬未改 |
| `sources/` | ETF 源策略与刷新节奏（600s）、DeFiLlama TVL 解析器、CryptoETF 资金流解析器 + 响应夹具 |
| `contracts/` | `etfFlows`（9 符号，含 27 例用例）、`stablecoinDailySeries`、`capitalConditionsQueryTypes`、`capitalConditionsQueryContracts`、`capitalFlowNotificationSentences` |
| `capital-conditions/` | 8 生产 + 8 测试：刷新、HTTP、快照查询、源集成、审决算漂移、状态存储、稳定币解析器 |
| `etf/` | 5 生产 + 5 测试 + 2 份 0xRouter 历史夹具 |
| `store/` | ETF 当前状态表（SQLite + schema），别的包不许直接读 |
| `signals/` | ETF 流出异常信号（用 `@capabilities/shared-contracts` 的 `ModuleSignal`，不调产品 `isModuleSignal`） |
| `ui/` | 资金卡 `CapitalConditionsPanel` + 图表/表格/图例/弹层：42 个随卡搬入（27 生产 + 12 纯模型测试 + 3 自有 CSS）+ 2 个新件（`FundsLedgerUiContext.tsx`、`ports.ts`）。文案、徽记、感知句、信号详情与读失败两个组件走 provider 槽位，端口全必填、无默认回落 |
| `settings/` | 本包设置界面（S3）：capital 三格源项配置 `CapitalSourceSettings`（稳定币 / ETF / ETF 备用），自己的两语文案 `fundsLedgerSettingsText.ts`、格模型 `capitalSourceSettingsModel.ts`、读写 client `fundsLedgerSettingsClient.ts`。只在渲染层用；组件经 `ui/index.ts` 转出，不 import 产品、不碰 `node:*`、不引包根 `index.ts` |

`capability.manifest.ts` 现为 **v6**：`agents`；`sources` 四条——两条带 parser（`defillama-tvl` →
`./sources/defillamaParser.ts`；`cryptoetf-etf-flows` → `./sources/cryptoEtfFundsParser.ts`，站点 `cryptoetf`、
endpoint `https://api.cryptoetf.today/api/v1/flows/{asset}/funds`、`cadence: 10m`），另两条是 capital 设置面
绑定的源项（`defillama-stablecoins`，站点 `defillama`、endpoint `https://stablecoins.llama.fi/stablecoins`；
`0xrouter-aggregate-provider`，站点 `0xrouter`、endpoint `https://0xrouter.app/cexdata/etf/{asset}/flow-history`，
最小声明、不写 parser）；`dependsOn: ['event-watch']`（`contracts/etfFlows.ts` 的连续美股交易日判据取自丑牛包
浏览器入口，是真边）；`cards`（`capital-conditions` → `./ui/CapitalConditionsPanel.tsx`，无 `detail`：弹层在
卡内）；`settings` 一条（`id: capital`，`component: './settings/CapitalSourceSettings.tsx'`，文件名即
`ui/index.ts` 的导出名，`sources` = 上面三条源项，一个源项只被一个设置面声明）。`texts` 不建表（卡片文案
仍由产品挂载处注入解析器；**设置面文案在包内** `settings/fundsLedgerSettingsText.ts`，两语，含共享展示件按
旧键名取的 `settings.intelligenceSources.*` 句子，逐字照抄不改字）。`entrypoints` 无新增。守卫额外核每个
`parser` 的**导出名**真实存在，且设置面 `component` 导出真实存在。

公开入口三条，职责固定（架构师 2026-12-19 裁定）：
- `index.ts` = 主进程与产品服务（可带 node，如 `store/` 的 `node:sqlite`），不许转出 `.tsx`/CSS；
- `browser.ts` = 渲染层纯值/纯类型（无 node、无 react），**不许 import `index.ts`**；G3 按包名显式名额，
  与 `ui/` 的通配刻意不同——browser 决定哪些纯值能进渲染包，要逐包人看；
- `ui/index.ts` = 渲染组件（可 react/antd，无 node），产品只从这里或 `@capabilities/funds-ledger/ui` 取。

产品契约壳 → `browser`，组件 → `ui/index.ts`，装配 → `index.ts`。`node:sqlite` 曾因契约壳指了 `index.ts`
漏进渲染包，选壳时按这个对照。

产品侧留 **14 个转发壳**（资金域 11 个 + `contracts` 三个：`etfFlows`、`stablecoinDailySeries`、
`capitalConditionsQueryContracts`），只转发包入口，消费者一行未改；C8 删旧时删壳。

## 留产品（不在本包，按裁定）

- `stablecoinCapitalUpdateNotifier.ts` + 其用例：产品通知编排（提醒链路 P1「值变了」），import 产品
  `notificationEventKeys` 与 `signals/notificationSentenceTemplate`，唯一调用方是产品装配
  `intelligenceModuleMarketData.ts`。键 `capital-flow-stablecoin-update:{day}`、一天一条、弹框+桌面、
  不穿透免打扰，全部原样。**到期条件**：通知事件键或句式模板将来提到平台、或进另一只能力包时再收。
- `stablecoinSeriesSurfaces.test.ts`：跨「卡片/简报/AI 上下文/通知」四面的用例，读 `projectCapital` 与
  `buildMarketPulseRows`，属产品集成测试。
- 资金面 UI 里依赖产品 `productText`／IPC 客户端／CSS 路径的 17 个集成用例：留产品，从
  `@capabilities/funds-ledger/ui` 取组件、照旧用真 `productText` 与真客户端（挂载件
  `CapitalConditionsCardHost`、`ProductFundsLedgerUiProvider`、`useProductFundsLedgerChrome` 也在产品）。

## 设置面（S3，2026-12-19）

- `settings/CapitalSourceSettings.tsx` 只渲染 capital 三格（模块卡、两组：`稳定币` / `ETF` 含 `ETF 备用`；
  三个格 id `capital:stablecoin`、`capital:etf`、`capital:etf-fallback` 与源名逐字照搬前）。复用
  `@capabilities/data-sources/ui` 的 `cellRow` / 频率行，开关写 `intelligence.setCellEnabled` /
  `intelligence.setCellSelection`，改档写 `intelligenceSources.saveProfile`（经平台
  `invokeRegisteredMethod` 查生成路由表，不写产品 id）；读 `intelligenceSources.getSettingsView` /
  `listProfiles` 与 `intelligence.readCellEnabled`。写入 payload 与旧屏逐值相等。
- **旧设置入口这一轮不切换**（S10 才切）：产品 `SourcesSettingsPanel` / `BusinessSettingsView` 与文案表一行
  未改，旧屏照常可用。等价证据：`products/market-intelligence/desktop/settings/intelligence-sources/fundsLedgerSettings.equivalence.test.tsx`
  （同一份数据下新旧 capital 卡的 DOM 逐项相同；切换与改档的写入 payload 相等）。
- 文案：三格卡头在旧屏里是中文字面量（英文界面也显示同一份），搬包按原样进两语表（en-US 同字）——
  这是「零变化」的代价；要本地化是另一笔可见变化，归界面设计复签。
- 已知待接：源被关掉时整行是「打开该源配置」的跳转，旧屏由产品传 `onOpenSourceConfig`；设置中心壳
  （`settings-hub`）当前只传 `onState`，需在 S10 前把该回调（或到通用「数据源」入口的导航）传给模块设置面，
  否则禁用行在设置中心里会是一个无动作的 role=button（不造假控件的处理是缺回调时不该把它画成按钮，
  这要等壳的导航口定下来一起收）。

## 已知不自足（下一手别把包当完整搬走）

- **卡片的部分布局仍在产品** `products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css`
  （约 131 行命中 capital：`.mi-capital-conditions` 及 `__header`/`__flow-head`/`__content-row` 等，
  加 `--mi-dashboard-capital-content-column-gap`、`-row-gap`、`-summary-allocation` 三个页面级变量）。
  本包三个自有 CSS 对这些变量引用 0 处。**到期条件**：卡片出现第二个消费方，或页面样式表拆分时——只移
  规则、一条声明都不改，逐选择器核层叠顺序，报用户看。
- `etfFlowStaleAfterMs`（96h）**已由本包 `browser.ts` 持有**（全仓唯一一处数字）；产品
  `contracts/marketPulse.ts` 已反向从 `@capabilities/funds-ledger/browser` 取这一颗，产品
  `marketPulsePolicy.etfStaleAfterMs` 只转出它（渲染层与装配的取值路径不变）。因此 C8 判据
  「删掉整包产品照常启动」对本包**暂不成立**。**到期条件**：C8 前把阈值收进平台契约，或产品留一份、包内注入。
- **卡片样式依赖页面级变量**：包内 UI 引用 7 个 `--mi-dashboard-*`（`muted`、`line`、`text`、`chart-dxy`、
  `chart-gold`、`etf-flow-axis-width`、`etf-flow-chart-height`），定义都在产品
  `pages/intelligence/sampleMode.css` 的深浅两套里。换壳时不带这些变量，卡片与柱子会失色/透明且不报错。
  到期条件与上一条相同。
- 例外一条已随卡搬走：`.mi-capital-conditions__chart-day i` 的 `height: var(--mi-flow-height)` 那一整行
  （柱形四条声明）现在在 `ui/capitalFlowChart.css`，产品 `cryptoDashboard.css` 只剩删除；层叠顺序经界面设计
  核对（同元素另 6 条属性选择器特异性更高，包内无同权重竞争）。
- `sourceAvailability.css`（产品共享样式）由产品页级加载，包内不复制。**到期条件**：提到 `platform/ui` 或
  `shared-ui` 时连 derivatives 一起收（它也在用）。
- `SignalDetail` / `SignalReadIssue` 走 provider 槽位（缺 provider 抛具名错，不许空块）。**到期条件**：第二只
  能力包也要用、或 `capabilities/shared-ui/` 建立时，把组件本体连同 CSS 提进公共件并删槽位。
- `toSignalAnalysisBadge` 已随 `capabilities/shared-contracts` 收（`e1882078f`），产品 `contracts/signalAnalysisBadge.ts`
  留 re-export 壳；`SIGNAL_ANALYSIS_UNRECORDED_REASON` 单份、措辞与 badge 档位不变。

维护者：殿开发（共享文件唯一写者）；本包 `capability.manifest.ts`、`index.ts`、`agents/`、`skills/`
由未羊单写。
