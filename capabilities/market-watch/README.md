# market-watch（子鼠 · 行情观察台）

行情观察能力包：行情源解析、行情读数与存储、跨资产观察、K 线与背离、市场状态触发判据与记录，
以及子鼠（`zodiac-rat`）的角色声明、skill 与设置面（quotes 美元/黄金主备四格）。W2 整包迁移
（2026-12-19）按 ①–⑧ 层落地，每层单独一笔、可单独回退。

## 管什么 / 不管什么

- **管**：Binance 现货与 CoinGecko 行情解析；行情源（Twelve Data 合成的美元/黄金序列、
  RealMarketAPI 真实美元指数）的采集/快照/存储/拒绝；跨资产（`cross-asset`）五腿读口、运行期与
  存储；`market-candles` 服务；`divergence` 查询；行情与市场状态的纯策略/信号闭包、记录表、周档
  作业；跨资产/背离面板、行情卡、图表纯件与两语文案；子鼠 agent 声明与 `market-state` skill；
  quotes 四格设置面。
- **不管**：站点目录、凭据、限额与源健康底座（`capabilities/data-sources`，且底座不许反向 import
  本包）；**判读规则引擎与规则文件**（`classifyMarketStructureMetric`、`evaluateMarketStructureRules`
  等全留 `capabilities/intelligence/judgement/`，按架构师 §3.4.3 裁决，本包不拥有、不转出）；
  `macro-market` 宏观序列半（rates/daily/treasury 登记与 `macro-rates/*`，归
  `capabilities/macro-research`）；产品页面挂载、看板布局、IPC 注册/装配与角色名册（C3 前仍在产品）；
  其它能力包的域。

## 公开入口

- **`index.ts`** — 主进程/服务入口（`@capabilities/market-watch`）。只导出服务与契约，
  不导 `.tsx`/CSS。转出：manifest 与角色声明、两支行情 parser、`marketQuoteSeries` 与
  `macroMarketStore`、`macro-market` 行情半读口/运行期、`cross-asset` 读口/运行期、`market-candles`
  服务、`divergence` 查询、`signals/` 判据、`store/` 记录表、`jobs/` 周档作业与
  `analysis/analysisSchedulePolicy`。
- **`browser.ts`** — 浏览器安全纯值入口（`@capabilities/market-watch/browser`）。只收传递闭包里
  无 `node:`、无 store/采集器的纯契约与纯判据；含 store 的读口与运行期不进这里。渲染层可达的产品
  旧路径转发壳指向它；`crossAssetSnapshotQuery` 等也走这里，避免渲染测试经主入口拉进 `node:sqlite`。
- **`ui/index.ts`** — 渲染层组件入口（`@capabilities/market-watch/ui`）。只做转出，不写组件、
  不做注册：面板与图表件、hooks/store、`DashboardCellState`、读口客户端类型、`i18n` 表与
  `settings/QuotesSourceSettings`（文件名即导出名，设置中心按 manifest 的 `component` 懒加载）。
- **`capability.manifest.ts`** — 能力包声明（当前 version 10，纯数据）：`id: 'market-watch'`、
  `name` 两语、`dependsOn: ['event-watch']`（取公开入口 `/browser` 读日历）、`agents`（唯一真源
  `agents/roles.ts`）、`sources`（四个源项，后两条带 `parser` 指针）、`texts: { module: './i18n/index.ts' }`、
  `settings`（`quotes`，`./settings/QuotesSourceSettings.tsx`，`sources` 两条）、
  `cards`（`cross-asset-observation` → `./ui/CrossAssetObservationPanel`）。
  version 8 补 `jobs`（周档平台调度）与 5 个公开读口 `entrypoints`（`queryCrossAssetSnapshot` /
  `getCrossAssetQueryFailure` / `queryMarketDivergence` / `queryUsEquityQuote` / `queryMacroMarketSnapshot` /
  `dashboardFeedStatus`，handler 指向 `public-query/marketWatchReadPorts.ts`，不写 `tool`）。
  jobs 另有 `market-intelligence.retain-market-candles`（5m 保留期清理，源关闭时从排期移除）。
- **`agents/roles.ts`** — 子鼠声明数据（`MARKET_WATCH_RAT_AGENT_ID = 'zodiac-rat'`，`lead`，标题
  `子鼠`，角色名 `行情观察台`，`color: 'sky'`，`order: 100`，`skills: ['market-state']`）。角色行由本包唯一声明，
  漂移由产品侧 `marketWatchPackageManifest.test.ts` 对齐。
