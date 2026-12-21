# derivatives（戌狗 · 合约赌坊）

永续持仓量与资金费率这条线的能力包：三域（合约拥挤度 / 持仓 / 资金费率）的采集、解析、存储、读口；
合约域契约与形状；驾驶舱服务侧的读数拼装与运行期；驾驶舱卡面与抽屉、永续持仓面板、按需读 hooks；
源项设置面；两语文案、戌狗角色声明与 `positioning` 技能。

## 管什么 / 不管什么

- **管**：
  - **源项与采集**：`sources/`（G11-4 的持仓/费率解析器与两支 funding fixtures）、
    `futures-crowding/`（多空比 / 足迹 / 清算地图）、`open-interest/`、`funding-rate/`；
  - **数据与契约**：`contracts/`（合约域契约、常量、纯函数、按需读方法 id、身份/作业 id、
    情绪五档注入端口）、`store/`（四个域存储与 SQLite 表）、`cockpit/`（驾驶舱服务侧）、
    `model/`（页面与驾驶舱共用的纯展示模型）、`analysis/`（持仓分析档位与两条信号 producer）、
    `signals/`（持仓/费率信号通知出站）；
  - **渲染面**：`ui/`（驾驶舱卡面 `CockpitCard`、抽屉 `CockpitDrawer` 与分段/表盘/热图/爆仓柱、
    永续持仓面板 `PositioningPanel`、图表、读数 hooks 与按需读客户端）、`settings/`（S4 的源项配置面）；
  - **文案与身份**：`i18n/` 两语码表、`useDerivativesText()` 与信号通知句子骨架、`agents/roles.ts`（戌狗单 lead）、
    `skills/positioning/SKILL.md`；
  - **声明**：`capability.manifest.ts`（sources / settings / agents / cards / surfaces / texts）。
- **不管**：
  - 产品壳与挂载：`CryptoIntelligenceDashboard` 的看板位置与布局、格级启停、页面级配置抽屉/设置入口、
    页面级读数 hook 的调用（`useDashboardOpenInterest` / `useDashboardFundingRateHistory` 等）；通用
    分析运行器（`@platform/ai/analysis-run`）与产品级结论发布/时间线展示；
  - 站点级数据源：`binance` / `0xrouter` 的站点目录、凭据、限额、连接测试、健康、运行记录与来源树/站点详情
    都在 `capabilities/data-sources/`；本包**不得反向被 data-sources import**（G11），本包也不得 import 产品；
  - 平台：jobs 运行时、存储底座、模型调用、通知、留痕机制、平台设置；共享 7 文件由殿开发统一写；
  - 其他能力：不 import `sentiment`（双向 0 import）；`fearGreedSnapshotPolicy` 在包内 0 命中，情绪档位只经
    `contracts/sentimentBucketPort.ts` 注入；
  - 本包有 `entry/`（`configureDerivativesRuntime.ts`：生产装配入口，统一端口下按 `ports.dataDir` 自建读口）；
    **没有** `jobs/`、`health/` 目录：采集作业的注册与运行仍由产品
    `registerIntelligenceJobs.ts` / `service/bootstrap.ts` 接线，源级健康在 data-sources；
    `manifest.jobs` 已声明合约拥挤度三条采集作业 id，`manifest.entrypoints` 已声明两个工具入口与八条公开读口
    （读口 id 对齐 `contracts/publicQueryMethods.ts` 的按需读方法，实现经本包 `index.ts` 导出）。

## 入口与声明

### 公开入口面（有什么、为什么没有别的）

| 入口 | 现状 | 说明 |
|---|---|---|
| `index.ts` | **有**，唯一运行时公开入口（主进程/服务） | 按域转出契约、三域采集/读口/存储、驾驶舱服务侧、文案码表与 manifest；不导出 `.tsx`/CSS，**不得被包内文件 import**；渲染层不能取它（会拖进 `node:sqlite`/`node:crypto`） |
| `browser.ts` | **有**，浏览器安全纯值入口 | 转出纯契约（`openInterestHistory`、`openInterestPositioning`、`fundingSignFlip`、`positioningStorageStandard`）与 `analysis/positioningProfile`；渲染层可达的产品契约壳只从这里取（避免 `node:crypto`/`node:fs` 进渲染包；G15 守卫保证闭包无 node/react/antd 且不引自己的 `index.ts`） |
| `ui/index.ts`（`@capabilities/derivatives/ui`） | **有**，唯一渲染层公开入口 | 转出驾驶舱与永续持仓组件、模型、hooks、契约、i18n、`settings/` 的公开组件；主进程不得 import（G12） |
| `settings/` | **有**（S4） | 源项设置界面；公开组件经 `ui/index.ts` 转出，不新增第三个别名；产品旧业务设置分支已按 S9 撤出，产品侧设置抽屉切换到 `settings-hub` 属 S10（不在本包） |
| `agents/roles.ts` | **有** | 戌狗（`zodiac-dog`，lead，合约赌坊 / Contract desk，teal，order 1100，avatar `assets/avatars/zodiac-dog.jpg`，技能 `positioning`）纯数据声明；无小弟 |
| `skills/positioning/` | **有** | 戌狗 `SKILL.md`（四步法）与它的静态守卫 |
| manifest `sources` | **已声明 3 条** | `binance-futures-positioning`（带 parser）、`0xrouter-futures-long-short-ratio`、`0xrouter-futures-liquidation-map`（后两条按需读、无 parser） |
| manifest `settings` | **已声明 1 条** | `contract-sources`（源项配置），绑定上述三个源项 |
| manifest `cards` / `surfaces` | **已声明** | 卡：`contract-cockpit`（`./ui/cockpit/CockpitCard`）、`perpetual-positioning`（`./ui/positioning/PositioningPanel`）；抽屉：`contract-cockpit-drawer`（`./ui/cockpit/CockpitDrawer`） |
| manifest `texts` | **已声明** | `./i18n/index.ts`（两语码表 + `useDerivativesText()`） |
| manifest `jobs` | **已声明 3 条** | 合约拥挤度三项采集作业（`FUTURES_CROWDING_JOB_IDS`），迁移期 id 沿用产品前缀；平台生成装配读这份清单 |
| manifest `entrypoints` | **已声明 10 条** | 工具入口 `get_open_interest_history` / `get_funding_rate_history`（带 `tool`/`handler`），以及公开读口 `query_funding_rate_history` / `query_open_interest_history` / `query_long_short_ratio` / `query_liquidation_map_reference` / `query_footprint_density` / `query_cockpit_readings` / `query_cockpit_extras` / `query_futures_crowding_snapshot` |
| `browser.ts` 之外的别名 | **无** | 不新增 `@capabilities/derivatives/<别的>` 跨根别名；`@capabilities/derivatives/browser` 是 G3 显式放行的唯一纯值入口 |

### 关键文件

- `capability.manifest.ts` —— 能力包唯一声明（纯数据，`version: 9`）：`id: 'derivatives'`；name
  「合约赌坊 / Contract desk」；`dependsOn: ['market-watch', 'funds-ledger', 'event-watch']`（驾驶舱现价与分析快照的公开读口）；`analysis.hooks` 指 `./analysis/hooks.ts`；`sources` 三条、`settings` 一条、`agents` 取 `./agents/roles.ts`、
  `cards` 两条、`surfaces` 一条、`texts: ./i18n/index.ts`；`runtime.reads: ['event-watch', 'funds-ledger',
  'market-watch']`；`readPorts` 指向 `./index.ts` 的 `derivativesReadPorts`（嵌套 `funding` 键）；`ipc` 声明
  7 条公开查询通道（channel 与产品 `contracts/productServiceRoutes.ts` 既有值一致，零变化）。声明内容每变一次
  `version` 必须 +1，并重生成 `capabilities/generated/capabilityRegistry.ts`、`capabilitySettingsLoaders.ts`
  与 `capabilityReadPorts.ts`。
- `index.ts` —— 运行时入口（见上表）。主要转出：`parseBinanceFundingRatePayload`；`derivativesText` /
  `resolveDerivativesText` 等；contracts 全套；`futures-crowding` / `open-interest` / `funding-rate` 的
  client / refresh / read 与历史查询（`queryFundingRateHistoryAsync`、`queryOpenInterestHistoryAsync`）；
  `futuresCrowdingSnapshotQuery.ts` 的库快照读口（`createFuturesCrowdingSnapshotQuery` /
  `queryFuturesCrowdingSnapshotAsync`，原在产品的 `queryFuturesCrowdingSnapshot`）；
  `store/` 四个 store；`cockpit/` 的 `createCockpitRuntime` / `createCockpitExtrasQuery`；
  `analysis/` 的 `positioningProfile`、两条信号 producer 与 `projectFundingDomain`；`ipc/` 的按需读 handler
  （`registerDerivativesQueryIpc` 组合 7 条通道，含 `fundingQueryIpc.ts` 的资金费率/持仓历史 handler）；
  `contracts/fundingDomainQueryService.ts` 的最小结构接口；`public-query/derivativesReadPorts.ts` 的
  `derivativesReadPorts` / `configureDerivativesReadPorts` / `derivativesReadPortsConfigured`（manifest
  `readPorts` 的导出对象）与 `public-query/derivativesOwnedReadPorts.ts`（按统一端口自建读口：存储按
  `ports.dataDir`、传输按 `ports.platformFetch`、跨能力走 `ports.readPorts`）；`entry/configureDerivativesRuntime.ts`
  是生产装配入口（先调 `analysis/positioningSnapshot.ts` 的运行时核心，再绑定自建读口，渲染层闭包不经它）；`signals/` 的两条通知出站；
  `analysis/hooks.ts` 的分析钩子贡献；`analysis/positioningSnapshot.ts` 的 `buildPositioningSnapshot` /
  `configureDerivativesRuntime` 与运行时类型；manifest 与戌狗声明。
