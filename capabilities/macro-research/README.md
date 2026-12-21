# macro-research（辰龙 · 宏观研究所）

宏观研究能力包：宏观序列的解析与口径、宏观指标适配配置、取数目标解析、源健康、宏观发布触发判定、
利率/政策路径的采集、存储与读数、指标卡与利率路径界面、设置面与文案，以及辰龙（`zodiac-dragon`）的
声明与技能。

## 管什么 / 不管什么

- **管**：G11-3 的四个宏观 parser（FRED / BEA / `[secret]` / 财政部）与 `macroMetricAdapterConfig`、
  `resolveMacroMetricFetchTargets`、`macroSourceHealth`；宏观序列三族登记表（rates / daily / treasury）与
  `macro-market/`、`macro-rates/` 读层；`policy-path/` 全部（三个 store、盘口/SEP 解析、query service、
  runtime 与共识策略）；指标目录 `contracts/metricCatalog`、`metricKeyConcept`、`policyPath` 等契约；
  核心指标 prefs 存储/键与设置面（S7）；`analysis/` 的 `ustRatesTriggerPolicy`、`triggerSkipReasons`、
  `macroEvidenceRef`、`providerReleaseSurprisePolicy`；`signals/ustRatesSignal`；渲染层 `ui/`（利率路径卡/抽屉、
  宏观指标卡/抽屉与 CSS）与两语 `i18n/`；辰龙 lead 声明与 `skills/macro-event-analysis`。
- **不管**：站点目录、凭据、限额与源级健康底座（`capabilities/data-sources`，且底座不许反向 import 本包）；
  日历 feed/日历读服务与 `PolicyPathLinkPort`（已删，event-watch 不再依赖本包）；同表存储 `macroMarketStore`
  归 `capabilities/market-watch`；`macroImpactRules`/`evaluateMacroRules` 归 `capabilities/intelligence`
  （§3.4.3 v45 裁定：判读规则不随域包）；产品页面挂载、看板布局、产品文案表、IPC 接线与角色名册
  （C3/C9/S9/S10 前仍在产品）；其它能力包的域。

## 入口

- **运行时入口** `index.ts`（主进程/服务，本包直出，无过渡转发；不导出 `.tsx`/CSS）：
  - manifest 与辰龙 agent 声明；
  - 四个宏观 parser 与 `readFredObservations` / `readTreasuryTgaCloses`、`resolveMacroMetricFetchTargets` /
    `resolveMacroProbeTarget`、`macroMetricAdapterConfig` 的类型与守卫、`macroSourceHealth`；
  - `policy-path/` 三个 store、`policyPathMarketSource`、`policyPathSepParser`、`readPublishedTargetRange`、
    `policyPathQueryService`、`policyPathRuntime`、`polymarketConsensusPolicy`；
  - `macroMarketSeries`、`treasuryTgaHistory`、`macroMarketMetricWindowSink`；`macro-rates/` 三个读层；
  - `analysis/` 四个触发/证据策略、`analysis/hooks.ts` 的槽位贡献（`macroResearchAnalysisHookContributions`）
    与 `buildMacroResearchSnapshot` / `configureMacroResearchRuntime`、`signals/ustRatesSignal`、
    核心指标 prefs 存储/键与 `metricCatalog`。
  - `ipc/`：`registerCoreIndicatorSourcePrefsIpc`、`registerMacroMarketIpc`、`registerMacroRatesIpc`、
    `registerPolicyPathIpc`（产品 id 与注册器由产品注入）；
  - `tools/`：只读公共工具 `get_macro_rates_snapshot` / `get_policy_path` 的声明、schema 与 handler；
  - `public-query/`：宏观读模型投影（`projectMacroRates`、`projectMacroMarket`、`projectPolicyPath`）、
    宏观路由读（`macroRouteQuery`）与事实预算；
  - `jobs/`：每日兜底 `manualDailyMacro` 与宏观页手动动作 `manualMacroRead`；
  - `store/dragonWorkLogContent.ts`：辰龙工作记录内容 provider。
- **浏览器安全纯值入口** `browser.ts`（渲染层与主进程都可用的纯契约，不含 `node:*`、store/采集器）：
  `contracts/policyPath`、`contracts/policyPathPhase`、`contracts/metricKeyConcept`、`contracts/coreIndicatorSourcePrefs`、
  `contracts/metricCatalog`、`contracts/macroRatesSnapshotContracts`、`contracts/macroResearchIdentity`、
  `policy-path/polymarketEventUrl`、`policy-path/polymarketConsensusPolicy`、`macro-market/macroMarketSeries`、
  `analysis/macroEvidenceRef`、`analysis/triggerSkipReasons`、`analysis/ustRatesTriggerPolicy`、
  `analysis/providerReleaseSurprisePolicy`、`application/coreIndicatorSourcePreferenceKey`、`signals/ustRatesSignal`。