- **`skills/market-state/SKILL.md`** — 子鼠的 instructions、可查读口（`get_cross_asset_snapshot`
  等）、状态表达与写法规则；产品 `contracts/agentSkills.ts` 指向这里。

## 统一端口（§4.1.20.6）与缺字段

`configureMarketWatchRuntime(ports)` 只收统一 `CapabilityRuntimePorts` 的窄口，靠统一端口自建整套运行时：

- 平台字段走 `ports.*`：`productId` / `dataDir` / `now` / `newId` / `jobRuntime` / `platformFetch` /
  `getNetworkSettings` / `createPlatformWebSocket` / `getTimeZone` / `ipc.register` / `notifications.submit` /
  `analysisRepository` / `analysisCommands?.requestGroupCorrection` / `log`；
- 跨能力读口只走 `ports.readPorts.get(...)`：`data-sources`（源档案 / 凭据 / 请求治理队列）、
  `briefing`（`installBriefBackfill`）、`event-watch`（日历月查询）、`intelligence`（看板来源状态的
  FRED 健康经 `getSourceHealth` 批量读取）；`marketWatchReadPorts` 作为本包
  `readPorts` 导出，供别的能力经 `ports.readPorts.get('market-watch')` 取（含 `queryModuleSignals`
  与 `retentionStores`）；
- 自建：`macro-market.sqlite` store / runtime / live / snapshot / dashboard 来源状态；cross-asset store /
  index runtime / snapshot query / runtime 与 IPC 晚绑定状态；模块信号 producer 登记表；
  `market-state-regime.sqlite`（判读确认态）；保留期 store 目标；
- `ports.ipc.register` 自注册 manifest 11 条 IPC；周档与判读变化的账本读口走
  `ports.analysisRepository`，按组纠偏走 `ports.analysisCommands`（缺省时具名 fail-closed）。

- **IPC 自注册**：`configureMarketWatchRuntime` 收到 `ports.ipc` 时经 `ports.ipc.register` 注册
  manifest 声明的 11 条通道（8 条 cross-asset + 宏观市场快照 + 看板来源状态 + 背离公开查询）。
  cross-asset runtime/query/configuration 由统一装配 `wireCrossAssetFromRuntimePorts` 晚绑定登记，
  handler 每次调用现取。
- **保留期目标**：`marketWatchReadPorts.retentionStores()` 晚取 `{ macroStore?, crossAssetStore?,
  skipReasons }`；统一装配建好 store 后登记。`crossAssetStore` 打不开时
  `skipReasons.crossAsset = 'cross-asset-store-unavailable'`（`macro` 缺席记 `store-unavailable`），
  调用方在 `retain-market-history` 作业执行/启动时调用，不在 configure 时求值。

crossAsset 装配的唯一公开入口是 `wireCrossAssetFromRuntimePorts`（只收统一端口，无 `services` 块）；
产品 bootstrap 的 `wireCrossAsset` 旧接线、`jobs/marketWatchRuntimeWiring.ts` 与
`configureMarketWatchAnalysisPorts` 过渡入口已删除。产品工具的跨资产动作与情绪卡的 BTC 日收盘
各自经 `marketWatchCrossAssetOps` / `marketWatchReadPorts.readBtcDayClose` 晚取能力自建的运行期。
`capabilities/generated/capabilityReadPorts.ts` 的读口条目由生成器产出（殿开发重生成后生效）。

## 目录与关键文件

### `contracts/` — 纯契约（形状、枚举、策略常量）

- `crossAssetObservationContracts.ts` — 跨资产命令契约：`crossAssetMethods`、
  `crossAssetContractPolicy`（窗口 `1h/24h/7d`、knowledge、五腿）、`parseCrossAssetCommandResult`、
  `CrossAssetCommandResult` / `CrossAssetInput` / `CrossAssetQueryInput`。
- `crossAssetSnapshotValidation.ts` — 快照形状校验：`record`/`exact`/`utc`/`metric`/`legs`/`reading`/
  `lastClosedMap`/`relativeStrengthCrossings` 等逐层守卫。
- `crossAssetReadingStoryCopy.ts` — 跨资产读数故事两语表（`crossAssetReadingStoryIds` /
  `crossAssetReadingStoryCopy`），产品旧桥仍可用。