- `browser.ts` —— 浏览器安全入口，暴露纯契约与 `analysis/positioningProfile`（见上表）。
- `ui/index.ts` —— 渲染层入口，转出 `ui/cockpit/`、`ui/positioning/`、`ui/read/`、`ui/analysis/`、
  `ui/shared/`、`model/`、contracts、i18n 与 `settings/DerivativesSourcesSettings`。
- `analysis/` —— A5 持仓分析：档位 `positioningProfile` 与持仓/费率两条信号 producer；经 `index.ts`
  运行时入口与 `browser.ts`（仅 profile）转出；第 3 批分析钩子与 buildSnapshot 运行时见该目录表。
- `entry.test.ts` —— 入口守卫：运行时入口不碰 `.tsx`/CSS/react/antd、不转出 `./ui`；`ui/index.ts` 传递依赖
  无 node-only；包内文件不绕回自己的 ui 入口。
- `expiryRegister.test.ts` —— 到期棘轮：G11-4 残留清零、`fearGreedSnapshotPolicy` 0 命中、sentiment ↔
  derivatives 依赖单向（derivatives 不 import sentiment，sentiment 只经公开入口取）、产品转发壳已按 C8 删旧（0 存在）、README 端口/到期登记。
- `README.md` —— 本文件。

## 顶层目录逐项

### `contracts/` —— 合约域契约、常量与端口

| 文件 | 管什么 / 导出 | 备注 |
|---|---|---|
| `footprintDensity.ts` | 足迹密集带策略 `footprintDensityPolicy`、`FootprintPriceBand` / `FootprintDensityResult` 形状、覆盖判据 `coversWindow`、形状判定与 `footprintUnavailable` | 产品 `contracts/footprintDensity.ts` 转发壳已按 C8 删除 |
| `longShortRatio.ts` | 多空比策略 `longShortRatioPolicy`（三条序列、7 天窗口、缺口上限、限流码）、`LongShortRatioResult` 与点形状、覆盖/缺口判据 | 产品 `contracts/longShortRatio.ts` 转发壳已按 C8 删除 |
| `liquidationMapReference.ts` | 清算地图估算参考层 `liquidationMapReferencePolicy`（7 天、只取 Binance、估算标记）、`LiquidationMapReferenceResult` 与档位校验 | 产品 `contracts/liquidationMapReference.ts` 转发壳已按 C8 删除 |
| `cockpitRisk.ts` | 驾驶舱风险尺：`clusterLiquidationBands`、`cockpitRiskReading`、`cockpitPriceRuler`、`niceStep` 与对应类型 | 产品 `contracts/cockpitRisk.ts` 转发壳已按 C8 删除 |
| `cockpitDialScales.ts` | 合约三只弧表刻度表：`riskDistance`、`volatility`、`volatilityEdges` 与 `cockpitDialScales`（几何函数在平台 `platform/ui/dial/scale.ts`） | 渲染层经 `ui/index.ts` 取，服务侧 `cockpit/cockpitDials.ts` 取包内同一份 |
| `openInterestHistory.ts` | 持仓历史策略 `openInterestHistoryPolicy`（7d/24h 窗口、分页/桶、端点）、窗口与形状校验 | 渲染层经 `browser.ts`；产品壳 `contracts/openInterestHistory.ts` 指 `/browser`（C8） |
| `openInterestPositioning.ts` | 持仓定位状态机 `positioningPolicy` / `resolvePositioningState`、六档定位 id、爆仓提示与条形形状 | 渲染层经 `browser.ts`；产品壳指 `/browser`（C8） |
| `fundingRateHistoryContracts.ts` | 资金费率历史读口形状 `FundingRateHistoryResult`、8 小时结算点与精度策略 `fundingRateHistoryPolicy`、校验函数 | 产品 `contracts/fundingRateHistoryContracts.ts` 转发壳已按 C8 删除 |
| `futuresCrowdingReadPath.ts` | 拥挤度三源的采集/新鲜度节律 `FUTURES_CROWDING_CADENCE_MS` / `FUTURES_CROWDING_FRESHNESS_MS`、读源与存储写形状 | 包内 collector / reader 共用 |
| `futuresCrowdingFacts.ts` | 拥挤度快照事实键 `FUTURES_CROWDING_FACT_METRICS`、`densestFootprintBand`、`footprintDistancePercent` 与快照类型 | 供快照投影与图表 |
| `publicQueryMethods.ts` | 按需读方法 id：`DERIVATIVES_PUBLIC_QUERY_METHODS`（queryLongShortRatio / queryLiquidationMapReference / queryFootprintDensity / queryCockpitReadings / queryCockpitExtras / queryFundingRateHistory / queryOpenInterestHistory） | 包内客户端与 handler 只写方法 id，路由由平台 `invokeRegisteredMethod` 查生成表 |
| `fundingDomainQueryService.ts` | `FundingDomainQueryService`：funding 域投影需要的最小结构读口（资金费率历史、持仓历史，可选 `hasFuturesCrowding` / `queryFuturesCrowdingSnapshot` 四个成员） | 替代产品服务类型；产品把自己的查询服务对象直接作为实参传入，不建端口/注册 |
| `derivativesIdentity.ts` | 既有作业 id 与产品标识的值（由片段拼出，源码中不出现产品 id 字面量）：`DERIVATIVES_PRODUCT_ID`、`derivativesJobId`、`FUTURES_CROWDING_JOB_IDS` | 等 C3/C6 切注册表时随 manifest 收口；G2 守卫 |
| `sentimentBucketPort.ts` | 情绪五档注入端口：`registerSentimentBucketPolicy` / `sentimentBucketPolicy` / `resetSentimentBucketPolicyForTests` 与类型 | **必需端口**，未绑抛 `sentiment-bucket-policy-unregistered`；见「端口与到期」 |

同目录测试：`cockpitDialScales.test.ts`、`cockpitRisk.test.ts`、`footprintDensity.test.ts`、
`longShortRatio.test.ts`、`openInterestHistory.test.ts`、`openInterestPositioning.test.ts`。

### `futures-crowding/` —— 合约拥挤度三域（多空比 / 足迹 / 清算地图）

| 文件 | 管什么 / 导出 | 备注 |
|---|---|---|
| `binanceLongShortRatio.ts` | 直连币安三条多空比公开接口（`fapi.binance.com/futures/data/...`）：`binanceRatioPolicy`、`createBinanceLongShortRatioRead` | 按需读；产品/分析只走公开入口 |
| `futuresCrowdingRead.ts` | 0xRouter 按需读：请求构造（ratio / footprint / liquidation-map）、`futuresCrowdingWindow`、失败分类 `classifyFuturesCrowdingFailure`、`createFuturesCrowdingRead`、请求计数 | 按需读（`collection: none`）；币种/7 天窗口固定 |
| `futuresCrowdingReader.ts` | 读口：`createFuturesCrowdingReader`，把来源响应转成库读结果 | 包内与产品读口经入口 |
| `futuresCrowdingCollector.ts` | 采集作业工厂：`createFuturesCrowdingCollector`、`futuresCrowdingCollectionPolicy`、`cockpitCollectionPolicy`（4 小时作业共用） | 实际调度注册仍留产品 |
| `longShortRatioParsing.ts` | 多空比三条序列解析与窗口裁剪：`parseLongShortSeries`、`parseLongShortRatio`、`clipToWindow` | 纯函数 |
| `footprintDensityParsing.ts` | 足迹密集带解析与聚合：`parseFootprintAsset`、`aggregateFootprintBands`、`composeFootprintDensity` 与来源包络类型 | 纯函数 |
| `liquidationMapParsing.ts` | 清算地图档位解析：`readLiquidationLevels`、`parseLiquidationMapReference` | 只取 Binance 一项、估算 |
| `futuresCrowdingRead.test.ts` 等 | 同目录 `*.test.ts` 逐文件守卫（读口、解析、采集、reader 形状） | `pnpm exec vitest run capabilities/derivatives/futures-crowding` |