- **渲染层入口** `ui/index.ts`（`@capabilities/macro-research/ui`，跨根只走这里，G3）：转出
  `settings/` 两个设置组件、`ui/policy-path/` 卡与抽屉及文本注入点、`ui/macro-indicator/` 卡片/抽屉/
  注入面/文案投影与纯模型；只转出、不注册。
- **能力包声明** `capability.manifest.ts`（version 4）：
  - `agents`：辰龙 lead（`zodiac-dragon`，技能 `macro-event-analysis` + `plain-speech`；角色行由本包维护，
    漂移由产品侧 `macroResearchPackageManifest.test.ts` 钉住）；
  - `sources` 五条：`policy-path-market`（站点 `policy-path`，无 parser）、`fred-rates-liquidity`、
    `bea-economic-series`、`bls-economic-series`、`treasury-fiscal-data`（后四条带 parser 指针）；
  - `settings` 两条：`core-indicators`（无 `sources`，组件 `./settings/CoreIndicatorsSourcesSettings.tsx`）、
    `policy-treasury-sources`（绑 `policy-path-market` / `fred-rates-liquidity`，组件
    `./settings/MacroSourceCellsSettings.tsx`）；
  - `cards` 两张：`macro-indicator-cards` → `./ui/macro-indicator/IndicatorCards`、
    `policy-path-card` → `./ui/policy-path/PolicyPathCard`；
  - `surfaces` 两个抽屉面：`macro-indicator-drawer`（`drawer`，`primary`）、`policy-path-drawer`（`drawer`）；
  - `texts`：`./i18n/index.ts`；
  - `analysis.hooks`：`./analysis/hooks.ts` 的 `macroResearchAnalysisHookContributions`（能力分析钩子槽位，
    生成物由 Agent 框架统一产）；
  - `runtime.configure`：`./index.ts` 的 `configureMacroResearchRuntime`；`entrypoints` 两条只读公共工具
    `get_macro_rates_snapshot`（`./tools/macroRatesSnapshotTool.ts`）与 `get_policy_path`
    （`./tools/policyPathTool.ts`）；
  - `jobs`：`DAILY_MACRO_ANALYSIS_JOB`（每日宏观兜底，迁移期沿用产品旧前缀，声明见 `contracts/jobIds.ts`）；
  - `dependsOn`：`['briefing', 'derivatives', 'event-watch', 'funds-ledger', 'intelligence', 'market-watch', 'sentiment']`
    （经公开入口取，G7 无环；后三枚为 `buildSnapshot` 的同口径五域上下文补齐）。

## 目录逐项

### `adapters/`

- `metricParsers/fredRatesLiquidityParser.ts`（+ `.test.ts`）：解析 FRED 序列的观测与元数据，导出
  `parseFredRatesLiquidityPayload` 与 `readFredObservations`；对应 `fred-rates-liquidity` 源项。
- `metricParsers/beaEconomicSeriesParser.ts`（+ `.test.ts`）：解析 BEA 经济序列（GDP/PCE 等），导出
  `parseBeaEconomicSeriesPayload`；对应 `bea-economic-series`。
- `metricParsers/blsEconomicSeriesParser.ts`（+ `.test.ts`）：解析 `[secret]` 序列，导出
  `parseBlsEconomicSeriesPayload`；对应 `bls-economic-series`。
- `metricParsers/treasuryFiscalDataParser.ts`（+ `.test.ts`）：解析财政部财政数据（TGA），导出
  `parseTreasuryFiscalDataPayload` 与 `readTreasuryTgaCloses`；对应 `treasury-fiscal-data`。
- `fixtures/`：四个 parser 的 JSON 样本（FRED 升降/资产负债/实际利率、BEA 强弱、`[secret]` 冷热、Treasury TGA
  升降与空过滤），只给用例读。
- `resolveMacroMetricFetchTargets.ts`：按源配置生成宏观取数目标/探测目标（`MetricFetchTarget` 类型来自
  `@capabilities/data-sources`）。

### `schema/`

- `macroMetricAdapterConfig.ts`：宏观适配配置的形状与守卫——`MacroMetricKind`、`MacroComparisonBasis`、
  `MacroSeriesDefinition`、`MacroTreasuryEndpointDefinition`、`MacroRequestMode`（`bls-series` / `bea-dataset` /
  `fred-series` / `treasury-filtered`）、`MacroSourceAdapterConfig`、`isMacroRequestMode`、
  `isMacroSourceAdapterConfig`、`macroDefaultFreshnessWindowMs`。

### `application/`

- `macroSourceHealth.ts`：源新鲜度口径——`DEFAULT_SOURCE_FRESHNESS_MS`（6 小时）、
  `resolveMacroFreshnessWindowMs`、`isSourceStaleAsOf`、`readMacroReleaseCadence`（+ `.test.ts`，
  用本包 `sources/entries.ts` 的源项断言窗口、覆盖与发布节奏）。