- `macroMarketSnapshotContracts.ts` — 行情快照公开策略与类型：窗口、caveat、live state、source
  failure、`MacroMarketSnapshotReading`、`MacroMarketSourceView`。
- `dashboardFeedStatusContracts.ts` — 看板来源状态：`dashboardFeedSourceIds`、失败码与原因、
  `DashboardFeedSourceStatus` / `DashboardFeedStatusView`、`dashboardFeedStatusPublicPolicy`。
- `marketDivergence.ts` — 背离策略与类型：`divergencePolicy`（pairs）、`divergenceLegIds`、
  `DivergenceLeg` / `DivergenceDirection` / `DivergenceBound` / `DivergenceRow`。
- `jobIds.ts` — 本包四条作业 id（`MARKET_STATE_WEEKLY_JOB_ID` 等，纯数据，manifest 与作业实现共用）。
- `marketWatchIpcMethods.ts` — 本包拥有的 10 条现网 IPC 方法数据（cross-asset 8 条 + 宏观市场快照
  + 来源状态）；`CapabilityManifest` 的 `ipc` 字段落地前先放这里，由 manifest 引用。
- 跨资产/行情/背离/来源状态契约经 `browser.ts` 转出；`jobIds.ts` 与 `marketWatchIpcMethods.ts`
  只走主入口（服务端/装配期用）。

### 美股个股行情（2026-12-23，数据层 + 读口，未接展示面）

- **源**：复用 `twelve-data-market`（不改 providerSites / generated 的手写内容；两语文案沿用现有）。
  只扩 `sources/entries.ts` 的 readinessNote 与 adapterConfig（`quoteEndpoint`、
  `usEquitySymbols`、`usEquityIntervals`）。`massive` 的 key 未拿到、未实测，**不登记**。
- **股票池**：`market-candles/usEquityUniverse.ts` 纯数据闭集（10 只：AAPL/MSFT/NVDA/GOOGL/AMZN/META/
  TSLA/AVGO/QQQ/SPY，带交易所、个股/ETF、两语名称）；池外回 `symbol-not-in-pool`。本轮不是设置项。
- **历史窗口**：复用 `get_price_candles`、`mi_candle_versions` 与 provider 级持久化限流器；粒度加 `5m`
  （回溯 7 个自然日、单次最多 500 根、只给已收盘根）与 `1d`（回溯 400 自然日）。5m 保留 120 天，
  `retain-market-candles` 作业按批清理；1d 不删。
- **报价**：新增工具 `get_market_quote` 与公开读口 `queryUsEquityQuote`（同一按需链）；单只报价、
  不落 K 线表，只在 `market_candles_meta` 留最新一条与取得时刻。TTL：交易时钟内 60 秒，
  休市/假日 6 小时。`state` 由 `evaluateEquityQuoteFreshness` 一处判：live（源声明实时 && 盘中 &&
  时刻≤刷新间隔）/ delayed（延时内或休市返回最近收盘，带 `delayReason`）/ stale（该更新没更新或
  源不给时刻）/ unavailable（无值 + failureCode）。`change`/`changePercent` 按价格与昨收本地统一算。
- **交易时段**：`usEquitySessionAt` 纯函数按 America/New_York 判 pre-market / regular / after-hours /
  closed / closed-holiday / unknown；日历只读 `@capabilities/event-watch/browser` 的交易日与
  closures（含半日市早收/假日），读不到或时刻不合法 → unknown，不猜。附 `closureKind`、
  `earlyClose`、`calendarBasis`。
- **不做**：本轮不做定时采集 job（Twelve Data 800/天额度已被合成美元采集占住，只剩约 158/天），
  报价与 5m/1d 全部按需拉取；不接展示面、不改辰龙看板、不动 C 类事件口径；不新增源设置界面。
- **AI 分析 / 每日简报纳入**：均为 **exclude**（按需报价与历史是查询工具，不是冻结事实；将来要当
  证据时逐条按 contextual 提 include；简报将来要加「美股收盘」行时另提 include）。

### 同源价读口（辰龙契约 §2.7，B1a）