### `open-interest/` —— 永续持仓（名义额）

| 文件 | 管什么 / 导出 | 备注 |
|---|---|---|
| `binanceOpenInterestClient.ts` | 币安 `openInterestHist` + `klines` 客户端：`createBinanceOpenInterestClient`、`KlineRow` / `OpenInterestBarRow` / `OpenInterestClient` | 走 `platformFetch`，不直连网络 |
| `openInterestHistoryQuery.ts` | 永续持仓历史读口 `queryOpenInterestHistoryAsync`：按 24h/7d 折桶、按需带日收盘与爆仓提示；只读 `store.read`，不采集 | B1 从产品 `public-query/` 迁入；产品旧路径为转发壳；纯模型用例随迁 |
| `openInterestRefreshService.ts` | 持仓刷新服务：`createOpenInterestRefreshService`、`openInterestCollectionPolicy`、冷启动分页 `coldStartPages` / `isColdStartWithinPageCap` | 冷启动页数上限；产品作业调用 refresh |
| `binanceOpenInterestClient.test.ts`、`openInterestHistoryQuery.test.ts`、`openInterestRefreshService.test.ts` | 随包用例 | 见 `pnpm exec vitest run capabilities/derivatives/open-interest` |

### `funding-rate/` —— 资金费率历史

| 文件 | 管什么 / 导出 | 备注 |
|---|---|---|
| `binanceFundingRateHistoryClient.ts` | 币安 `fapi/v1/fundingRate` 历史客户端：`createBinanceFundingRateHistoryClient`；重导 `fundingRateCollectionWindowPolicy` | 走 `platformFetch` |
| `fundingRateHistoryQuery.ts` | 资金费率历史读口 `queryFundingRateHistoryAsync`：按 8 小时结算点校验、截取 22 点窗口，按需带 UTC 日收盘并守 DTO 预算 | B1 从产品 `public-query/` 迁入；产品旧路径为转发壳；纯模型用例随迁 |
| `fundingRateHistoryRefreshService.ts` | 资金费率历史刷新：`createFundingRateHistoryRefreshService`、`fundingRateCollectionWindowPolicy` | 与 open-interest 同一源开关；产品作业调用 refresh |
| `binanceFundingRateHistoryClient.test.ts`、`fundingRateHistoryQuery.test.ts`、`fundingRateHistoryRefreshService.test.ts` | 随包用例 | 见 `pnpm exec vitest run capabilities/derivatives/funding-rate` |

### `store/` —— 本包自己的表与读口

| 文件 | 管什么 / 导出 | 备注 |
|---|---|---|
| `perpetualPositioningStore.ts` | 永续持仓标准表（15 分钟/小时桶、标准表行与读结果）：`createPerpetualPositioningSqliteStore`、`perpetualPositioningStoragePolicy` 及类型 | SQLite 底座在 `platform/storage`；建库在包内 |
| `fundingRateHistoryStore.ts` | 资金费率历史表：`createFundingRateHistorySqliteStore`、`fundingRateHistoryStoragePolicy`、`FundingRateHistoryStore` | 同一 SQLite 文件族 |
| `futuresCrowdingStore.ts` | 多空比 / 足迹 / 清算地图的桶表：`createFuturesCrowdingSqliteStore`、`futuresCrowdingStoragePolicy` 与桶形状 | 三源共用；按 UTC 整点桶重写 |
| `cockpitStore.ts` | 驾驶舱六张表的存储：`createCockpitSqliteStore`、`cockpitStoragePolicy`、`CockpitStore`、`CockpitRead<T>` | 仅驾驶舱服务侧用 |
| `analysisWorkLogContentOfRun.ts` | 分析运行在殿上的对象/摘要：`analysisWorkLogContentOfRun`（从分析库读本次快照与结论）、`analysisWorkLogRunContentProvider`（平台 provider 标准入参）与 `analysisWorkLogRunContent` / `analysisWorkLogReadingsFromFacts`（纯投影） | W2；`buildWorkRecord` 与旧 provider 共用同一份内容；只读 `mi_analysis_*`，不 import 产品 |
| `*.test.ts` | 四个 store 各自的表/读写守卫 | 随包 |

### `cockpit/` —— 驾驶舱服务侧（采集 / 读口 / 拼装 / 运行期）

| 文件 | 管什么 / 导出 | 备注 |
|---|---|---|
| `cockpitRuntime.ts` | 驾驶舱装配根：`createCockpitRuntime`（库→取数→采集→读口一次建好）；库打不开降级现取、无库无读口；采集与读共用远端 | 产品 `intelligenceModuleRuntimes` 装配调用 |
| `cockpitCollector.ts` | 驾驶舱六张表的采集：`createCockpitCollector`、`cockpitAggregationPolicy`、`aggregateWhales`；串行取数、4 小时作业、429 退避 | 采集作业注册仍在产品 |
| `cockpitRemote.ts` | 0xRouter 远端请求：`cockpitRemotePolicy`、`CockpitRemoteRequest`、`CockpitRemote`、`cockpitWindow`、`rowsForCoin` | 与采集共用 60 秒缓存 |
| `cockpitReadPort.ts` | 读口派生：分段新鲜度 `cockpitFreshnessMs`、`isSegmentStale`、整点桶覆盖、鲸鱼中位价 `medianPrice` / `whalePriceMismatch`、失败码 | 不碰 React / IPC |
| `cockpitReadings.ts` | 六个远端序列的解析：`parseNetPositionV2`、`parseCvd`、`parseTakerVolume`、basis 等 | 形状不符整段丢弃 |
| `readCockpitReadings.ts` | 把库/远端读数拼成界面段：`readCockpitReadings`、`cockpitSegmentFreshness`、`CockpitReadings` | 只读库、零网络（抽屉三块） |
| `cockpitExtrasRead.ts` | 抽屉三块附加读口：`readCockpitExtras`、`CockpitExtraSegment`、`CockpitExtrasPayload` | 读库、不轮询 |
| `cockpitExtrasRuntime.ts` | 附加读口装配：`createCockpitExtrasQuery` | 装配根调用 |
| `cockpitSources.ts` | 驾驶舱来源与最老可接受时间：`cockpitSourcesPolicy`、`cockpitLiquidationMaxAgeMs`、`createCockpitReadDeps` | 源项与新鲜度口径 |
| `cockpitDials.ts` | 三只表的读数辅助：`volatility24hPct`、`volatilityDialFraction`、`sentimentBucket`、`sentimentFreshnessMs` | 情绪档走 `sentimentBucketPort`，不 import sentiment |
| `*.test.ts` | 同目录 8 个测试文件（collector / dials / extrasRead / readPort / readings / remote / fundingBandGuard / readCockpitReadings） | 随包 |

### `model/` —— 页面与驾驶舱共用的纯展示模型

| 文件 | 管什么 / 导出 |
|---|---|
| `dashboardOpenInterestModel.ts` | 持仓卡/看板投影：`projectDashboardPositioning`、`projectModuleSignalChip`、`chipAnalysisOf`、`DashboardPositioningViewState`、`DashboardSignalChip`、`projectPositioningSourceRow` |
| `dashboardFundingRateHistoryModel.ts` | 资金费率历史投影：`projectDashboardFundingRateHistory`、`formatDashboardFundingRateHistoryValue`、付款方向策略与展示策略 |
| `dashboardPositioningSourceState.ts` | 持仓两格源可用性模型：`projectPositioningCell` / `projectPositioningCells` / `projectPositioningCardState`，四态 `PositioningCellState`（available/missing/disabled/unreadable） |

同目录测试：`dashboardOpenInterestModel.test.ts`、`dashboardFundingRateHistoryModel.test.ts`、
`dashboardPositioningSourceState.test.ts`。

### `analysis/` —— 持仓分析档位、信号 producer 与 funding 域投影（A5 / B1-derivatives-2）