- `coreIndicatorSourcePreferenceKey.ts`：核心指标「指标 × 源」偏好键（`metricKey` + `providerId`）。
- `coreIndicatorSourcePrefsStore.ts`（+ `.test.ts`）：核心指标源偏好的 JSON 存储（创建、读、写）与
  `enabledValueSources` 派生。
- `macroIndicatorReadings.ts`：三张关键指标卡的只读接线（`wireMacroIndicatorReadings`）：FRED 观测 fetcher、
  排期/标准表/预测市场/缺值读口与 `registerMacroIndicatorIpc`；产品旧路径 `service/wiring/macroIndicatorReadings.ts`
  为薄转发壳，`bootstrap.ts` 调用不变。

### `contracts/`

- `policyPath.ts`：利率路径的全部纯契约——五档结果与分布、盘口/观测/SEP 形状、陈旧度与阶段、期望曲线
  （`expectationBp`）、重定价标记、结算结论、发布事件相关概念与优先级常量（`POLICY_PATH_EVENT_*`）、
  `expectationEventMoves` 等。
- `policyPathPhase.ts`：会议阶段判定（常态 / 会前倒计时 / 定盘 / 决议后）与阈值（`POLICY_PATH_PHASE_POLICY`）、
  `decisionInstant`、`phaseAt`。
- `metricCatalog.ts`（+ `.test.ts`）：指标只读合成索引（`metricCatalog()`、`metricCatalogForCards()`、
  `metricKeysForConceptOf`）；日历相关数据经 `event-watch` 公开入口取。
- `metricKeyConcept.ts`：指标码 → 归一概念的映射（`metricConceptOf`）。
- `coreIndicatorSourcePrefs.ts`：核心指标源偏好客户端接口（`CoreIndicatorSourcePrefsClient`）。
- `macroRatesSnapshotContracts.ts`：宏观利率快照（读数、利差、caveat、公共策略）与解析/形状守卫。
- `macroResearchIdentity.ts`：作业与请求身份里的产品标识唯一来源（`MACRO_RESEARCH_PRODUCT_ID`、
  `macroResearchJobId`、`POLICY_PATH_JOB_ID`）；源码不写产品 id 字面量，值由片段拼出，C3/C6 切注册表时收口。
- `jobIds.ts`：本包自有作业 id 声明——`DAILY_MACRO_ANALYSIS_JOB`（`jobDefinitionIdOf('market-intelligence',
  'dailyMacroAnalysis')`，迁移期字符串不变）；产品 `jobs/marketAnalysisJobIds.ts` 从本包公开入口转出。

### `policy-path/`

- `policyPathFactStore.ts`（+ `.test.ts`）：政策路径事实表（排期、决议等 `PolicyPathFacts`）。
- `policyPathObservationStore.ts`（+ `.test.ts`）：盘口观测窗口存储。
- `policyPathMarketLinkStore.ts`（+ `.test.ts`）：会议日 → 盘口链接的落库。
- `policyPathMarketSource.ts`（+ `.test.ts`）：盘口来源取数与响应解析（`createPolicyPathMarketSource`、
  `parsePolicyPathMarketPayload`、`policyPathMarketPolicy`）。
- `policyPathSepParser.ts`（+ `.test.ts`）：SEP 点位表的解析（`parsePolicyPathSep`）。
- `readPublishedTargetRange.ts`（+ `.test.ts`）：已公布目标区间的读取。
- `policyPathQueryService.ts`（+ `.test.ts`）：利率路径读数装配（`PolicyPathReading`、`PolicyPathProbability`、
  `createPolicyPathQueryService`、`policyPathQueryPolicy`）。
- `policyPathRuntime.ts`（+ `.test.ts`）：采集 runtime 与运行结果（`createPolicyPathRuntime`）。
- `polymarketConsensusPolicy.ts`：Polymarket 共识的阈值/口径常量。
- `polymarketEventUrl.ts`：会议 slug → 盘口页地址的唯一拼法。

### `macro-market/`

- `macroMarketSeries.ts`：宏观序列三族登记表——利率序列（nominal/real/inflation）、日频序列、财政部序列的
  键、单位与 id 列表；`macroMarketStore` 本体归 `capabilities/market-watch`。
- `treasuryTgaHistory.ts`（+ `.test.ts`）：TGA 历史点位与时序列化窗口的写入。
- `macroMarketMetricWindowSink.ts`：宏观指标窗口落库的 sink 工厂（依赖 `macroMarketStore` 公开类型）。

### `macro-rates/`

- `fredRatesHistory.ts`（+ `.test.ts`）：FRED 利率序列的窗口写入。
- `macroRatesSnapshotQuery.ts`（+ `.test.ts`）：宏观利率快照查询（读数、利差、caveat 组装）。
- `macroSeriesReadingsQuery.ts`（+ `.test.ts`）：宏观序列读数查询（按指标取最近读数）。

### `analysis/`