- **美股腿**：`readUsEquityPriceAt` / `readUsEquityLivePrice`（`market-candles/usEquityPriceReading.ts`）。
  时点价取 `close <= at` 的最近根已收盘 5m bar，默认容差 5m，不看未来 bar；盘前 / 盘后 5m
  已实测当前 Basic key 不支持（`prepost=true` 403），如实回 `session-unsupported`，不跨时段补；
  休市 `session-closed`、日历坏 `session-unknown`；可选 `windowMs` 查 `at + windowMs` 是否跨休市
  （`window-crosses-close`）。现价只用 `/quote`：要求 `observedAt` 在当前时段开始之后且同一交易日，
  否则 `quote-pre-session` / `quote-stale`，不拿昨收或 5m bar 顶。
- **币现货腿**：`readCryptoSpotPriceAt` / `readCryptoSpotLivePrice`（`market-candles/cryptoSpotPriceReading.ts`）。
  只打 `api.binance.com` 现货 `/api/v3/klines`（5m）与 `/api/v3/ticker/24hr`，**不用 fapi 合约 K 线**；
  受 `binance-spot-market` 源开关约束，现价缓存 5 秒，源时刻过期回 `quote-stale`。
- **契约**：`capabilities/shared-contracts/instrumentPrice.ts`（`PriceBasis` / `PriceFailureReason` /
  `InstrumentPriceAtReading` / `LiveInstrumentPriceReading`）；公开读口挂在 `marketWatchReadPorts`
  上（`readUsEquityPriceAt`、`readUsEquityLivePrice`、`readCryptoSpotPriceAt`、`readCryptoSpotLivePrice`），
  未接线回 `not-wired`，不返回 `undefined`。统一入口与分发归 `event-trade`（B1b）。

### 行情 K 线模块（2026-12-26，P0 后端）

- **源**：`binance-futures-klines`（market-watch 名下、`collectionOwner: product`，provider `binance`）；
  数据行 `source_id` 用该源项。不复用 derivatives 的 `binance-futures-positioning`：那条是
  generic adapter 采集、不会被产品自有排期开关认领；分开后也各有各的配额窗口（15m/xau 与
  cross-asset 的 12 次/分钟不相交）。新源项未写 productText，显示名走注册表 fallback。
- **六档**：BTCUSDT / ETHUSDT × `1m/5m/15m/1h/4h/1d`，只写已收盘 bar 到现有
  `market-candles.sqlite` 的 `mi_candle_versions`（不重建表、不写 `mi_candle_live`）；保留期
  1m 30d / 5m 120d / 15m 180d / 1h 2y / 4h 5y / 1d 不删。`klineCollector` 每分钟按 UTC 收盘
  边界增量（只取该收的档），另有每轮最多一页的低优先级回补；**1m 暂用 REST 每分钟增量，
  WS 收盘事件是下一笔缺口**。
- **读口 IPC**：`intelligence.kline.query`（`klineContracts.ts` 的形状）返回已收盘 bars、
  `lastClosed`、`nextCloseMs`、`coverage`、`gaps`、`retentionDays`、`asOfMs` 与同源 fapi
  `quote`；整段早于保留期 `empty+before-retention`，部分跨保留期给可画部分 + `retention-clipped`，
  断档只算中间缺的已收盘 bar；quote 失败只影响 quote。
- **实时未收盘柱**：`intelligence.kline.query` 可选 `forming`（同一 fapi `limit=1` 的当前未收盘 bar；
  `closeTime > now` 才返回，不落库、不进 `bars`/断档/保留期；取不到或源关则省略）。quote 与 forming
  共用 8 秒短缓存，5 秒轮询下外呼 ≤14 次/分钟；加采集边界最坏 13 次/分钟仍 < 本源 30 次/分钟。
- **画线 IPC**：`intelligence.kline.drawings`（`list` / `save` / `delete`）；用户画线存独立
  `market-chart-drawings.sqlite`（`PRAGMA user_version=1` 幂等迁移，只有 `origin='user'` 的
  `chart_user_drawings`）；`aiLines` 恒为 `{state:'not-integrated'}`，P0 不接 `mi_trade_lines`。
  画线工具集合见 `USER_DRAWING_KINDS`（kind → 锚点数：画线库 70 种纯点位几何画线，1–7 点；
  旧 `horizontal` 1 点别名保留）；
  旧表的 kind CHECK 在不 bump `user_version` 的前提下幂等重建放宽，保留全部旧行。
- **作业**：`collect-market-kline`（每分钟）与 `retain-market-kline-candles`（每日）挂在
  `binance-futures-klines` 源下，源关掉 `removeSchedule`；源关时 handler 先查 profile，不外呼。
- **边界**：不改 `get_price_candles` 的美股路径；不碰 UI 文件；AI 分析与日报仍 `exclude`。