| 文件 | 管什么 / 导出 | 备注 |
|---|---|---|
| `positioningProfile.ts` | 永续持仓（戌狗）分析档位：六问题面与 `POSITIONING_METRICS` 白名单、四段 narrative、`plan`/`chip`/`summaryFrom`；导出 `positioningProfile` | 原产品 `analysisSessionProfiles.positioning.ts` 迁入（`084a5e634`）；只依赖 `@capabilities/shared-contracts`；产品旧路径留转发壳，到期 A9 删产品 `analysis/` |
| `openInterestSignals.ts` | 持仓强平代理信号 producer：`openInterestSignalRule`、`openInterestShortSignalRule`、`openInterestSignalsFromHistory`；把持仓 DTO 的 liquidation hints 映射成 `ModuleSignal<'open-interest'>`（阈值只读 `liquidationHintPolicy`） | A5 第二笔迁入；import 只留 `@capabilities/shared-contracts` + 包内 `contracts/openInterestHistory` / `openInterestPositioning`；产品旧路径 `signals/openInterestSignals.ts` 为转发壳 |
| `fundingSignFlipSignals.ts` | 费率符号反转信号 producer：`fundingSignFlipRule`、`fundingSignFlipSignalsFromHistory`；沿用 `contracts/fundingSignFlip` 的 `resolveFundingSignFlip` 判定，组装成 `ModuleSignal<'funding-rate'>` | A5 第二笔迁入；`FundingRateHistoryResult` 从包内 `contracts/fundingRateHistoryContracts` 取；产品旧路径 `signals/fundingSignFlipSignals.ts` 为转发壳 |
| `fundingDomainProjection.ts` | `projectFunding`、`projectPositioning`、`projectFuturesCrowding`：资金费率 / 永续持仓 / 合约拥挤度 → 分析事实与域观察；metric 名、单位、缺口码与状态合成原样保留 | B1-derivatives-2 从产品上下文投影迁入（§4.2.1）；import 只走 shared-contracts、briefing 公开入口、平台类型与包内契约；产品文件不再保留这三块投影 |
| `fundingDomainContext.ts` | `projectFundingDomain`：funding 域在分析上下文里的装配（两条读数一起取、投影一次、再叠拥挤度）；经 `index.ts` 导出，产品 `marketAnalysisContextQuery` 直接 import 并传入查询服务对象 | B1-derivatives-2 迁入；包内不出现 `products/`、`marketAnalysisContext*`、`publicQueryService`；产品旧 `fundingDomainContext.ts` 已删除 |
| `hooks.ts` | `derivativesAnalysisHookContributions`：两条贡献（`analysisId: 'open-interest'` / `'funding-rate'`，`analysisKind: 'market'`），含触发前缀 `signal.open-interest.` / `signal.funding-rate.`（category `perpetualPosition` + moduleId）、`readableNames`（`analysisVocabulary`）、`caveats`/`contextMetrics`（合约读数与拥挤度缺口）、`profiles`（`positioning`）、`dialogue`、`agentRole`（戌狗 `zodiac-dog`）；`base` 交齐 `matchTrigger` / `buildPrompt` / `buildSnapshot` / `buildWorkRecord` / `validateOutput` | 第 2 类钩子契约；`contentChecks`/`selfReview` 暂无 derivatives 专属规则，本批不声明（注释与用例注明）；`buildSnapshot` 走 `positioningSnapshot.ts`，`buildWorkRecord` 走 `positioningWorkRecord.ts` |
| `positioningBase.ts` | 第 3 批 base 钩子的 `matchTrigger` / `buildPrompt` / `validateOutput`：触发认领、档位/题面/切片提示词、平台校验骨架；`systemRules` 现为 8 段带领域词的旧规则（权衡引用、marketReaction 准入、nextCatalysts、组合态、背离三段、分析顺序），逐字照搬切前 golden system 第 62/71/74/75/76/77/78/79 行、原序 | 不引产品；导读取 briefing 生成表，校验只接平台骨架；不带领域词的共享骨架/通用规则仍归平台渲染层，S2 剩余差异待平台侧补齐 |
| `positioningSnapshot.ts` | `buildPositioningSnapshot` 与 `configureDerivativesRuntime(ports)`：平台统一 `CapabilityRuntimePorts`（按 `now`/`readPorts` 收窄，另取可选 `productId`/`ipc`/`log`）；带 `productId`+`ipc` 时经 `ports.ipc.register` 自注册 7 条公开查询 IPC；跨能力读口在调用时经 `ports.readPorts.get('<capabilityId>')` 取（`event-watch`/`funds-ledger`/`market-watch`/`derivatives.funding`，可选 `data-sources.querySourceHealth`），缺读口 fail-closed（`analysis-read-port-missing:<id>`）；未配置抛 `analysis-read-runtime-unconfigured`；过渡期保留产品旧形重载（`idFactory`/`schemaVersion`/`policyVersion`/`reads`），统一装配切走后删；`sentiment` / `macro-research` 反向依赖如实进 `missingDomains` | 统一端口缺 `idFactory`/`newId`：快照 id 取 `run.snapshotId`（空则 `mi-es-${randomUUID()}`），schema/policy 用共享契约常量与 run 的 `policyVersion`；golden 与产品同输入 `buildMarketAnalysisContext` 字段对拍（fixture 在 `analysis/__fixtures__/positioningSnapshot.golden.json`） |
| `positioningSnapshotProjection.ts` | 快照域投影：宏观日历、资本（稳定币/ETF/背离）、查询证据补齐、事实排序与缺口码 | 产品现行投影的迁入口径；等对应能力公开投影后再改引 |
| `positioningWorkRecord.ts` | `buildPositioningWorkRecord`：hooks 驱动的 work record 内容（只认持仓/费率，从本次 `snapshot.facts` 与 `output.conclusion.summary` 走纯 `analysisWorkLogContent`；返回 actor/workKey/titleKey/titleParams/moduleId/detailRef/payload） | W2；与 `analysisWorkLogContentOfRun` 共用读数解析与缺口归一化；写库/W2-W3 写点与 trigger 账本键仍归平台/产品装配 |
| `positioningProfile.test.ts`、`positioningDialogue.test.ts`、`openInterestSignalsFromHistory.test.ts`、`fundingSignFlipSignals.test.ts`、`openInterestFacts.test.ts`、`fundingDomainProjection.crowding.test.ts`、`fundingDomainContext.test.ts`、`hooks.test.ts`、`positioningBase.test.ts`、`positioningSnapshot.test.ts`、`positioningGolden.test.ts`、`analysisHooksDriverGolden.test.ts`、`positioningWorkRecord.test.ts`、`analysisWorkLogContent.test.ts`、`analysisWorkLogContentOfRun.test.ts`、`store/positioningWorkLogWiring.test.ts`、`tools/readDashboardFactHandlers.asOf.test.ts` | 包内守卫：profile 配置不变式与对话守卫（平台 `runSessionDialogueForProfile`）、持仓/费率信号映射、持仓事实/拥挤度投影逐值、funding 域装配与失败收敛、分析钩子身份/槽位/base 方法、快照未配置错误与 golden 逐字段、排序与平台哈希、S2 切前 golden 夹具、hooks 驱动四项对拍、buildWorkRecord 与 provider 内容一致、信号写侧殿行内容与 dashboard fact handler asOf 规范化 | 信号用例由产品随迁；`openInterestFacts.test.ts` 的投影半与 `fundingDomainProjection.crowding.test.ts` 由产品上下文用例随迁；依赖产品提示词的 `openInterestFacts.prompt.test.ts` 留产品；`__fixtures__/golden/` 为 S2 切前实跑夹具，`__fixtures__/positioningSnapshotRuntime.json` 为 buildSnapshot 读入夹具，`__fixtures__/goldenVocabulary.json` 为合并词表夹具（本包 `analysisHooksDriverGolden.test.ts` 四项对拍用） |

**留产品、不进包的配套文件与到期**：

| 产品文件 | 为什么还在产品 | 到期条件 |
|---|---|---|
| 产品旧路径转发壳：`analysis/analysisSessionProfiles.positioning.ts`、`signals/openInterestSignals.ts`、`signals/fundingSignFlipSignals.ts`、`signals/openInterestSignalNotifier.ts`、`signals/fundingSignFlipNotifier.ts` | 旧引用零改过渡；`analysisSessionProfiles.ts` 已改从 `@capabilities/derivatives/browser` 取 profile，notifier/moduleSignalQuery 经旧壳取信号 | **A9** 收口删产品 `service/intelligence/analysis/` 与 signals 旧壳时一并删除 |

### `signals/` —— 信号通知出站（B3）

| 文件 | 管什么 / 导出 | 备注 |
|---|---|---|
| `openInterestSignalNotifier.ts` | 持仓强平代理信号通知出站：新鲜度窗、候选筛选、`buildOpenInterestSignalRequest`、`createOpenInterestSignalNotifier`、`createSignalledOpenInterestRefresh` | B3 从产品 `signals/` 迁入；生产者 id 由包内 `derivativesIdentity` 拼出，`sourceAgentId` 从本包 `agents/roles.ts` 取；句子渲染走 `i18n/openInterestNotificationSentences` |
| `fundingSignFlipNotifier.ts` | 费率符号反转通知出站：固定 30 分钟新鲜度、候选筛选、`buildFundingSignFlipNotificationRequest`、`createFundingSignFlipNotifier`、`createSignalledFundingSignFlipRefresh` | B3 从产品 `signals/` 迁入；不传 `sourceAgentId`（原行为）；句子走 `i18n/fundingSignFlipNotificationSentences` |
| `openInterestSignalNotifier.test.ts`、`fundingSignFlipNotifier.test.ts` | 随迁单元测试：候选、提交请求、去重变量、失败留痕与采集结果不被覆盖 | 包内不 import 产品；产品 `signalNotificationMerging.test.ts` / `signalNotificationSentences.test.ts` 仍经旧路径壳做集成回归 |