- `hooks.ts`（+ `.test.ts`）：能力分析钩子槽位贡献 `macroResearchAnalysisHookContributions`（身份
  `macro-research` / `market` / `ust-rates`）：触发键声明与来源分类、可读名词表（`analysisVocabulary`）、
  宏观域缺口与读数（政策路径指标 + 宏观事实可用集）、`ustRatesProfile` 档位、对话档位与署名角色；
  `base` 含 `matchTrigger` / `buildPrompt` / `buildSnapshot` / `buildWorkRecord` / `validateOutput`；
  `contentChecks` / `selfReview` / `decideRun` 明确未接，理由写在文件头。
- `dragonWorkRecord.ts`（+ `.test.ts`）：W2 `buildDragonWorkRecord(AnalysisWorkRecordContext)`，输出
  `{ actorKey: 'zodiac-dragon', workKey, titleKey, titleParams, moduleId, detailRef, payload }`（非本能力
  触发/模块返回 undefined；只产内容不写库）；`store/dragonWorkLogContent.ts` 另导出平台
  `WorkLogRunContentProvider` 形状的 `dragonWorkLogRunContentProvider`，旧 `dragonWorkLogContentOfRun` 留兼容。
- `macroBase.ts`（+ `.test.ts`）：base 的 `matchTrigger` / `buildPrompt` / `validateOutput`（平台校验骨架 +
  政策路径概率引用与散文百分数规则）。
  `buildPrompt` 的 `outputContract` 只交领域扩展（`MACRO_RESEARCH_OUTPUT_CONTRACT`：政策路径 `conclusion.macro`
  与可选 `divergences` 约束），不再整份复制平台 schema；`golden.test.ts` 与 `__fixtures__/golden/`
  钉住 S2 切前实跑冻结夹具（`snapshot.json`、`run.json`、`messages.json`、`validateOutput.json`、`records.json`）。
- `macroSnapshot.ts`（+ `.test.ts` 与 `__fixtures__/macroSnapshot.golden.json`）：`buildMacroResearchSnapshot`
  与 `configureMacroResearchRuntime(ports)`（§4.1.14 裁定 C，未配置抛 `analysis-read-runtime-unconfigured`）；
  `macroSnapshotPorts.ts` 定读口形状，`macroSnapshotContext.ts` 按产品同一顺序组装五域事实/缺口/证据/来源
  健康与预算，`macroSnapshotCalendar.ts` 是日历投影（待 event-watch 公开投影后改引它）；golden 用例与
  产品 `prepareMarketAnalysisSnapshot` 同输入快照逐字段对拍。
- `ustRatesTriggerPolicy.ts`（+ `.test.ts`）：美债利率两类触发规则（曲线位移、政策路径重定价）的判定与
  阈值（`ustRatesTriggerPolicy`、`decideCurveShift`、`decidePolicyPathRepricing`）。
- `triggerSkipReasons.ts`（+ `.test.ts`）：触发跳过原因闭集与文案键映射（`triggerSkipReasonCodes`、
  `copyKeyOf`、`isGapReason`）。
- `macroEvidenceRef.ts`：证据引用 id ↔ 事件键的纯换算（`eventKeyOfEvidenceRef`）。
- `providerReleaseSurprisePolicy.ts`（+ `.test.ts`）：provider 发布显著偏离预期的判定（`providerReleaseSurprises`、
  `providerReleaseSurprisePolicy`），共享 `PreviousFactKey` 取自 `capabilities/shared-contracts`。
- `dragonWork.ts`（+ `.test.ts`）：辰龙一次工作的六段结构化记录（意外 / 结构 / 边际 / 定价 / 传导 / 失效），
  只记录不拦；缺口用闭集 `dragonGapCodes`，数字带 `evidenceRefId`。
- `dragonHallEntry.ts`（+ `.test.ts`）：分析成功后写殿索引的 `recordDragonHallEntry`（只写指针；重做带
  `retryOf`；写殿失败不拖垮「结论已落库」）。
- `hooksSwitch.ts`：S2 逐身份 hooks 驱动开关 `macroResearchAnalysisHooksSwitch`（当前开启 `ust-rates`）。
- `ustRatesProfile.ts`（+ `curveShiftPrompt.test.ts`）：曲线/利率路径触发档的六问 `ustRatesProfile` 与
  `ustRatesNarrativeSectionLabels` 四段标题。
- `impactDisclosurePolicy.ts`（+ `.test.ts`）：触发事件的支撑事实在 160 条预算内的保留份额
  `analysisImpactDisclosurePolicy`。
- `previousSignificanceBaseline.ts`（+ `.test.ts`）：从上一份快照重建「上次模型所见」的基线值。
- `manualRatesBrief.ts`（+ `.test.ts`）：手动宏观解读的当前读数与门槛对照（不写账本、不重算阈值、不冒充越线）。
- `metricDeviationContract.ts` / `metricDeviationStore.ts` / `metricDeviationPrompt.ts` / `metricDeviationService.ts`
  （各带 `.test.ts`）：一级指标「偏离预期」分析的输出形状与校验、幂等存行（`(metricKey, period, direction)`）、
  冻结输入与提示词、一次运行服务。