### `macro-market/` — `macro-market` 行情半（bar 族、采集、快照、存储、拒绝、session）

- `marketQuoteSeries.ts` — bar 族登记：`macroMarketBarSeries` / `macroMarketBarSeriesIds`（rates/
  daily/treasury 三族在 `capabilities/macro-research`，不在这里）。
- `macroMarketStore.ts`（+ `macroMarketStore.test.ts`、`macroMarketStore.retention.test.ts`）—
  共用 `macro-market.sqlite` 的 store：`createMacroMarketStore`、`macroMarketStoragePolicy`、类型
  `MacroMarketStore`/`MacroMarketPoint`/`MacroMarketAppendResult`/`MacroMarketRetentionResult`；
  retention 只剪 bar 族。store 实例只在产品装配处建一次，辰龙的宏观读层经公开入口取类型。
- `macroMarketPolicy.ts`、`macroMarketCollector.ts`、`macroMarketRequestPlan.ts`、
  `macroMarketReturns.ts`、`macroMarketLive.ts`、`macroMarketRuntime.ts`、`macroMarketJob.ts` —
  行情采集策略/请求计划/采集器/窗口收益/实时读数/运行期与作业接线。
- `macroMarketSnapshotQuery.ts`、`dashboardFeedStatusQuery.ts` — 看板与 agent 的快照/来源状态读口。
- `twelveDataTimeSeries.ts` — Twelve Data 时间序列适配。
- `realMarketApiPolicy.ts`、`realMarketApiRequestPlan.ts`、`realMarketApiCollector.ts`、
  `realMarketApiTimeSeries.ts`、`realMarketApiTransport.ts`、`realMarketApiResponseFixtures.ts`、
  `realMarketApiDxyRuntime.ts`、`realMarketApiDxyJob.ts` — RealMarketAPI 真实美元指数路径
  （策略/请求/采集/传输/夹具/运行期/作业）。
- `dollarIndexSeries.ts`、`dollarIndexSynthesis.ts` — 美元指数（DXY）腿合成与缺失项
  （`missingDollarIndexTerms` / `synthesizeDollarIndex`）。
- `goldLivePolicy.ts`、`goldLiveRuntime.ts`、`goldLiveStream.ts`、`goldLiveTestKit.ts` — 黄金实时
  流策略、运行期、流与测试夹具。
- `macroLegSessionCalendar.ts`、`macroLegSessionRules.ts` — 各腿开市/收市 session（日历取自
  `@capabilities/event-watch/browser`）。
- `sourceRefusalRegistry.ts`、`sourceRefusalNotifier.ts` — 源拒绝登记与通知（不引产品通知键/动作）。
- `marketWatchIdentity.ts` — `MARKET_WATCH_PRODUCT_ID`（片段拼接满足 G2）与
  `MARKET_WATCH_NOTIFICATION_EVENT_IDS`。

### `cross-asset/` — 跨资产五腿读口、运行期与存储

- 读法与算法：`crossAssetReading.ts`（五腿读法策略/场景/`resolveCrossAssetReading`）、
  `crossAssetAnalytics.ts`、`crossAssetAnalysisWindows.ts`、`crossAssetMacroCurves.ts`、
  `crossAssetPolicy.ts`、`closesAtUtcDay.ts`。
- 快照与存储：`crossAssetSnapshotQuery.ts`、`crossAssetStore.ts`、`crossAssetLeaseStore.ts`、
  `crossAssetBackfill.ts`、`crossAssetCrossingDropLog.ts`、`marketStateUnjudgedLog.ts`。
- 来源与运行期：`binanceCrossAssetClient.ts`、`binanceCrossAssetStream.ts`、
  `crossAssetIndexSource.ts`（真指数/代理/不可用三态）、`crossAssetIndexFeed.ts`、
  `crossAssetIndexSession.ts`、`crossAssetIndexRuntime.ts`、`crossAssetIndexJob.ts`、
  `crossAssetRuntime.ts`、`crossAssetLegSession.ts`、`crossAssetSourceConfiguration.ts`、
  `crossAssetInterfaceTest.ts`。
- `crossAssetWiring.ts`（+ `crossAssetSignalMount.test.ts`）— 跨资产装配（2026-12-21 从产品
  `wiring/crossAsset.ts` 迁入）：源配置、库、Binance 客户端、指数运行时、快照查询、IPC 与三条
  市场状态信号 producer 的挂载；公开入口只有 `wireCrossAssetFromRuntimePorts`，旧的产品结构端口
  装配只作包内实现细节，不再导出。