### `ipc/` —— 按需读 IPC handler（B1）

| 文件 | 管什么 / 导出 | 备注 |
|---|---|---|
| `cockpitQueryIpc.ts` | 驾驶舱读数与抽屉三块 handler：`registerCockpitQueryIpc`、`registerCockpitExtrasQueryIpc`；只认 `{asOf, asset}`，形状不对回 unavailable | 收显式 `productId`，不写产品 id；产品旧路径薄包装绑定产品 id |
| `futuresCrowdingQueryIpc.ts` | 合约拥挤度三项 handler：`registerFuturesCrowdingQueryIpc`、最小结构读口 `FuturesCrowdingQueryService`、失败原因码类型 `FuturesCrowdingHandlerFailure`；回包过契约校验，失败记原因码 | 收显式 `productId`；替代产品 `MarketIntelligencePublicQueryService` 类型依赖 |
| `fundingQueryIpc.ts` | 资金费率历史 / 永续持仓历史 handler：`registerFundingRateHistoryQueryIpc`、`registerOpenInterestHistoryQueryIpc`；精确键入参、结果过契约与 DTO 预算，畸形回包回 unavailable | 形状判据从产品 `registerIntelligencePublicQueryIpc.ts` 原样迁入；读口延迟取当前绑定 |
| `derivativesQueryIpc.ts` | `registerDerivativesQueryIpc`：把以上 7 条 handler 组合成一次注册（`configureDerivativesRuntime` 在统一端口带 `productId`/`ipc` 时调用） | 不写产品 id；失败日志事件名沿用 `MI_COCKPIT_READ_FAILED` / `MI_FUTURES_CROWDING_READ_FAILED` |
| `cockpitQueryIpc.test.ts`、`futuresCrowdingQueryIpc.test.ts`、`derivativesQueryIpc.test.ts` | 包内 handler 守卫：显式产品 id 与方法 id 注册、形状拒绝与失败原因码、好路径不误记、7 条通道全注册 | `futuresCrowdingQueryIpc.test.ts` 由产品纯 handler 用例随迁；`analysis/derivativesIpcConfigure.test.ts` 另钉 configure 自注册 |

注册接线：统一端口带 `productId`/`ipc` 时，`configureDerivativesRuntime` 已自注册全部 7 条通道；
产品 `ipc/registerIntelligencePublicQueryIpc.ts` 里的 derivatives 段（funding/OI handler、cockpit/crowding 调用）
与 `service/bootstrap.ts:461` 的壳由 殿开发 在同批删除，避免重复注册（`productIpcRegistry.register` 重名会抛错）。
统一端口路径下，`entry/configureDerivativesRuntime.ts` 已按 `ports.dataDir` / `ports.platformFetch` / `ports.readPorts`
自建合约拥挤度三项、驾驶舱读数与抽屉三块、合约拥挤度快照读口并绑定到 `configureDerivativesReadPorts`；产品侧
显式传读口的 `products/market-intelligence/service/intelligence/intelligenceModuleRuntimes.ts:361-372`
（`configureDerivativesReadPorts({...})` 调用）与 `products/market-intelligence/public-query/publicQueryService.ts` 里的
`queryLongShortRatio` / `queryLiquidationMapReference` / `queryFootprintDensity` / `queryCockpitReadings` /
`queryCockpitExtras` / `hasFuturesCrowding` / `queryFuturesCrowdingSnapshot`（成员声明 :88-104、输入 :213-217、构造 :272-290）
待 AI 助手/产品线随 `publicQueryService.ts` 清理删除；删后统一路径即由本包自建读口供 IPC 与 `readPorts.funding` 使用。
产品壳待删：`ipc/registerIntelligencePublicQueryIpc.ts:8-12`（derivatives 导入）、`:123-146`（funding/OI/cockpit/crowding 注册段）与 `service/bootstrap.ts:461`；同批切到平台统一装配时避免与 configure 自注册重名。

### `sources/` —— G11-4 源项解析器与夹具

| 文件 | 管什么 / 导出 | 备注 |
|---|---|---|
| `binanceFuturesPositioningParser.ts` | `parseBinanceFundingRatePayload`：币安资金费率载荷 → `MetricIntelligenceEventDraft`（`metricKind: 'funding-rate'`）；从 `@capabilities/data-sources` 公开入口取 schema 类型与 `extractBaseAsset` | manifest source `binance-futures-positioning.parser` 指向此文件；G11-4 已搬入 |
| `fixtures/binance-eth-funding-sample.json`、`fixtures/binance-eth-funding-negative.json` | 资金费率正/负样本夹具（产品真数据回放用例也读） | 只读夹具，不写库 |
| `binanceFuturesPositioningParser.test.ts` | 解析器用例 | 随包 |

### `i18n/` —— 两语码表与文案入口

| 文件 | 管什么 / 导出 |
|---|---|
| `zh-CN.ts` / `en-US.ts` | 两语包内文案：`cockpit`、`cockpitDrawer`、`positioning`、`settings`（S4 设置文案）、`signalAnalysis`、`triggerStatus.reasons`、`failureReasons` |
| `openInterestNotificationSentences.ts` | 持仓信号通知两语骨架（多头/空头/旧 `oiDrop` 变体）与 `renderOpenInterestSentence` | 平台只做通用 `renderSignalSentence` 拼装；产品旧路径经 `@capabilities/derivatives/browser` 取 |
| `fundingSignFlipNotificationSentences.ts` | 费率符号反转通知两语骨架（转正/转负）与 `renderFundingSignFlipSentence` | 同上；B3 后位于 `i18n/`（原平台过渡放在 `contracts/`） |
| `tables.ts` | `derivativesText`、`derivativesTextKeys`、`resolveDerivativesText`、`formatDerivativesText`、扁平化查表与参数替换；查不到返回空串 |
| `index.ts` | `useDerivativesText()`（`language` / `text` / `resolve`）与全部转出；manifest `texts.module` 指此文件 |
| `i18n.test.ts` | 两语键集相等、码闭集两语都有句子、查表/参数替换守卫 |

### `ui/` —— 渲染层（只经 `ui/index.ts` 对外）

#### `ui/cockpit/` —— 合约驾驶舱卡面、抽屉与纯模型

- **组件**：`CockpitCard.tsx`（卡面组件，manifest `cards.contract-cockpit`）、`CockpitCardSlot.tsx`（看板挂载位与拆包）、
  `CockpitDrawer.tsx`（抽屉，manifest `surfaces.contract-cockpit-drawer`）、`CockpitDrawerDials.tsx`（三只表）、
  `CockpitDrawerSections.tsx`（分段导航/内容）、`CockpitDrawerExtras.tsx`（爆仓单、鲸鱼、清算地图）、
  `CockpitLiquidationBars.tsx`、`CockpitLiquidationHeatmap.tsx`。
- **纯模型/投影**：`cockpitCardData.ts`（卡面输入与视图）、`cockpitCardRender.ts`（卡面渲染机）、
  `staticCockpitRender.ts`（静态/首帧表）、`cockpitCardApply.ts`（DOM 渲染应用）、`cockpitCardPolicy.ts`（布局/阈值策略）、
  `cockpitCardSources.ts`（卡面按需读的来源 hooks）、`cockpitCardStatusTone.ts`（卡面状态灯）、
  `cockpitDialGeometry.ts` / `cockpitDialMath.ts`（表盘几何与角度）、`cockpitExtraData.ts`（抽屉附加数据形状）、
  `cockpitExtrasFormat.ts`（格式化）、`cockpitSectionTone.ts`（分段状态色）、`cockpitText.ts`（文本形状）、
  `cockpitTrace.ts`（追踪槽位）、`cockpitVerdictLine.ts`（结论句）。
- **驾驶舱现价 hook**：`useCockpitQuote.ts`（与市场状态卡同一份 `useCrossAssetObservation` 实时行情；
  客户端类型取 `@capabilities/market-watch/ui`，真实 IPC 客户端由产品挂载处注入，产品旧路径为转发壳）。
- **样式与图件**：`cockpitCard.css`、`cockpitDrawer.css`；`assets/` 下的表盘/指针/底图 SVG 与 PNG
  （`perp-cockpit-dial-*.svg`、`perp-dial-*.svg`、`perp-needle-*.png`、`perp-ring-v3.png`、`perp-*-cut.png`、
  `perp-cockpit-v13-artwork.svg` 等）。
- 组件与纯模型均经 `ui/index.ts` 转出；包内测试与产品侧保留的卡面/抽屉回归用例经该入口取。

#### `ui/positioning/` —— 永续持仓与资金费率面板

- **组件**：`PositioningPanel.tsx`（主面板，manifest `cards.perpetual-positioning`）、`PositioningChart.tsx`（持仓与费率图）、
  `PositioningFootprintChart.tsx`（足迹/密集带图）、`PositioningRatioChart.tsx`（多空比图）、`positioningAsset.tsx`（资产行）、
  `positioningEntryLink.tsx` + `positioningEntryLinks.ts`（卡片入口链接）、`positioningSignalDialog.tsx`（信号详情弹层，
  直接 import 平台 `SignalDetail`）、`positioningSourceState.tsx`（四态源行）、`positioningWindowTabs.tsx`（7d/24h 页签）。