- `profiles/02-ust-rates-policy-path.md`：ust-rates 档的角色配置与问题设计说明。
- `skillTextFailureCodes.test.ts`：技能文本失败码守卫。

### `signals/`

- `ustRatesSignal.ts`（+ `.test.ts`）：美债利率信号构造与查询（`buildUstRatesSignals`、
  `createUstRatesSignalQuery`、`curveReadingOf`、`pathReadingOf`）。

### `public-query/`

- `macroMarketFactProjection.ts`（+ `.test.ts`）：`projectMacroMarket` 把宏观市场快照投影为分析上下文事实与缺口。
- `macroRatesFactProjection.ts`（+ `.test.ts`）：`projectMacroRates` 把宏观利率快照投影为分析上下文事实与缺口。
- `policyPathFactProjection.ts`：`projectPolicyPath` 把政策路径读数投影为分析上下文事实。
- `macroRouteQuery.ts`（+ `.test.ts`）：宏观日历路由的唯一读取口（显著度门与上下文构建共用同一份原始读数）。
- `macroFactBudget.ts`（+ `.test.ts`）：宏观事实预算（触发事件保留份额与上下文预算口径）。

### `jobs/`

- `manualDailyMacro.ts`（+ `.test.ts`）：每日兜底一跳——到点且今天没跑过就冻一条常驻「宏观 · 每日」组，
  交由同一冻结→分析链路，额度记在日历线。
- `manualMacroRead.ts`（+ `.test.ts`）：宏观页抽屉右上角两个动作（叫辰龙解读 / 推送到已启用通道）的策略与
  执行：常驻「宏观手动」组、两路输入都不可用才拒、推送按 runId 回退最近一条。

### `sources/`

- `entries.ts`：`macroResearchSourceEntries`——本能力名下五条源项（`policy-path-market`、`fred-rates-liquidity`、
  `bea-economic-series`、`bls-economic-series`、`treasury-fiscal-data`）及一条隐藏的旧 `fred` 条目的
  catalog 段与 provider 段原值，由 `capability.manifest.ts` 的 `sources` 引用。

### `tools/`

- `macroRatesSnapshotTool.ts`（+ `.test.ts`）：只读能力工具 `get_macro_rates_snapshot` 的声明、输入/输出 schema 与
  `handleGetMacroRatesSnapshot`；读口由产品装配晚绑定注入。
- `policyPathTool.ts`（+ `.test.ts`）：只读能力工具 `get_policy_path` 的声明、schema 与 `handleGetPolicyPath`；
  读数与面板同一份，盘口概率与 SEP 口径写进 caveats。

### `store/`

- `dragonWorkLogContent.ts`（+ `.test.ts`）：殿上「辰龙 · 宏观发布」一行的标题对象与两行摘要内容 provider
  （`dragonWorkLogRunContentProvider` 等），旧 `dragonWorkLogContentOfRun` 留兼容。

### `agents/` 与 `skills/`

- `agents/roles.ts`：辰龙（`zodiac-dragon`）lead 声明（title / roleTitle / color / order / skills）；纯数据，
  角色行由本包唯一声明，漂移由产品侧守卫钉住。
- `skills/macro-event-analysis/SKILL.md`：辰龙「宏观发布」技能本体；产品 `contracts/agentSkills.ts` 的
  `module` 已指向 `@capabilities/macro-research/skills/macro-event-analysis`，打包条目见
  `electron-builder.yml`。
- `skills/macro-event-analysis/macroEventAnalysisSkill.test.ts`：技能正文的结构、硬规则、取数顺序与
  「只点名本包 agent 声明的工具」守卫（不再经产品角色目录）。

### `i18n/`

- `index.ts`：`useMacroResearchText()`（语言来自平台壳层）与 `resolveMacroResearchText`，供设置面组件使用；
  manifest `texts.module` 指向这里。
- `tables.ts`（+ `i18n.test.ts`）：设置面两语码表（键集相等由包内守卫钉住）；含沿用旧键名的
  `settings.intelligenceSources.*` 共享展示件文案与 `macroResearch.settings.*` 自有文案。

### `settings/`（S7 设置面，按 §3.4.4 归能力包）

- `CoreIndicatorsSourcesSettings.tsx`（+ `.test.tsx`）：核心指标屏——指标 × 源开关、频率读数、去数据源入口；
  内容与旧屏「采集与数据 → 核心指标」逐项等价。
- `MacroSourceCellsSettings.tsx`（+ `.test.tsx`）：源项格配置——policy-path「利率」格 + quotes「美债 10 年期」格。
- `useMacroResearchSettingsData.ts`：两张设置屏共用的数据面（读设置视图/源档案/核心指标偏好/格级开关/排期，
  按旧屏同一算法派生默认值并以同方法同 payload 写回，失败回滚并给一次重试）。