### `market-candles/` — K 线

- `marketCandlesProviderPolicy.ts`、`marketCandlesRateLimiter.ts`、`twelveDataCandlesClient.ts` —
  提供方策略、限流与 Twelve Data K 线请求。
- `marketCandlesStore.ts` — K 线存储。
- `priceCandlesService.ts`、`priceCandlesAccess.ts` — K 线服务与对外读口。

### `divergence/` — 背离

- `marketDivergenceQuery.ts` — 背离查询（读数策略/类型在 `contracts/marketDivergence.ts`）。
- `priceLegReading.ts` — 价格腿读数。

### `public-query/` — 公开读口与域投影

- `marketWatchReadPorts.ts`（+ `.test.ts`）— 公开读口稳定入口：跨资产快照（读能力自建运行期并复核
  形状）、跨资产失败原因、背离规则（六腿由平台查询分发拼好传入）、美元/黄金宏观市场快照、看板
  来源状态、BTC 日收盘读口、模块信号查询与保留期目标；不导出晚绑定 setter。
- `marketWatchRuntimeAccess.ts` — 统一配置建立后的跨资产动作/配置/BTC 日收盘晚绑定访问口，
  供产品工具与情绪卡读取，不另建 store/runtime。
- `crossAssetFailureReason.ts`（+ `.test.ts`）— 跨资产读失败原因（未接线 / 抛错 / 校验拒）。
- `crossAssetFactProjection.ts`（+ `.test.ts`）— 跨资产快照 → 价格与相对收益事实。
- `crossAssetDomainCaveats.ts`、`crossAssetDiagnostics.ts` — 域 caveat 与跨资产诊断日志。
- `divergenceFactProjection.ts`（+ `.test.ts`）— 背离事实投影 `pushDivergenceFacts`（全仓唯一一份；
  原样搬到本包，`marketStateSnapshot` 改引它）。
- `marketWatchSourceAccess.ts`（+ `.test.ts`）— 分析来源访问矩阵里归本能力的行：跨资产域行、
  `twelve-data-market` 源行、持仓源上的跨资产 IPC 引用。

### `ipc/` — 本包拥有的 IPC handler

- `registerCrossAssetIpc.ts`（+ `.test.ts`）— `createCrossAssetIpcHandlers(deps)` 按方法名拆出 8 条
  cross-asset handler；旧 `registerCrossAssetIpc` 整条注册入口已删除，11 条通道由 configure 经
  `ports.ipc.register` 统一自注册。
- `macroMarketIpc.ts`（+ `.test.ts`）— `createMacroMarketSnapshotIpcHandler` 与
  `createDashboardFeedStatusIpcHandler` 两条读 IPC handler（以及 `registerMacroMarketReadIpc`
  注册入口）；原注册壳在 `capabilities/macro-research/ipc/registerMacroMarketIpc.ts`，撤旧由
  Chief 排期。

### `signals/` — 市场状态纯判据与规则名

- `marketStateSharpMove.ts` — 急动判据：`sharpMovePolicy`、`evaluateSharpMove`、
  `SharpMoveDecision`（`passed`/`quiet`/`unreadable`/`window-discontinuous`）。
- `marketStateRelativeStrength.ts` — 相对强弱穿越：`relativeStrengthCrossingPolicy`、
  `relativeStrengthCrossovers`、`confirmedRelativeStrengthCrossings`、`latestCrossingsPerKind`。
- `marketStateRuleNames.ts` — 规则名与理由码（`marketStateRuleNames`、`MarketStateRuleReasonCode`）。
- `marketStateLegRecovery.ts` — 腿可用性与恢复判定（`judgeMarketStateLegRecovery`）。
- `marketStateRegimeConfirmation.ts` — 换档确认判定（`decideRegimeConfirmation`）。
- `marketStateRegimeClosedLegs.ts` — 收市腿下的换档判定（`decideRegimeUnderClosedLegs`，
  `MINIMUM_FRESH_LEGS_TO_FLIP = 2`）。

### `store/` — 市场状态记录表（传入 `DatabaseSync`，不自建实例）