- **模型与文案**：`positioningRatioModel.ts`（多空比轴/布局）、`positioningFootprintModel.ts`（足迹带与坐标）、
  `positioningAxisTicks.ts`、`positioningTooltip.ts`、`positioningWindow.ts`、`positioningCardStatusTone.ts`、
  `positioningLiquidationMarkers.ts`、`positioningLiquidationNote.ts`、`positioningNotes.ts`、
  `positioningText.ts`（文本形状）、`usePositioningReadings.ts`（读数 hook）；`PositioningPanel.css`。
- 同目录测试：`positioningRatioModel.test.ts`、`positioningAxisTicks.test.ts`、`positioningChartGeometry.test.ts`、
  `positioningFootprintModel.test.ts`、`positioningTooltip.test.ts`、`positioningVisualGuards.test.ts`、
  `positioningChartLabelToken.test.ts`、`usePositioningReadings.test.ts` 与 `PositioningPanel.*` / `PositioningFootprintChart.*` /
  `PositioningRatioChart.*` / `positioningCardStatusLight.test.tsx` / `positioningEntryLinks.test.tsx`；
  `desktop/features/industry/positioning/` 产品目录已清零。

#### `ui/read/` —— 按需读 client 与 hooks（渲染层自持）

| 文件 | 管什么 / 导出 |
|---|---|
| `futuresCrowdingRequestCache.ts` / `futuresCrowdingReadGate.ts` | 按需读请求缓存（TTL、按 key 合并）与全局合并器：`createFuturesCrowdingRequestCache`、`futuresCrowdingReadGate`、`futuresCrowdingReadKey`、`clearFuturesCrowdingReadGate` |
| `intelligenceFuturesCrowdingClient.ts` | 三个按需读客户端方法：多空比 / 足迹 / 清算地图参考层；方法 id 来自 `contracts/publicQueryMethods.ts`，经 `invokeRegisteredMethod` 路由 |
| `intelligenceCockpitExtrasClient.ts` | 驾驶舱附加读 `queryCockpitExtras`（方法 `intelligence.queryCockpitExtras`） |
| `intelligenceFundingRateHistoryClient.ts` | 资金费率历史读口：exact-key 校验 DTO 与日收盘（`includeDailyCloses`），经 `invokeRegisteredMethod` 路由，不写产品 id | B1 从产品 `shared/ipc/` 迁入；产品旧路径壳已在 B4/A9 删除，页面直接经 `@capabilities/derivatives/ui` 取 |
| `intelligenceOpenInterestClient.ts` | 永续持仓历史读口：校验 `asOf`/窗口与结果契约，经 `invokeRegisteredMethod` 路由，不写产品 id；导出 `IntelligenceOpenInterestClient` | B1 从产品 `shared/ipc/` 迁入；产品旧路径壳已在 B4/A9 删除，页面直接经 `@capabilities/derivatives/ui` 取 |
| `useDashboardRatio.ts` / `useDashboardFootprint.ts` / `useDashboardLiquidationOverlay.ts` | 看板三个按需读 hook（按资产 + 小时桶合并、60 秒 TTL 语义） |
| `useCockpitExtras.ts` | 驾驶舱抽屉附加读 hook |
| `futuresCrowdingRowState.ts` | 足迹/多空比两行的可见性、四态（hidden/loading/ready/empty/unreadable）与按需读前置判据；`CellReadDecision` 取共享契约 |
| `useDashboardOpenInterest.ts` | 持仓看板读数 hook（24h/7d 窗口、信号 chip 与分析徽章、重试/失败/后台重读）；`signalClient` 由页面挂载处显式注入（`CryptoIntelligenceDashboard` 传产品 `moduleSignalClient`；旧壳已删） |
| `useDashboardFundingRateHistory.ts` | 资金费率历史看板读数 hook（首读/后台重读/disabled/waiting 语义） |

同目录测试：`futuresCrowdingRequestCache.test.ts`、`intelligenceFuturesCrowdingClient.test.ts`、
`intelligenceCockpitExtrasClient.test.ts`、`intelligenceFundingRateHistoryClient.test.ts`、
`intelligenceOpenInterestClient.test.ts`、`futuresCrowdingRowState.test.ts`、
`useDashboardOpenInterest.test.tsx`、`useDashboardFundingRateHistory.test.tsx`。

#### `ui/analysis/` —— 信号分析状态句

| 文件 | 管什么 / 导出 |
|---|---|
| `signalAnalysisSentence.ts` | `signalAnalysisBadgeSentence`、`signalAnalysisCopyLookup`、`SIGNAL_ANALYSIS_COPY_PATHS`：四态三域徽章 → 读者句；按码查表，不拼固定文案 |
| `useSignalAnalysisSentence.ts` | 渲染层 hook：用 `useDerivativesText()` 的码表把徽章变成句子 |

#### `ui/shared/` —— 共享小件

| 文件 | 管什么 / 导出 |
|---|---|
| `cardSourceStatusTone.ts` | 卡面来源状态灯判据：`cardSourceReadiness`、`cardSourceTone`、`CardSourceReadiness` / `CardSourceReadState` |
| `derivativesIdentity.ts` | 戌狗身份徽记数据：`derivativesIdentityFor`、`useDerivativesIdentity`（名字读本包 `agents/roles.ts`，头像读根 `assets/avatars/zodiac-dog.jpg`） |

同目录测试：`cardSourceStatusTone.test.ts`。

### `settings/` —— 源项设置面（S4）

| 文件 | 管什么 / 导出 |
|---|---|
| `DerivativesSourcesSettings.tsx` | 设置组件（公开组件，经 `ui/index.ts` 转出）：positioning 四格（`positioning:oi` / `:funding` / `:多空比` / `:清算地图`）＋ quotes 的 BTC / ETH / 纳指三格（`quotes:btc` / `:eth` / `:ndx`）；复用 data-sources 的通用行控件 `cellRow`，渲染与旧屏逐字/逐值等价 |
| `derivativesSettingsModel.ts` | 纯数据：`DERIVATIVES_SETTINGS_GROUPS`（格键、格名 i18n 键、源 id、按需读标记）、`DERIVATIVES_SETTINGS_SOURCE_IDS`、`DERIVATIVES_SETTINGS_CELL_SOURCE`、`derivativesSettingsCellIdOf` |
| `derivativesSettingsClient.ts` | 自持读写 client：`derivativesSettingsClient`（`intelligence.readCellEnabled` / `setCellEnabled` / `setCellSelection`、`intelligenceSources.getSettingsView` / `listProfiles` / `saveProfile`，只写方法 id，经平台 `invokeRegisteredMethod` 路由）；`listJobSchedules` 与 `derivativesCollectPrefix`（识别采集作业前缀，不写产品 id） |
| `derivativesSettingsText.ts` | 通用行控件旧键空间到包内 `settings.*` 的键改写：`resolveDerivativesSourcesUiText` |
| `DerivativesSourcesSettings.test.tsx`、`derivativesSettingsModel.test.ts` | 组件与模型用例：七格 id/名称、按需读不可编辑、格启停与选中 payload、频率档整份 profile payload、失败回滚/重试、英文文案 |

- manifest `settings`: `[{ id: 'contract-sources', title: { zh-CN: '合约数据源', en-US: 'Contract data sources' }, component: './settings/DerivativesSourcesSettings.tsx', sources: ['binance-futures-positioning', '0xrouter-futures-long-short-ratio', '0xrouter-futures-liquidation-map'] }]`。
- 旧设置入口切换（S10）由产品线与 `settings-hub` 收口；本包不碰产品挂载。产品侧
  `derivativesSettingsEquivalence.test.tsx` 把七格行 DOM 与旧 `BusinessSettingsContent` 在同一份数据下逐字符比过。
- 设置组件当前由 `capabilities/settings-hub/ui/SettingsHubDrawer` 经 `capabilitySettingsLoaders` 按 manifest 发现与懒加载；产品侧设置抽屉仍未挂到 `settings-hub`（S10 待落），本包只负责设置组件与声明。

### `agents/` 与 `skills/`

- `agents/roles.ts` —— `DERIVATIVES_DOG_AGENT_ID = 'zodiac-dog'`、`derivativesAgentDeclarations`（唯一 lead：
  戌狗 / Dog，合约赌坊 / Contract desk，teal，avatar `assets/avatars/zodiac-dog.jpg`，order 1100，skills `['positioning']`）；
  无小弟。纯数据，不 import 实现；角色行由本包唯一声明，漂移由产品侧
  `derivativesPackageManifest.test.ts` 钉住。