- `macroSourceCellsModel.ts`：源项格纯数据（格组、格键、源 id，与旧产品 `dashboardSourceModules` 逐值相同）。
- `macroResearchSourceRows.ts`：共享行控件 `cellRow` 的锚点端口（沿用 `data-setting-key` 等旧 DOM 契约）。
- `macroResearchSettingsClient.ts`：设置面读写口（只写方法 id、不写产品 id；经 `invokeRegisteredMethod` 路由）。

### `ipc/`

- `registerCoreIndicatorSourcePrefsIpc.ts`（+ `.test.ts`）：核心指标「指标 × 源」偏好的 IPC 注册
  （`registerCoreIndicatorSourcePrefsIpc(productId, register, store)` 与 `parseCoreIndicatorSourcePrefWrite`）。
  产品 id 与存储实例由产品装配注入；存储创建/路径解析仍在产品 `registerIntelligenceIpc.ts`（读失败原样 reject）。
- `registerMacroMarketIpc.ts`（+ `registerMacroMarketIpc.test.ts` / `.readings.test.ts` /
  `registerDashboardFeedStatusIpc.test.ts`）：宏观市场读数、看板源状态与 post-run source 的 IPC 注册
  （productId 参数注入；`oxDivision` 走 event-watch 公开 handler；post-run source 由产品 `bootstrap.ts` 单独登记）。
- `registerMacroRatesIpc.ts`（+ `.test.ts`）：宏观利率快照读取 IPC（productId 参数注入）。
- `registerPolicyPathIpc.ts`：政策路径读取 IPC（productId 参数注入）。

### `ui/`

- `ui/index.ts`：渲染层唯一公开入口（见上「入口」）；`indicatorCardCopy` 与 `macroIndicatorCardCopy` 各有一份
  `CardWhy`，公开入口只转出 `macroIndicatorCardCopy` 的那份，`indicatorCardCopy` 其余具名转出。

#### `ui/policy-path/`

- `PolicyPathCard.tsx`：利率路径卡（含 `PolicyPathUnavailable`「读不到」形态与 `PolicyPathCardText` 类型）；
  文案经 `PolicyPathTextProvider` 注入。
- `PolicyPathDrawer.tsx`：利率路径二级抽屉（分布、SEP 路径、决议票型、盘口口径证据）。
- `PolicyPathTextContext.tsx`：文案注入点（E5b）——`PolicyPathTextProvider` / `usePolicyPathText`，缺 provider
  抛具名错误。
- `PolicyPathSurface.tsx`（+ `.test.tsx`）：利率路径可见面组合（卡与抽屉挂载）。
- `usePolicyPathReading.ts`：利率路径读数 hook；读口由宿主注入（与 `MacroDrawerActions` / `useMacroIndicatorFacts` 同一注入做法）。
- `policyPathMonth.ts`：会议月份/日历日的语言化写法（`policyPathMonth`、`policyPathDay`）。
- `policyPathSettlementText.ts`：结算结论/定盘/已定论三组视图文案与拼句。
- `policyPathCard.css`、`policyPathDrawer.css`、`sourceAvailability.css`：卡与抽屉样式。

#### `ui/macro-indicator/`

- `MacroIndicatorDrawer.tsx`：关键指标 · 预期变化抽屉本体（已搬入包内，459 行）；产品组件/hooks/文案/读口
  全部经 `MacroIndicatorDrawerSlots` 注入，本文件不 import 产品；自 import `macroIndicatorDrawer.css`。
- `MacroIndicatorDrawerSlots.ts`：抽屉宿主注入面（纯类型）——components 9（ExpectationChart、ExpectationMarketLink、
  MiniReleaseCalendar、MappingRulesPanel、CalendarDayEventList、CalendarDayDetailLayers、DayStatusRows、
  OxDivisionBlock、MacroDrawerActions）、hooks 6、services 10（含 `productText` / `resolveProductTextKey`），
  以及 `EconomicCalendarText`（用到的结构子集）、`MappingRulesText`、`OptionsExpiryTierCopy`/`OptionsExpiryDayCopy`、
  `ExpectationPoint` 等结构类型与成员闭集数组。
- `IndicatorCards.tsx`：三张关键指标卡（已发布/下次发布两卡同屏、轮播与状态四态）。
- `indicatorCardCopy.tsx`、`macroIndicatorCardCopy.tsx`：卡片文案投影（状态行、标签、格式、预期差、来源句）。
- `indicatorCellNotes.ts`：单元格注的判据与文案（`cellNoteFor`）。
- `releaseCountdown.ts`：发布倒计时文案（`releaseCountdownFor`）。
- `macroIndicatorDrawerModel.ts`（+ `.test.ts`）：抽屉纯模型——日分组 `drawerDayGroups` / `dayGroups`、
  档位 `dayTierOf`、按利率相关性分层 `splitDayLayers`、市场结构区间 `marketStructureRangesOnDay`、
  `nextReleaseOf` / `defaultDayFor`。