- `marketStateLegStatusStore.ts` — 腿状态表（`marketStateLegStatusPolicy`、创建/读取）。
- `marketStateRegimeEventStore.ts` — 换档事件表（`marketStateRegimeEventPolicy`）。
- `marketStateDetailFacts.ts` — 从库读详情/轨迹/判读（`marketStateDetailOf`/`marketStateTraceOf`/
  `marketStateJudgedOf`）。
- `marketStateStepNames.ts` — 步骤 id 表（渲染层可达纯表，走 `/browser`）。
- `marketStateWorkLogContentOfRun.ts`、`marketStateRuleWorkLogContent.ts` — 运行/规则的工作记录投影。

### `jobs/` — 周档作业

- `marketStateWeeklyRegimeJob.ts` — 作业 id（`${MARKET_WATCH_PRODUCT_ID}.marketStateWeekly`）、
  策略、周触发键（`marketStateWeeklyTriggerKey`）、定义（`marketStateWeeklyDefinition`）与注册
  （`registerMarketStateWeeklyJob`）。

### `analysis/`

- `analysisSchedulePolicy.ts` — 分析时段槽（`asia`/`europe`/`us`）、触发键映射与每日宏观触发
  策略；作为读口闭包随包，产品分析编排本身仍留产品。
- `traceabilityOwners.ts`（+ `traceabilityOwners.test.ts`）— 口径溯源的 owner 装配：把本能力与
  data-sources 的策略常量、函数引用注册进平台 `configureTraceabilityOwners`，由 `index.ts` 导出
  `registerTraceabilityOwners` 供装配期调用。

### `sources/` — 行情解析器

- `binanceSpotMarketParser.ts`（+ `binanceSpotMarketParser.test.ts`）— 解析 Binance 24h ticker。
- `coingeckoMarketParser.ts` — 解析 CoinGecko global 与 `normalizeCoingeckoUpdatedAt`。
- manifest `sources` 的 `parser` 指针指到这两支；站点/凭据/限额仍归 `capabilities/data-sources`。

### `ui/` — 渲染层组件、纯展示与纯计算

- 面板与卡片：`CrossAssetObservationPanel.tsx`(+`.css`)、`DivergencePanel.tsx`(+`.css`)、
  `CrossAssetReadingLine.tsx`、`CrossAssetLiveBadge.tsx`、`CrossAssetStatusHeading.tsx`、
  `CrossAssetQuoteLegStatus.tsx`、`crossAssetStatusRows.tsx`、`CrossAssetConnectionTest.tsx`。
- 图表：`CrossAssetReturnChart.tsx`、`CrossAssetEventLabelBand.tsx`、`crossAssetChartCrossings.ts`、
  `crossAssetChartLines.ts`、`crossAssetChartSize.ts`、`crossAssetChartTheme.ts`、
  `crossAssetChartWindow.ts`、`crossAssetEventFamilies.ts`、`crossAssetEventLabelLayout.ts`、
  `crossAssetEventLines.ts`、`crossAssetMarketEventLines.ts`、`crossAssetReturnChartOptions.ts`。
- 数据/格式/状态：`crossAssetFormat.ts`、`crossAssetFreshness.ts`、`crossAssetRowSource.ts`、
  `crossAssetStatusHint.ts`、`crossAssetStatusLightTone.ts`、`crossAssetStatusRegistry.ts`、
  `crossAssetTextKeys.ts`、`crossAssetWindowReturns.ts`、`crossAssetWindowStaleness.ts`。
- hooks/store：`crossAssetObservationStore.ts`、`useCrossAssetObservation.ts`、
  `useMacroMarketSnapshot.ts`、`useMacroRatesSnapshot.ts`、`useChartVisibilityPause.ts`、
  `useCrossAssetEventLines.ts`、`useNearViewport.ts`。
- 产品件收口：`DashboardCellState.tsx`(+`sourceAvailability.css`)、`dashboardReadTrace.ts`。
- 类型与文案：`divergenceView.ts`（背离视图类型，本包自定）、`divergenceText.ts`、
  `readingClients.ts`（`CrossAssetObservationClient`/`MacroMarketSnapshotClient`/
  `MacroRatesSnapshotClient` 结构类型，挂载处注入；面板不 import 产品 IPC 客户端）。
- 面板的客户端、身份徽记（`identity`）、日历（`calendar` 可选）均由挂载处按 props 注入，文案读
  包内 `i18n/`，不反向 import 产品。

### `i18n/` — 两语文案表