- `skills/positioning/SKILL.md` —— 戌狗技能：逐资产四步（四象限 → 只用大户持仓比 → 费率符号与松紧 → 下一拍看什么），
  含精度、触发+冷却、失败与记录口径；产品 `contracts/agentSkills.ts` 的 `positioning-skill-v1.module` 指向
  `@capabilities/derivatives/skills/positioning`。同目录 `positioningSkillSteps.test.ts` 是它的静态守卫。

### `jobs/` / `health/` / `entry/`

- `entry/configureDerivativesRuntime.ts`：manifest `runtime.configure` 的生产装配入口（`index.ts` 转出）：统一
  `CapabilityRuntimePorts` 时调用 `analysis/positioningSnapshot.ts` 的运行时核心，并在带 `dataDir` / `platformFetch`
  时用 `public-query/derivativesOwnedReadPorts.ts` 自建本能力读口后绑定；单独成文件是为了不让渲染层闭包（经
  `analysis/hooks.ts` -> `positioningSnapshot.ts`）碰到 node 模块。
- `jobs/`、`health/` 仍未建：定时采集与运行注册仍由产品 `sourceCollectionStreamLine.ts` / `service/bootstrap.ts` 接线；源级健康/连接测试/运行记录在
  `capabilities/data-sources/`，本包不造第二套；`manifest.jobs` 已声明合约拥挤度三条采集作业 id，
  `manifest.entrypoints` 已声明工具入口与公开读口（见「入口与声明」），现有 IPC 方法仍由产品注册表按方法 id 路由。

## 端口与到期

| 端口 | 语义 | 未绑时 | 到期 |
|---|---|---|---|
| `SentimentBucketPolicy`（`registerSentimentBucketPolicy` / `sentimentBucketPolicy`，形状在 `contracts/sentimentBucketPort.ts`） | 恐惧贪婪五档边界（`sentiment` 那只刻度归情绪能力）；驾驶舱只做分数→档位映射 | **必需端口**：抛 `sentiment-bucket-policy-unregistered` | **永久**（绑定来源：产品 `application/dataSourcePortBindings.ts` 暂以 `fearGreedSnapshotPolicy` 同值注入；`sentiment` 建包后改由它提供，derivatives 不 import sentiment） |
| `openSourcesSettings`（导航注入：`PositioningPanel` 的 `onOpenSources`、`CockpitDrawer` 的 `openSourcesSettings`） | 打开产品现有数据源抽屉；包内只调 prop，不认识 `menuId` / `productId` | 未绑时该入口不渲染（不是灰按钮） | **永久**（产品挂载位负责接） |
| `configureDerivativesReadPorts({ fundingRateHistoryStore, perpetualPositioningStore, hasFuturesCrowding, queryFuturesCrowdingSnapshot, queryCockpitReadings, queryCockpitExtras, queryLongShortRatio, queryLiquidationMapReference, queryFootprintDensity })`（`public-query/derivativesReadPorts.ts`） | 给 manifest `readPorts` 的 `derivativesReadPorts.funding` 与 IPC handler 绑定本包存储/读口；统一端口下由 `entry/configureDerivativesRuntime.ts` 调 `createDerivativesOwnedReadPorts` 自建并绑定（产品不再传实现）；未绑定的项回显式 `unavailable`，不伪造空读数 | 未配置时 funding/OI/拥挤度/cockpit handler 全回显式 `unavailable`，`hasFuturesCrowding()` 为 false | 永久机制；产品侧 `intelligenceModuleRuntimes.ts:361-372` 的显式调用与 `publicQueryService.ts` 对应成员随公共读口清理删除（见上） |

包内对 data-sources 只有只读复用（`@capabilities/data-sources/ui` 的通用行控件），不反向修改，也不被 data-sources import。

## 临时件与到期断言

| 临时件 | 现在为什么存在 | 到期条件 | 到期后该消失的符号/文件 |
|---|---|---|---|
| 产品 `contracts/{footprintDensity,longShortRatio,liquidationMapReference,cockpitRisk,fundingRateHistoryContracts}.ts` 转发壳（指向 `@capabilities/derivatives`） | 旧引用路径零改过渡到包入口 | **已完成（C8 已删）** | 这些转发壳文件（引用全仓 0 命中后删） |
| 产品 `contracts/{openInterestHistory,openInterestPositioning}.ts` 转发壳（指向 `@capabilities/derivatives/browser`） | 渲染层可达契约只取浏览器安全入口，避免拖进 node-only 运行时入口 | **已完成（C8 已删）** | 这两个转发壳文件 |
| 产品 `contracts/{cockpitDialScale,intelligenceQueryContracts}.ts` 里的 derivatives 转发片段（指向 `@capabilities/derivatives/ui` / 类型） | 这两只文件还承载情绪档与其它契约，暂留转发 | **已完成（C8 已删）** | 指向 `@capabilities/derivatives` / `@capabilities/derivatives/ui` 的转发导出 |
| `capabilities/data-sources` 的 G11-4 残留 | 已清零（G11-4 已完成） | 已完成 | `parseBinanceFundingRatePayload` / `binanceFuturesPositioningParser` 在 data-sources 0 命中 |
| `DerivativesUiRuntime.text` 端口 | T1 已拆：组件直接 import 包内 `useDerivativesText()` | 已完成 | `DerivativesUiText` / 产品侧文案解析器装配在包内与 cockpit 装配点 0 命中 |
| `DerivativesReadRuntime` 读数注入端口 | T2 已拆：hooks 直接 import 包内客户端，产品侧 `derivativesReadRuntime.ts` 已删 | 已完成 | `DerivativesReadRuntime` / `readRuntime` 注入 prop 在包内与产品装配点 0 命中；客户端内 `market-intelligence` 0 命中 |
| `DerivativesUiRuntime.zodiac` 端口 | T3 已拆：`CockpitCard` / `PositioningPanel` 直接 import 平台 `IdentityBadge`，头像统一 `assets/avatars/zodiac-dog.jpg` | 已完成 | `DerivativesZodiacPair` / `DerivativesZodiacProps` / 产品 `CardZodiacMark` 适配层 0 命中；包内旧头像副本已删 |
| `DerivativesUiRuntime.sideDrawer` 端口 | T4 已拆：`CockpitDrawer` 直接 import 平台 `SideDrawer` | 已完成 | `DerivativesSideDrawerProps` / `MiSideDrawer` 适配层 0 命中 |
| `DerivativesUiRuntime.signalDetail` 端口 | T5 已拆：`positioningSignalDialog` 直接 import 平台 `SignalDetail` | 已完成 | `DerivativesSignalDetailProps` / `signalDetail` 注入在包内与产品装配点 0 命中 |
| `DerivativesUiRuntime` 整体与产品装配 | T7 已删：`runtime.tsx`、Provider/`useDerivativesUi`、产品 `cockpitUiRuntime.ts` / `cockpitTestUi.ts` 全部删除；`openSourcesSettings` 由产品在挂载处直接以 prop 注入 | 已完成 | `DerivativesUiRuntime` / `DerivativesUiProvider` / `useDerivativesUi` / `cockpitUiRuntime` / `cockpitTestUi` / `derivativesReadRuntime` 全仓生产代码 0 命中 |
| 产品 `desktop/settings/intelligence-sources/dashboardSourceModules.ts` 的 positioning / quotes 格→源行 | 看板判断与来源树按模块分组仍读这一份模块表（S9 已把源项设置绑定归包内 `settings/derivativesSettingsModel.ts`，两份目前并存） | 无到期（看板模块顺序/业务归属归产品）；若以后看板格表也收归能力层，再合并 | 这两份格→源绑定合并成一份后，产品表中 derivatives 的重复行 |

到期断言由 `expiryRegister.test.ts` 棘轮住：G11-4 残留必须 0 命中；`fearGreedSnapshotPolicy`
在包内 0 命中；sentiment ↔ derivatives 双向 import 0 命中；产品转发壳已按 C8 删旧（0 存在）；本 README
的端口/到期登记在。

## 今天仍留在产品侧（与到期条件）

- **产品壳与挂载**：`desktop/pages/intelligence/CryptoIntelligenceDashboard.tsx`、`DashboardSettingsDrawer.tsx`、
  `ConfigSettingsDrawer`（旧设置抽屉，S10 才删）、`DashboardSourcesPanel.tsx`；看板排序/格级启停/页面级
  路由与文案 Provider 仍属产品。到期：永久（产品壳职责；S10 只换成 `settings-hub`）。
- **通用分析运行器与产品展示**：通用运行机制在 `platform/ai/analysis-run/`（A0）；产品侧
  `service/intelligence/analysis/analysisSessionProfiles.ts` 只做档位聚合（positioning 档从
  `@capabilities/derivatives/browser` 取）、`analysisSessionDialogue*` / `analysisOrchestrator` 过渡适配、
  `analysisModelPrompt` / `analysisOutputValidator` / `triggerStatusProjection` 与时间线、详情、
  结论展示、`signalAnalysisState.ts` / `signalAnalysisRead.ts` 仍留产品；产品旧路径
  `analysisSessionProfiles.positioning.ts` 现在是转发壳。到期：A9 收口删产品 `analysis/` 残留，
  只留展示/读投影与能力公开触发入口。