- `macroIndicatorDrawerText.ts`（+ `.test.ts`）：抽屉两语表本体与 `MacroIndicatorDrawerText` 类型。
- `macroIndicatorMinicalText.ts`：迷你日历两语表（抽屉表依赖它）。
- `macroIndicatorDrawerMeasure.ts`（+ `.test.ts`）：只认量到尺寸的测量纯函数 `nextMeasuredSize`。
- `useDrawerPlotMeasure.ts`：抽屉里两张图（读数曲线、政策卡）的尺寸测量 hook（回调 ref + ResizeObserver，量不到就保持 0 不画）。
- `macroDrawerActionsCopy.ts`：抽屉右上角两个动作的文案（`macroDrawerActionsText`）。
- `MacroDrawerActions.tsx`：右上角「叫辰龙解读 / 发到已启用通道」组件；三个 IPC 方法由产品接线壳注入。
- `useMacroIndicatorFacts.ts`：三张卡的事实读口 hook；读 client 由产品适配对象注入。
- `types.ts`：`MacroIndicatorCardsText`、`IndicatorCardsCalendarText` 结构类型。
- `macroIndicatorDrawer.css`：抽屉样式表（与抽屉组件同笔搬入，内容零改动）。
- `macroIndicatorCardLabelCopy.test.ts`、`macroIndicatorDrawerMeasure.test.ts`、`macroIndicatorDrawerModel.test.ts`、
  `macroIndicatorDrawerText.test.ts`：随迁用例。
- 另含 `macroIndicatorDrawerClip.test.ts`、`macroIndicatorDrawerContainer.test.ts`、`releaseCountdown.test.ts`、
  `minicalCellCount.test.ts` 等随迁用例。

#### `ui/read/`

- 渲染层读口客户端：`policyPathReadingClient.ts`（+ `.test.ts`）、`coreIndicatorSourcePrefsClient.ts`、
  `intelligenceMacroSeriesReadingsClient.ts`、`macroRatesSnapshotClient.ts`、`manualMacroClient.ts`（+ `.test.ts`）。
  经 `invokeRegisteredMethod` 调已注册方法；读失败返回不可用，不补 0。

#### `ui/ust-curve/`

- `UstYieldCurveCard.tsx`、`UstYieldCurveSection.tsx`、`UstCurveChart.tsx`、`ustCurveModel.ts`、`ustRowLinks.ts`
  及对应 `.test.ts(x)` 与 `ustYieldCurve.css`：美债收益率曲线卡、截面、模型与行链接。

#### `ui/expectation/`

- `ExpectationChart.tsx`、`ExpectationMarketLink.tsx`、`ExpectationPanel.tsx`、`expectationChartCopy.ts`、
  `expectationChartGeometry.ts`、`readoutPlacement.ts`、`useExpectationSeries.ts` 及用例与样式：预期变化图、
  市场链接与读数位置。

#### `ui/mapping-rules/`

- `MappingRulesDialog.tsx`、`MappingRulesPanel.tsx`、`mappingRulesCells.tsx`、`mappingRulesCopy.ts`、
  `mappingRulesExport.ts`、`mappingRulesFilters.ts` 及用例：映射规则弹窗/面板、单元格与导出筛选。

#### `ui/assets/` 与 `ui/agentAvatar.ts`

- `assets/dragon.png` 与 `agentAvatar.ts`：辰龙头像资源与头像导出（`index.ts` 转出 `./agentAvatar`）。

## 仍留产品侧（及到期条件）

- **统一运行时自足（2026-12-22）**：`configureMacroResearchRuntime(ports)` 在 `start()` 里自建利率快照 / 宏观历史 as-of 读口、政策路径查询与采集运行时（`createPolicyPathRuntime` 起停）、`intelligence.queryMacroSeriesReadings` / `intelligence.macro.ratesSnapshot.query` / `intelligence.macro.policyPath.read` 三条 IPC 与辰龙殿写点（writer 取 `eventWatchReadPorts.calendarBackend()` 的同一份日历库）。`macroResearchReadPorts` 绑定与源开关回调经能力导出 `macroResearchSyncPolicyPathSchedules` 提供；`bootstrap.ts` 不再构造 `policyPathRuntime`、`policyPathQueryService`、`macroRatesSnapshot`、`macroHistoryAsOf` 或这些 IPC（仅保留把读口值喂给旧 `intelligenceModule.publicQueryService` 的过渡绑定）。
- **旧路径收口核对（2026-12-22）**：macro-research 已进 `platformCapabilities`，统一路径只走 `configureMacroResearchRuntime(ports)`；`configureMacroResearchIpc` 已不再作为公开入口导出。产品 `service/bootstrap.ts` 仍保留的旧 IPC/接线调用待殿开发摘除：`registerMacroMarketIpc`、`registerMacroRatesIpc`、`registerPolicyPathIpc`、`wireMacroIndicatorReadings`、`createPolicyPathRuntime`（及产品侧 `recordDragonHallEntry` 装配）；这些调用摘掉后，能力包内对应只服务旧路径的导出同批删除。