- `tables.ts` — 展平点分键的两语表（跨资产/背离面板与设置文案；迁移时与 `productText` 逐字相同）。
- `index.ts` — `useMarketWatchText()`、`useMarketWatchTextKey()`、`resolveMarketWatchText()`、
  `formatMarketWatchText()`、`marketWatchText`；`{name}` 占位替换，未知键空串。
- `i18n.test.ts` — 两语键集必须相等。

### `settings/` — S6 quotes 源项设置（美元/黄金主备四格）

- `QuotesSourceSettings.tsx`(+`QuotesSourceSettings.test.tsx`) — 四格设置面；行控件复用
  `capabilities/data-sources/ui`；读写只走 `invokeRegisteredMethod`，不出现产品 id/import。
- `marketWatchSettingsModel.ts`(+`marketWatchSettingsModel.test.ts`) — 格键与源 id 模型
  （`quotes:usd`→`realmarketapi-market`、`quotes:usd-fallback`→`twelve-data-market`、
  `quotes:gold`→`realmarketapi-market`、`quotes:gold-fallback`→`twelve-data-market`）。
- `marketWatchSettingsClient.ts` — 注册方法调用封装；`marketWatchSettingsText.ts` — 设置文案。
- 设置中心按 `manifest.settings` 的 `component` 懒加载（生成装载表
  `capabilities/generated/capabilitySettingsLoaders.ts` 有 `market-watch/quotes`）。

## 仍留产品侧 & 到期条件

- **旧路径转发壳**：产品侧 market-watch 旧壳（原 `contracts/`、原 intelligence 目录下的市场域子目录、
  `desktop/features/industry/{cross-asset,divergence}/` 等）已随 C8 清理删除，消费方直取
  `@capabilities/market-watch` / `/ui` / `/browser`；不再保留转发壳。
- **未搬的市场状态触发/信号（留产品）**：`marketStateWeeklyRegimeTrigger.ts`、
  `marketStateSignals.ts`、`marketStateRangeBreak.ts`(+`Reader`)、`attachMarketStateRangeBreak.ts`、
  `attachMarketStateReadingChange.ts`、`attachMarketStateSignals.ts`、`marketStateReadingChange.ts`、
  `marketStateTickReading.ts`、`marketStateNotifiers.ts`、`marketStateNotificationWiring.ts`、
  `marketStateRegimeNotification.ts`、`moduleSignalQuery.ts`。阻塞在产品契约/端口：
  `contracts/moduleSignal`（`moduleSignalPolicy` 闭集）、通知事件键
  （`contracts/marketStateNotificationEvents`）、分析编排
  （`contracts/marketAnalysisContracts`、`analysisTriggerSourcePolicy`）。**到期条件：上述契约/端口
  迁出或开放后随 ⑤ 收口**。
- **IPC 注册与产品装配**：`macro-market/ipc/registerMacroMarketIpc.ts`、`bootstrap.ts`、`intelligenceModule*.ts`、
  看板挂载页（`CryptoIntelligenceDashboard.tsx` 等）。产品绑定部分（IPC、页面挂载、共享 7 文件）
  留产品/由殿开发落，不在能力包内。产品 bootstrap 目前仍经 `registerMacroMarketIpc` /
  `registerIntelligencePublicQueryIpc` 注册 `intelligence.macro.marketSnapshot.query`、
  `intelligence.macro.dashboardFeedStatus.query`、`intelligence.queryMarketDivergence` 三条与能力
  自注册重叠的通道，须在 `platformCapabilities` 加入 `market-watch` 的同批删除。
  **到期条件：C3 名册与装配切换、C8 删旧。**
- **宏观序列半（不归本包）**：`macroMarketSeries.ts` 的 rates/daily/treasury 三族、
  `treasuryTgaHistory.ts`、`macroMarketMetricWindowSink.ts`、`macro-rates/*` 归
  `capabilities/macro-research`（W3 辰龙），产品旧路径为转发壳或未动。
- **产品文案表**：`productText` 的 `crossAsset`/`divergence` 整棵子树已删，仅余
  `dashboard.crossAsset.assets`（`AnalysisDashboardCalendarCard` 读）；若后续搬这块资产字典，
  到期条件为日历卡改用包内资产名并删该键。
- **旧设置入口/旧抽屉**：这一轮不切换、不删，`settings/quotes` 已声明但未接管旧屏；**到期条件：
  S10 统一收口**。
- **界面可见面**：W2 迁移零可见变化，由界面设计复签。

维护者：殿开发。