- **角色名册与技能注册已归本包**：`agents/roles.ts` 的 `zodiac-dog` 行、
  `skills/positioning/SKILL.md` 的技能本体、`contracts/workLogActorDeclaration.ts` 的戌狗记录声明
  都在本包；产品写点只调平台写口，`derivativesPackageManifest.test.ts` 钉住漂移。
- **装配与共享 7 文件（只由殿开发写，本线只提清单）**：
  - `service/intelligence/intelligenceModuleRuntimes.ts`、`service/intelligence/intelligenceModuleMarketData.ts`：
    从 `@capabilities/derivatives` 取 runtime / 存储 / read 并装配；到期：平台按能力/清单注册 runtime 后回收。
  - `service/intelligence/application/dataSourcePortBindings.ts`：绑定 `registerSentimentBucketPolicy` 与
    `registerMetricSourceParser('binance-futures-positioning', …)`；到期：平台按 manifest/sources 自动绑定后回收。
  - `ipc/registerIntelligencePublicQueryIpc.ts`：按方法 id 注册按需读 handler；到期：平台按入口
    声明注册后回收（`entrypoints` 已声明读口 id；平台读口注册表契约落地后切）。同目录 `futuresCrowdingQueryIpc.ts`、`cockpitQueryIpc.ts` 现为
    薄包装，只绑定产品 id 并转出本包 `ipc/` 的 handler，到期随旧路径清理批删除。
  - `service/intelligence/jobs/registerIntelligenceJobs.ts`（`binance-futures-positioning` 分支调
    `fundingRateHistory.refresh` / `openInterest.refresh`）、`jobs/sourceCollectionStreamLine.ts`（`zodiac-dog` 归属）、
    `application/activationRegistry.ts`（funding-rate / futures-crowding 组）：到期：平台按 manifest `jobs` /
    能力注册表接线后回收。
- **产品读口与信号（公共读口的消费者）**：`service/intelligence/public-query/{marketAnalysisContextProjection,
  publicQueryService}.ts`（B1-derivatives-2 后产品投影只保留其余域；`fundingDomainContext.ts` 已删除，
  `projectFunding` / `projectPositioning` / `projectFuturesCrowding` 已迁入本包；产品
  `marketAnalysisContextQuery.ts` 直接 import 本包的 `projectFundingDomain` 并把查询服务对象当实参传入；
  `fundingRateHistoryQuery.ts` / `openInterestHistoryQuery.ts` 已迁入本包，产品旧路径为薄转发壳）、
  `service/intelligence/signals/moduleSignalQuery.ts`（通用查询装配留产品；信号 producer 本体与纯模型用例
  已进本包 `analysis/`，两条 notifier 本体已进本包 `signals/`，旧 `signals/openInterestSignals.ts` /
  `signals/fundingSignFlipSignals.ts` / `signals/openInterestSignalNotifier.ts` /
  `signals/fundingSignFlipNotifier.ts` 均为转发壳）、
  `desktop/shared/ipc/{intelligenceFundingRateHistoryClient,
  intelligenceOpenInterestClient}.ts`（实现与用例已迁入本包 `ui/read/`，产品旧路径壳已在 B4/A9 删除，
  `pages/intelligence/index.tsx` 直接经 `@capabilities/derivatives/ui` 取）。
  这些是产品看板/通知的读口接线；到期随产品页与通用信号/通知机制收口。
- **产品侧回归用例**：`desktop/features/industry/{cockpit,positioning}` 的 UI 用例、
  `desktop/features/industry/shared/signalAnalysisSentence.test.ts` 已迁入本包 `ui/{cockpit,positioning,analysis}/`；
  `store/positioningWorkLogWiring.test.ts`、`analysis/analysisSessionProfilesPositioning.test.ts`、
  `agent-capabilities/readDashboardFactHandlers.asOf.test.ts`、`analysisHooksDriverGolden.test.ts` 已分别迁入
  `store/`、`analysis/positioningDialogue.test.ts`、`tools/`、`analysis/`。产品侧只剩：
  `desktop/pages/intelligence/positioningFigureRowGate.test.ts`、`contracts/derivativesPackageManifest.test.ts`、
  以及共享信号/通知集成用例（`signals/signalNotificationMerging.test.ts`、`signalNotificationSentences.test.ts`）。
  它们测产品装配/跨层契约，留在产品侧；搬可见面时不得删。
- **产品旧路径转发壳（B4/A9 后剩余）**：无 derivatives 专属转发壳。桌面 UI/hooks/clients、读口
  `service/intelligence/public-query/{fundingRateHistoryQuery,openInterestHistoryQuery}.ts`、IPC
  `service/intelligence/ipc/{cockpitQueryIpc,futuresCrowdingQueryIpc}.ts`、信号旧壳
  `service/intelligence/signals/{openInterestSignalNotifier,fundingSignFlipNotifier,openInterestSignals,fundingSignFlipSignals}.ts`
  均已删除；`fundingDomainContext.ts` 直接删除而非转发壳。当前产品侧只剩跨域共享装配/读模型：
  `agent-capabilities/handlerRegistry.ts`（注入 reader setter）、`jobs/analysisCapabilityRuntimeWiring.ts`
  （`configureDerivativesRuntime`）、`application/dataSourcePortBindings.ts`（parser 注册）、
  `service/intelligence/{intelligenceModuleMarketData,intelligenceModuleRuntimes}.ts`、
  `service/intelligence/agent-hall/registerProductAgentHallPorts.ts`、`service/intelligence/public-query/{marketAnalysisContextQuery,publicQueryService}.ts`
  （公共读模型/运行时装配，归产品/平台装配线收口）。
- **设置入口**：`settings-hub` 抽屉壳与生成装载表已在能力层；产品侧设置抽屉仍停在旧壳（`ConfigSettingsDrawer` /
  `DashboardSettingsDrawer`，`sourcesDataPanel` 为空），尚未挂到 `settings-hub`。本包 `settings/` 已声明但
  **未由产品旧抽屉挂载**；与旧业务设置屏的等价由产品 `derivativesSettingsEquivalence.test.tsx` 钉住（旧屏代码已在 S9 撤出）。
  到期：**S10** 产品挂到 `settings-hub` 并删旧抽屉后收口。
- **产品 `productText`**：derivatives 界面段（cockpit / positioning / signalAnalysis）已随 T1 删除；`zodiac` 显示名
  （工作记录/海报）与源名/来源摘要等站点文案（`settings.intelligenceSources.sourceNames`、`sourceSummary`）仍留产品，
  服务来源树/站点配置/运行日志（`data-sources/ui`）；本包 `settings` 的三条源名文案在包内 i18n 另存一份（S4 设置屏用），
  到期随 C8 删产品副本时统一。
- **`binance` / `0xrouter` 站点**：站点目录、凭据、限额、测试连接、健康、运行记录仍在
  `capabilities/data-sources/`（G11：data-sources 不得反向 import derivatives）。
- **`publicQueryMethods` 的按需读方法**：路由表/方法注册与请求额度计数仍由产品装配提供；本包只持方法 id。

## 守卫与验证

- `platform/product-registry/dataLayerBoundary.test.ts`：G1/G2/G3/G5/G6/G11/G12 与 G15′/G15″/G17
  （本包 `browser.ts`、`ui/index.ts`、`settings/**` 的传递闭包不得碰 `node:*`、react/antd 限制按入口分别判）。
- `capabilities/derivatives/entry.test.ts`：运行时入口不碰 `.tsx`/CSS/react/antd、不转出 `./ui`；`ui/index.ts`
  传递依赖无 node-only；包内文件不绕回自己的 ui 入口。
- `capabilities/derivatives/expiryRegister.test.ts`：G11-4 残留清零、`fearGreedSnapshotPolicy` 0 命中、
  sentiment ↔ derivatives 双向 0 import、README 端口/到期登记。
- 产品侧：`products/market-intelligence/contracts/derivativesPackageManifest.test.ts`（manifest ↔ 产品角色表/
  技能文件/源项/设置声明）、`derivativesSettingsEquivalence.test.tsx`（七格行 DOM 与旧屏逐字符相等，仅 React
  动态 id 归一）。
- 包内定向：`pnpm exec vitest run capabilities/derivatives`；设置面：
  `pnpm exec vitest run capabilities/derivatives/settings`。
- 类型：`pnpm -s typecheck:products`、`pnpm --filter @macrobay/desktop-shell typecheck`。
- 注册表：改 manifest 后运行 `pnpm generate:capabilities`（工作区验证；生成物归属按 Chief 批次协调）。

维护者：殿开发（共享 7 文件与生成物由殿开发落）。