- **已无产品侧转发壳**：`jobs/{manualDailyMacro,manualMacroRead}`、`public-query/macroRouteQuery`、
  `ipc/registerCoreIndicatorSourcePrefsIpc.ts`、`service/wiring/macroIndicatorReadings.ts` 已迁入本包或删除
  （`0e69f6607`、`cb2764b10` 等）；消费方已改从 `@capabilities/macro-research` 或 `/ui` 直接 import。
  产品侧只剩装配接线与集成测试：`jobs/manualDailyMacro.test.ts`、`jobs/manualMacroRead.test.ts`、
  `service/intelligence/public-query/policyPathFactProjection.test.ts`、`macroReserveWiring.test.ts`、
  `analysis-runtime/analysisDragonWork.test.ts`、`store/workLogDragonWiring.test.ts`。
  （`analysis-runtime/macroEventAnalysisSkill.test.ts` 与 `application/macroSourceHealth.test.ts`
  已迁回本包；前者改为对照本包 manifest 的工具声明。）
- **产品接线/适配壳（保留，不是转发壳）**：
  - `desktop/pages/intelligence/macroIndicatorDrawerSlots.ts`：按 `MacroIndicatorDrawerSlots` 收拢产品组件/hook/
    服务/文案的适配对象（含对整张日历文案的三个组件/hook 薄包装与编译期结构一致性核对），挂载位传给抽屉；
  - `desktop/pages/intelligence/MacroDrawerActions.tsx`：把 `manualMacroClient` 三个方法注入包内动作组件；
  - `desktop/pages/intelligence/useMacroIndicatorFacts.ts`：把 `macroIndicatorClient` 注入包内事实 hook；
  - `desktop/pages/intelligence/macroIndicatorDrawerText.ts`：转发包内两语表，另保留 `holidayMarkersCopy` 读产品
    `productText` 日历 holiday 键（旧键 S9 才删）；
  - `service/intelligence/application/dataSourcePortBindings.ts`、`intelligenceModuleStores.ts` 等：采集/读口装配与
    IPC handler 注册按设计留产品接线；`contracts/agentSkills.ts` 只把技能模块指向本包。
- **共享文件待殿开发落（唯一写者）**：
  - `productText.ts`：产品旧键待 S9 删（`pages.intelligence.portal.dashboard.policyPath`、
    `calendar.holiday`，以及 `i18n/` 已持有副本的 `settings.intelligenceSources.*`）；
  - `workLogWritePoints.ts`：产品写点装配留产品；角色声明与记录内容已归本包；
  - `bootstrap.ts` 等：agent 读口/tools 与 IPC handler 注册留产品接线，C 阶段平台接管时改；
  - 设置抽屉入口：`capabilitySettingsLoaders` 已生成 `macro-research/core-indicators` 与
    `macro-research/policy-treasury-sources`，旧设置抽屉壳由全局 S10（settings-hub）切换。
- **留产品、无到期条件的域**：产品 `analysis-runtime/analysisSessionProfiles.ts` 聚合各能力 profile
  （`ustRatesProfile` 由本包导入并转出）；`macroReleaseTriggerFacts` 已删除，无残留引用。
- **复签状态**：W3 可见面（宏观指标卡、利率路径卡/抽屉、宏观指标抽屉与 CSS）已由界面设计复签通过
  （逐字节/结构零变化、挂载位等量替换）；S7 两张设置屏待 settings-hub 挂到产品后再复签，其中 4 句新文案在
  设置中心上线时过文案签。

## 守卫与验证

- `platform/product-registry/dataLayerBoundary.test.ts`（G1/G2/G3/G5/G6/G11）与
  `platform/product-registry/productBoundary.test.ts`：能力层不 import 产品、不点名产品 id 字面量。
- `platform/capability-registry/{validate,capabilityRegistrySync,capabilityDependencyGuard}.test.ts`：
  声明形状、生成 registry 同步与 G7 无环。
- 产品 `contracts/macroResearchPackageManifest.test.ts`：manifest 与产品角色表/技能注册/
  设置组件/cards/surfaces 对账。
- `capabilities/event-watch/application/expiryRegister.test.ts`：`PolicyPathLinkPort`、`derivedReleaseCalendarPort`
  等临时件已到期删除（0 命中）。
- 定向用例：`pnpm exec vitest run capabilities/macro-research`（2026-12-21 实测 92 文件 719 例）；产品侧抽屉 88 例与
  tabs/catalog/openTarget/detailLayers、卡/抽屉/设置/契约用例。

维护者：殿开发。
