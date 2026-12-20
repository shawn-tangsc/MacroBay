# funds-ledger（未羊 · 资金账房）

稳定币总量与净流、链上池子、BTC/ETH 现货 ETF 净流的读数、存储、卡片与判读。设计口径见
`docs-private/02-architecture/capability-layer-design-2026-12-17.md` §11.5（W1 第一只）；能力设置口径见
§3.4.4（v43）。

## 目录一览

| 目录 | 内容 | 一句话 |
|---|---|---|
| `agents/` | `roles.ts` | 未羊的 agent 声明（唯一真源） |
| `skills/funds/` | `SKILL.md` | 资金面三步判读技能（流向 → 持续性 → 背离） |
| `sources/` | 4 生产 + 1 测试 + 1 夹具 | 源身份/策略/节奏、两支解析器（DeFiLlama、CryptoETF） |
| `contracts/` | 7 生产 + 2 测试 | 资金域纯契约：ETF 流水、稳定币序列、查询 DTO、通知句、工作记录声明、公开查询方法 id |
| `capital-conditions/` | 8 生产 + 8 测试 | 稳定币口径：抓取、刷新、快照查询、状态、漂移、领先读数 |
| `etf/` | 5 生产 + 5 测试 + 2 夹具 | ETF 两源窗口、历史解析、合并、定稿修订 |
| `store/` | 3 生产 + 1 测试 | ETF 当前状态的形状/策略/迁移（`etfCurrentStateSchema.ts`）与 SQLite/内存存储；资金面工作记录存储（`capitalWorkRecordStore.ts`） |
| `signals/` | 1 生产 + 1 测试 | ETF 流出异常信号（`ModuleSignal<'etf-flows'>`） |
| `analysis/` | 10 生产 + 2 测试 | 资金面分析档位/题面/平静日/触发策略与稳定币信号 producer、工作记录内容 |
| `ui/` | 30 生产 + 15 测试 + 3 CSS | 资金卡 `CapitalConditionsPanel`、图表/表格/弹层、hooks 与模型、`read/` 读 client；3 份自有 CSS |
| `i18n/` | 4 生产 + 1 测试 | 资金卡两语文案表（T1：`zh-CN` / `en-US` / `tables` / `index`） |
| `settings/` | 6 生产 + 1 测试 | capital 三格源项配置（S3，§3.4.4） |
| 根 | `capability.manifest.ts`、`index.ts`、`browser.ts`、`README.md` | 声明与三个公开入口 |

测试与实现同目录放置；测试文件名即 `*.test.ts(x)`，不占生产名额。数据型夹具只有
`sources/fixtures/defillama-chains-sample.json`、`etf/fixtures/zeroxrouter-{btc,eth}-flow-history-structural.json`。

## 公开入口（三个代码入口 + `settings/` 目录）

| 入口 | 给谁 | 管什么 / 允许什么 / 禁止什么 |
|---|---|---|
| `index.ts` | 主进程、产品服务 | 运行时唯一入口：manifest、agents 声明、源策略与解析器、契约、capital-conditions、etf、store、signals 与查询契约。**可带 node**（`store/` 用 `node:fs`/`node:sqlite`），**不许转出 `.tsx`/CSS**，也不引 `settings/` |
| `browser.ts` | 渲染层与主进程的纯值 | 浏览器安全入口：`etfFlowStaleAfterMs`（96h，全仓唯一一份）、`cryptoEtfSourcePolicy`、`etfFlows` 9 符号、`stablecoinDailySeries`、查询类型、通知句、查询策略/校验器、ETF 异常信号纯函数，以及分析档位纯数据（`capitalProfile`、`capitalQuietProfile`、`capitalQuestions`、`capitalQuietDay`）。**不许 import `index.ts`，无 node/react**；G3 按包名显式名单放行（与 `ui/` 的通配刻意不同：browser 决定哪些纯值能进渲染包，逐包人看） |
| `ui/index.ts` | 产品渲染层 | 渲染层唯一入口：`FundsLedgerUiContext`、`ports`、卡片与图表/表格/弹层、模型、hooks、`read/` 读 client，以及 `settings/` 的 `CapitalSourceSettings`。可 react/antd，**不许拖入 node**（G15′）；产品只能从这里或 `@capabilities/funds-ledger/ui` 取 |
| `settings/` | 设置中心（经 `ui/index.ts` 转出） | 设置面的组件/模型/文案/读写 client/hooks。整目录只在渲染层使用，**不进根 `index.ts`，不碰 `node:*`，不引自己的 `index.ts`**（G15″）；manifest `settings[].component` 的文件名（去扩展名）就是 `ui/index.ts` 的导出名 |

择入口的对照：产品契约壳 → `browser`，组件 → `ui/index.ts`，装配/主进程 → `index.ts`。
`node:sqlite` 曾因契约壳指了 `index.ts` 漏进渲染包；新增壳或消费点时按上表选，不做「先指 index 再说」。

## `capability.manifest.ts`（现为 v8）

- `id`：`funds-ledger`；`name`：资金账房 / Funds ledger；`dependsOn: ['event-watch']`（`contracts/etfFlows.ts`
  的连续美股交易日判据取 `@capabilities/event-watch/browser`，是真边）。
- `agents`：来自 `agents/roles.ts`——`zodiac-goat`（lead，未羊，yellow，order 800，skills `['funds']`），
  没有小弟。角色行由本包唯一声明，运行时写校验与显示读同一份能力注册表，漂移由产品侧
  `fundsLedgerPackageManifest.test.ts` 逐项钉住。
- `sources` 四条：
  - `defillama-tvl`：站点 `defillama`，`https://api.llama.fi/v2/chains`，parser
    `./sources/defillamaParser.ts` / `parseDefillamaTvlPayload`；
  - `cryptoetf-etf-flows`：站点 `cryptoetf`，`https://api.cryptoetf.today/api/v1/flows/{asset}/funds`，
    `cadence: '10m'`，parser `./sources/cryptoEtfFundsParser.ts` / `parseCryptoEtfFundsResponse`；
  - `defillama-stablecoins`：站点 `defillama`，`https://stablecoins.llama.fi/stablecoins`（capital 设置面绑定的
    最小声明，不写 parser）；
  - `0xrouter-aggregate-provider`：站点 `0xrouter`，`https://0xrouter.app/cexdata/etf/{asset}/flow-history`
    （ETF 备用；最小声明，不写 parser）。
- `cards`：一条 `capital-conditions` → `./ui/CapitalConditionsPanel.tsx` / `CapitalConditionsPanel`；弹层在
  卡内，所以没有 `detail`。
- `settings`：一条 `id: 'capital'`，`title`：资金面 / Capital，`component`：
  `./settings/CapitalSourceSettings.tsx`，`sources`：`defillama-stablecoins`、`cryptoetf-etf-flows`、
  `0xrouter-aggregate-provider`（都必须在上面 `sources` 里，一个源项只被一个设置面声明）。
- `texts`：`{ module: './i18n/index.ts' }`（T1）：资金卡两语文案随包；缺 provider 时 `useFundsLedgerText`
  按壳层语言读包内表，`CapitalConditionsPanel` 的 `text` prop 省略时也用它；产品挂载处仍可注入解析器覆盖。
  **设置面文案**另有 `settings/fundsLedgerSettingsText.ts`。`entrypoints` 无新增，`internalTools` 保留
  `get_capital_conditions_snapshot`。

改 `capability.manifest.ts` 后跑 `pnpm generate:capabilities` 重生成
`capabilities/generated/capabilityRegistry.ts` 与 `capabilities/generated/capabilitySettingsLoaders.ts`；后者的键是
`funds-ledger/capital`，懒加载 `@capabilities/funds-ledger/ui` 的同名导出 `CapitalSourceSettings`。

## 逐目录说明

### `agents/`

- `roles.ts`：只存数据——未羊（`zodiac-goat`）的主代理人声明（标题、岗位名、颜色、排序、`skills: ['funds']`）
  与类型 `FundsLedgerAgentDeclaration`。不 import 实现、不读环境；`capability.manifest.ts` 从这里取
  `agents`。

### `skills/funds/`

- `SKILL.md`：资金面三步（第一步 流向 → 第二步 持续性 → 第三步 背离）。硬判据：单日不算趋势、1 日只做
  脚注；长窗没跟上写一次性；稳定币与 ETF 反向是结构在换不叫背离；同向只算确认、背离单独说。经
  `@capabilities/funds-ledger/skills/funds` 注册到产品技能表；打包条目在 `electron-builder.yml`。

### `sources/`

- `cryptoEtfSourcePolicy.ts`：CryptoETF 源身份与请求治理——`sourceId: 'cryptoetf-etf-flows'`、providerId、
  官方显示名、API 基址、限额（60 次/分，`x-ratelimit-*` 为准）、超时、响应体积上限、行数/基金条数/绝对量级
  边界、逐基金合计容差；纯函数 `cryptoEtfFlowFundsUrl`（`/api/v1/flows/{asset}/funds`）与
  `cryptoEtfAuthorizationHeader`。**`sourceId` 只在这里写一次**。
- `cryptoEtfRefreshSchedule.ts`：ETF 读数的固定刷新节奏——`collectionPreset: 'balanced'`、
  `intervalSeconds: 600`（10 分钟）；日频读数仍要发现「今天这一行刚定稿」，固定 10 分钟，不交给通用预设。
- `cryptoEtfFundsParser.ts`：CryptoETF `/funds` 响应解析器（`parseCryptoEtfFundsResponse(body, asset)`）与
  `CryptoEtfFundsParseResult` / audit / settled day / reason 类型；只收已观测到的结构，不保留源端文本。
- `defillamaParser.ts`：DeFiLlama `/v2/chains` TVL 解析（`parseDefillamaTvlPayload`）。
- `fixtures/defillama-chains-sample.json`：解析器夹具。

### `contracts/`

- `etfFlows.ts`：ETF 净流的唯一规则与纯函数（9 符号：`etfFlowPolicy`、`etfFlowAnomalyPolicy`、
  `etfFlowSignalOutletPolicy`、`isEtfFlowSignalOutletOpen`、`computeEtfCumulativeFlow`、
  `latestCompleteWindow`、三个类型 `EtfFlowSignalOutlet`/`EtfFlowSignalOutletSwitch`/`EtfCumulativeFlowWindow`；
  另导 `EtfCapitalFlowUpdate`）。连续交易日判据取 `@capabilities/event-watch/browser` 的
  `areConsecutiveUsEquityTradingDays`（因此 manifest `dependsOn: ['event-watch']`）；测试 27 例随实现。
- `stablecoinDailySeries.ts`：稳定币逐日序列的窗口口径——`STABLECOIN_WINDOWS`、`netFlowForWindow`、
  `snapshotFromStablecoinSeries`、`summarizeStablecoinSeries` 与 `StablecoinSeriesSnapshot` 等类型；
  「柱之和 = 窗口差」在这里唯一实现。
- `capitalConditionsQueryTypes.ts`：只放类型——快照查询输入/结果、`EtfProjection`、`EtfPublicAssetSnapshot`、
  `EtfPublicFlow`、`EtfPublicSnapshot`、`EtfPublicSourceId`。
- `capitalConditionsQueryContracts.ts`：快照/逐日流/ETF 公开快照的策略与校验器
  （`isValidCapitalConditionsDailyFlows`、`isWithinCapitalConditionsSnapshotDtoBudget`、
  `isValidEtfPublicSnapshot(value, etfStaleAfterMs)`、`toEtfPublicSnapshot`、`isVisibleEtfPublicSnapshot` 等）。
  **`etfStaleAfterMs` 是显式参数、无默认值**：数字只有 `browser.ts` 的 `etfFlowStaleAfterMs` 一处，装配与
  渲染层各自显式传它。
- `capitalFlowNotificationSentences.ts`：资金流通知的两语句子、`netFlowDirection`、`readerDayKey`
  （读者日）以及两语类型；通知编排（事件键、发送）留产品。
- `workLogActorDeclaration.ts`：本能力主代理人（未羊）的工作记录声明（`fundsLedgerActorDeclaration`：actorKey、
  启用、payloadSchemaVersion、payload 字段、写点、事件类型与标题键），只依赖平台
  `@platform/agent-hall/contracts/workLog` 的类型；产品装配期把它注册进 `@platform/agent-hall`。
- `publicQueryMethods.ts`：本包按需读用的公开查询方法 id（`FUNDS_LEDGER_PUBLIC_QUERY_METHODS.queryCapitalConditionsSnapshot`）；
  包内只写方法 id，不写产品 id，路由由平台 `invokeRegisteredMethod` 查生成表完成。

### `capital-conditions/`

稳定币一路的全部实现（产品旧路径已随 C8 删除，不再有转发壳）：

- `capitalConditionsHttpClient.ts`：传输策略（稳定币快照 `/stablecoins` 与历史
  `/stablecoincharts/all`、1 MiB / 2 MiB 响应上限、`redirect: 'manual'`、`cache: 'no-store'` +
  `Cache-Control: no-cache` 两层防缓存、仅 `application/json`）与 `createCapitalConditionsHttpClient`
  （平台注入 `CapitalConditionsPlatformFetch`，不裸 fetch）；带响应头/字节账本回执。
- `capitalConditionsRefreshService.ts`：一轮刷新的总装——读源、解析快照与逐日历史、按已结算段判
  `updated | unchanged | unavailable`，并带回 `verifiedAt`、`lastDays`、`settledSegmentDrift`（只记账，不进
  闸门、不挡写库）。
- `capitalConditionsSnapshotQuery.ts`：有界历史快照查询服务——按 `asOf` 取「那一刻之前已知且已核」的最新点，
  严格输入形状校验（`asOf` + `allowStale`）、DTO 字节预算、ETF 投影；`etfStaleAfterMs` 由 deps 注入
  （产品装配传 `marketPulsePolicy.etfStaleAfterMs`），契约里不写默认值；读失败给出 `EtfProjection` 原因码。
- `capitalConditionsSourceIntegration.ts`：`capitalConditionsSourcePolicy`（`sourceId:
  'defillama-stablecoins'`）与源集成适配器（`refresh` / `probe` / `getHealth(enabled)`），给产品采集编排
  调用。
- `settledSegmentDrift.ts`：已结算段漂移——比较同一批已定稿交易日两次读数差多少，产出 `SettledSegmentDrift`
  与 `settledSegmentDriftLogLine`（只记账不挡写库）。
- `stablecoinCapitalCurrentStateStore.ts`：稳定币当前状态（`CapitalBasis`、快照状态、健康）的策略、存储形状、
  `createCapitalConditionsCurrentStateStore` 与内存/JSON 文件两种 `CapitalConditionsStateStorage`；保留期与
  写入规则都在这里。
- `stablecoinCapitalParser.ts`：稳定币源身份口径（`coreStablecoinIdentityPolicy`：USDT/USDC 的 assetId、
  pegType、锚；`coreStablecoinIdentityFields`）与三个解析：`parseStablecoinCapitalSnapshot`（身份校验）、
  `parseStablecoinTodayTotal`（序列里今天那格总供给）、`parseStablecoinDailyHistory`（逐日总供给→日净流）；
  数字只从逐日序列派生。
- `fundsLeadReadings.ts`：资金面两条领先读数（信用利差 HY/IG、美元融资 USD/JPY、逆回购、TGA）的纯判定——
  日频收盘、必须带自己的观测日，读不到返回 `missing`（不返回 0、不拿上一交易日顶）；只在本机展示，
  不缓存/转发源端原始序列。

### `etf/`

ETF 两源（主 CryptoETF、备 0xRouter）的读数窗口与定稿修订：

- `etfCurrentStateRefreshService.ts`：ETF 当前状态刷新——只区分「解析到源」与「没有可用源」
  （`EtfSourceResolution`，缺失/冲突 fail-closed）；产出 `etf-flows` 的 `ModuleSignal`，驱动异常信号与
  `reportSettledEtfRevisions`；启用/凭据未过时零请求零写。
- `etfCurrentStateWindow.ts`：窗口策略与构造——`sourceId: 'cryptoetf-etf-flows'`、旧 id `0xrouter` 只读迁移、
  资产 BTC/ETH、至少 5 个完整共同交易日、每资产最多 30 行、单日绝对流上限；`buildEtfCurrentStateWindow`、
  `isValidEtfCurrentStateWindow`、来源映射与基于 `node:crypto` 的 `etfWindowRevision`（只在运行时入口可达）。
- `etfFlowHistoryParser.ts`：0xRouter 流水历史的结构投影解析（`parseEtfFlowHistoryResponse`、
  `hasObservedEtfFlowHistoryShape`），只保留 `date`/`changeUsd`/`updateTime`/可选 `source`，不保留源端文本。
- `etfSettledRevision.ts`：已定稿交易日再次变化时记一条（前值/后值/资产/交易日），只在两次读取都已静置满
  结算窗口的日子上比；只记账、不翻案、不挡写库。
- `etfSourceMerge.ts`：两支流水的逐日合并——同一天两源都同值保留旧行、不同值用主源、单边有值用单边；
  相等只比 `changeUsd`（避免抓取时刻造成假变更）；合并后窗口不变 → revision 不变 → store `replace`
  返回 `unchanged`。
- `fixtures/zeroxrouter-{btc,eth}-flow-history-structural.json`：解析器结构夹具。

### `store/`

- `etfCurrentStateSchema.ts`：ETF 当前状态的形状、策略、迁移与校验——`schemaVersion: 2`、窗口字节上限 16 KB /
  状态 256 KB / 原子盘 512 KB、快照年龄、历史归档覆盖 30 小时/密集 2 小时/最多 48 条、30 分钟稀释等；
  `migrateEtfCurrentState`、`isValidEtfCurrentState`、`isSafeState` 与 `EtfCurrentStateStorage` 类型。
- `etfCurrentStateStore.ts`：`createEtfCurrentStateStore`（read/compare/replace 当前窗口、历史归档、读失败
  记 `readFailed` 并退空态）、内存/JSON 文件存储与 SQLite 存储（`node:sqlite` + `node:fs`）。**别的能力包
  不许直接读这个库**，一律走本包入口。
- `capitalWorkRecordStore.ts`：资金面工作记录（`CapitalWorkRecord`）的 SQLite 表建表/读写/按稳定币日查询与
  `createCapitalWorkRecordStore`；工作记录内容由 `analysis/capitalWorkLogContent*.ts` 生成，产品装配用
  `analysis/capitalWorkRecordWriter.ts` 写入。

### `analysis/`

资金面（capital / capital-quiet）的分析配置、触发判定与工作记录内容（A1，2026-12-20）：

- `capitalProfile.ts`：capital 分析档位（`SessionProfile`：五问/七问、芯片、四段叙事、题面切片等），只从
  `capitalQuestions.ts` 与 `@capabilities/shared-contracts` 的档位形状组装；`browser.ts` 导出给产品聚合。
- `capitalQuietProfile.ts`：capital-quiet 平静日短版档位（三问/结论/观察点/芯片），由平静日判定切换，
  产品 `analysisSessionDialogueExecution` 按 capability 的 browser 入口选择。
- `capitalQuestions.ts`：两档的题面问题集（`capitalQuestions` / `capitalQuietQuestions` 与对应
  `SessionOpenQuestionSet`），全部是 `@capabilities/shared-contracts` 的纯数据。
- `capitalQuietDay.ts`：平静日判据 `capitalQuietDayPolicy` / `decideCapitalQuietDay`（1 日/7 日变化落噪音带
  内算 quiet；缺窗口不算平静；与触发阈值不是同一套数）。
- `stablecoinTriggerPolicy.ts`：稳定币触发阈值 `stablecoinTriggerPolicy` 与 `decideStablecoinTriggers`
  （三条规则：daily-jump、flow-7d、direction-flip；方向/幅度口径在这里唯一一份）。
- `capitalStablecoinSignal.ts`：稳定币信号 producer——`capitalStablecoinSignalPolicy`（模块 `capital`、
  calendar-day、到货规则 + 三条阈值规则）、`buildCapitalStablecoinSignals`、
  `capitalStablecoinUnavailableSignals`、`createCapitalStablecoinSignalQuery`、`capitalRuleWindowDays`。
  用 `@capabilities/shared-contracts` 的 `ModuleSignal<'capital'>`/`buildSignalDedupeKey`/`withRuleWindow`/
  `moduleSignalContract`，不依赖 briefing 的闭集校验；读快照走调用方注入的 `readSnapshot`（产品
  `attachModuleSignals` 传卡片同一读口）；未就绪给 `unavailable` 与覆盖数，不补数字。
- `capitalWorkGaps.ts`：资金面工作记录缺口（`capitalWorkGaps` 与 `CapitalGapInput`/`CapitalWorkGap`），按
  `@capabilities/event-watch/browser` 的交易日判缺日/缺窗口。
- `capitalWorkRecordWriter.ts`：把分析运行接到 `store/capitalWorkRecordStore.ts` 的写入器
  `createCapitalWorkWriter`（对象/摘要/缺口等落成 `CapitalWorkRecord`）。
- `capitalWorkLogContent.ts`：从一份快照与闸门判定生成资金面工作记录的内容（标题参数、摘要、四段正文、
  触发键、对象），`capitalWorkLogContentOfRun.ts` 从运行库按 runId 取回并解析失败/事实（读 `node:sqlite`）；
  两者都有测试。
- 旧路径：C6 的 `analysis/analysisCapitalQuietDay.ts` 转发壳已由 `fbf422d3c` 删除，两个消费方
  （`analysisSessionDialogueExecution.ts` 与 `analysisCapitalQuietDay.test.ts`）已改指
  `@capabilities/funds-ledger/browser`；产品 `analysis/analysisSessionProfiles.ts` 只是按能力包 browser
  入口聚合档位。产品侧 `fundsSkillSteps.test.ts`、`stablecoinTriggerPolicy.test.ts`、
  `capitalWorkRecordWriter.test.ts`、`capitalWorkContentNoGate.test.ts`、`analysisSessionCapital*.test.ts`
  仍留作集成用例（读包入口）；`signals/capitalStablecoinSignal.ts` 已删，产品
  `signals/capitalStablecoinSignal.test.ts` 的 import 改指 `@capabilities/funds-ledger`。funds-ledger 的
  转发壳现为 0 个。

### `signals/`

- `etfFlowAnomalySignal.ts`：ETF 流出异常规则——`etfFlowAnomalyPolicy`（窗口与基线）、
  `etfFlowSettlePolicy`、`etfFlowFreshnessPolicy`、`settledEtfFlowRows`、
  `buildEtfFlowAnomalySignal`、`etfFlowAnomalyUnavailableSignals`。用共享契约
  `@capabilities/shared-contracts` 的 `ModuleSignal`/`buildSignalDedupeKey`/`moduleSignalContract`，不调用
  产品 `isModuleSignal`；求和/去重桶/覆盖检查取 `contracts/etfFlows.ts` 与
  `@capabilities/event-watch/browser` 的交易日判据。未就绪给 `unavailable`，不补数字。

### `ui/`

产品渲染层只经 `@capabilities/funds-ledger/ui` 取；本目录内部按「一卡一文件、就近 CSS/测试」放：

- `index.ts`：只转出，不写组件、不做注册（转出上下文、端口类型、卡片/图表/表格/弹层、模型、hooks、
  `read/` 读 client，以及 `settings/` 的 `CapitalSourceSettings`）。
- `FundsLedgerUiContext.tsx`：两个 provider——`FundsLedgerTextProvider`/`useFundsLedgerText`（文案解析器；
  T1 后 provider 可选，缺 provider 时按壳层语言读 `../i18n` 包内表、不再抛
  `funds-ledger-text-provider-missing`；产品仍可注入解析器覆盖）与 `FundsLedgerUiChromeProvider`/`useFundsLedgerChrome`
  （卡头徽记与名称、分析状态白话、信号详情与读失败槽位；缺 provider 抛
  `funds-ledger-ui-chrome-provider-missing`，槽位无默认回落）。
- `ports.ts`：渲染层端口形状（产品实现结构化满足）——`FundsLedgerCapitalConditionsClient`（快照查询）、
  `FundsLedgerSignalClient`（信号分析查询）、`FundsLedgerMacroSeriesClient`（宏观序列读数，`state` / `series`
  / `readings` 或 `reasonCode` 的窄形状）、`SourceCellOff`（格被关掉时给源名与去配置动作）。
- `CapitalConditionsPanel.tsx`：**资金卡本体**（稳定币与 ETF 净流同一张面板）——props 接收
  `state`、`text?`、`onRefresh`、`refreshing`、`refreshFailed`、`cellAvailability`、`leadGroups`、`leadStory`；
  `text` 省略时用包内 `useFundsLedgerCardText()` 的两语表（产品挂载仍可传 `productText` 覆盖）；内部用
  `capitalConditionsModel`/`capitalConditionsPresentation` 组织读数、表格、图表与弹层；被产品
  `CapitalConditionsCardHost` 挂载，manifest `cards[0]` 指向它。
- 图表与配套：`CapitalFlowChart.tsx`（稳定币+ETF 流图）、`CapitalLeadChart.tsx`（领先读数图，带 hover 用例）、
  `CapitalLeadConditionsBlock.tsx`、`CapitalLeadSparkline.tsx`、`CapitalFlowLegend.tsx`、`capitalFlowTooltip.ts`
  （图表 tooltip 几何与文案）、`capitalFlowRows.ts` / `capitalFlowFormat.ts` / `capitalFlowLabels.ts` /
  `capitalFlowAccessibleName.ts` / `capitalCardStatusTone.ts`（行/格式化/标签/可访问名/状态色纯函数与测试）。
- 表格与弹层：`capitalTables.tsx`（稳定币与 ETF 读数表）、`CapitalFlowDailyTable.tsx`（逐日明细表）、
  `CapitalFlowDialog.tsx`（资金流弹层，卡内弹层不需要 `detail`）、`EtfFlowAnomalySignal.tsx`
  （异常 chip 与详情对话框，消费 `renderSignalDetail` / `renderSignalReadIssue` 槽位）、`capitalUnavailable.tsx`
  （读不到/未就绪的呈现）。
- 模型与读数：`capitalConditionsModel.ts`（卡片状态/行/摘要模型，含 ETF 用例）、
  `capitalConditionsPresentation.ts`（呈现派生）、`capitalConditionsCollection.ts`（读数集合与窗口）、
  `capitalEtfReading.ts`（ETF 行按 `etfFlowStaleAfterMs` 判陈旧：超 96h 为 `state: 'unreadable'` +
  `missing: { source-unreadable }`，不显示旧数）、`capitalStablecoinSeries.ts`、`capitalRowSource.ts`
  （行的来源/停用判定）、`capitalLeadReadings.ts`（领先读数模型）。
- hooks：`useCapitalConditions.ts`（快照读、刷新、`signalClient`/`runSourceNow` 必填端口，无默认回落）、
  `useCapitalLeadReadings.ts`（领先读数读取）。
- `read/intelligenceCapitalConditionsClient.ts`：资金面快照读口（B1，产品旧路径为薄转发壳）——经平台
  `invokeRegisteredMethod` 查生成路由表（不写产品 id），按本包 `capitalConditionsQueryContracts` 校验
  exact-shape 并用 `etfFlowStaleAfterMs`；输入不合法/形状不符/超预算一律 `unavailable`，不把半份数据画上卡。
- 样式：`capitalConditions.css`（含 `292f40bc7` 搬回的全部 `.mi-capital-conditions*` 规则与 3 颗
  `--mi-dashboard-capital-*` 变量）、`capitalFlowChart.css`（含 `.mi-capital-conditions__chart-day i` 柱形规则与
  `--mi-dashboard-etf-flow-axis-width/-chart-height`）、`capitalSignalDialog.css`。卡片规则已自足；仍由产品页面根
  提供的是页面级变量（见「已知不自足与到期条件」）。
- 测试：15 个纯模型/渲染/上下文/读口测试（`FundsLedgerTextContext`、`capitalSignalDialog`、
  `read/intelligenceCapitalConditionsClient`、`capitalConditionsCollection`、`capitalConditionsModel.etf`、
  `capitalFlowAccessibleName`、`capitalFlowChart`、`capitalFlowFormat`、`capitalFlowLabels`、
  `capitalFlowLiveSurfaces`、`capitalFlowRows`、`capitalFlowTooltip`、`capitalCardStatusTone`、
  `capitalStablecoinSeries`、`CapitalLeadChart.hover`），与实现同目录。

### `i18n/`

T1（`44f28a267`）搬入的资金卡包内两语文案表：

- `zh-CN.ts` / `en-US.ts`：`productText` 的 `capitalConditions` 块逐字照搬（89 个顶层字段；展平 118 zh / 117 en），
  外加 `pages.intelligence.portal.data.{temporarilyUnavailable,retry,sourcesNotEnabled,sourcesNotEnabledWithSource}`，
  以及 `pages.intelligence.portal.dashboard.crossAsset.enableData`（取自 market-watch 包内表，保证缺 provider 时完整）；
  两语唯一差异是既有语言专属金额读法 `a11yAmountYi/Wan`（zh）与 `a11yAmountMillion`（en）。
- `tables.ts`：展平、`resolveFundsLedgerText(language,key,params)`（查不到返回空串、缺参保留占位）、
  `fundsLedgerTextKeys`、`fundsLedgerCardText`（面板 `text` 对象）。
- `index.ts`：`useFundsLedgerTextKey` / `useFundsLedgerCardText`（语言取平台 `useShellLanguage`）；
  manifest `texts.module` 指向这里。
- `i18n.test.ts`：两语共有键集、非空值、UI 用到的产品键全有、对象/查表一致、未知键与参数格式化。

### `settings/`

capital 三格（稳定币、ETF、ETF 备用）的源项配置，按 §3.4.4 归本包：

- `CapitalSourceSettings.tsx`：设置面组件（默认导出名 `CapitalSourceSettings`，文件名即导出名，经
  `ui/index.ts` 转出）。只渲染 capital 一张模块卡：两组（`稳定币` / `ETF`，含 `ETF 备用`），三个格 id
  `capital:stablecoin` / `capital:etf` / `capital:etf-fallback`，源名与旧屏逐字一致。复用
  `@capabilities/data-sources/ui` 的 `cellRow` 与频率行，保证行 DOM/类名/属性与旧屏同一套。props：
  `onState?`（设置中心保存栏上报位，本体立即写、无脏状态）、`onOpenSourceConfig?`（源未开启时整行跳转的
  宿主回调；settings-hub 已按 `6e3a057e6` 传入，点击切到通用「数据源」入口并定位到该源；缺回调时
  `cellRow` 只作纯展示，不再给出 `role=button`/`tabIndex`）。
- `capitalSourceSettingsModel.ts`：三格的唯一模型——`FUNDS_LEDGER_CAPITAL_MODULE`（`cellKey`/`sourceId`/
  `labelKey`/`fallback`/`fact`）、`fundsLedgerCapitalCellId`、`fundsLedgerCapitalCellGroups`（按去掉
  `-fallback` 的格键归组）、`fundsLedgerCapitalCellEnabled`（缺键主格开、备用关）、
  `fundsLedgerSettingsSourceRows`（`data-setting-key`/`data-setting-template`/`data-source-row` 锚点）与三格的
  站点/端点表。格键与源 id 是读者已存设置的稳定主键，不许随显示名漂移。
- `fundsLedgerSettingsText.ts`：设置面两语文案（`resolveFundsLedgerSettingsText` 与
  `fundsLedgerSettingsCopy`）。含本包自己的标题/三格名/源名，并保留共享展示件按旧键名取的
  `settings.intelligenceSources.*` 句子；**逐字照搬搬迁前的旧屏**（包括三格卡头在英文界面也是中文这一旧屏事实，
  本地化是另一笔可见变化）。
- `fundsLedgerSettingsClient.ts`：设置面读写 client——方法名常量 `FUNDS_LEDGER_SETTINGS_METHODS`（
  `intelligenceSources.getSettingsView`、`listProfiles`、`saveProfile`、`intelligence.readCellEnabled`、
  `setCellEnabled`、`setCellSelection`）与 `fundsLedgerSettingsClient`。经平台 `invokeRegisteredMethod`
  查生成路由表（不写产品 id），`{ ok: false, error }` 还原为抛错；响应形状最小校验。
- `useCapitalSourceSettingsData.ts`：数据面 hook——并行读设置视图与源档案，读格级开关（读失败保持空表、
  不画成「全关」）；按旧屏同一算法派生出「哪些源可调档（`presets`）/哪些走内置频率（`builtinCadence`）」；
  格开关写 `setCellEnabled` + 开格时 `setCellSelection`（同组互斥、先关同组再开自己），写失败按旧屏语义
  不假装生效；改档写 `saveProfile`（复用 `toSaveProfileInput`/`upsertProfile`），失败回滚并保留一次重试；
  订阅/广播 `sources` 设置域 revision（自己的 origin 不回读），并挂 `useCapitalSourceCadence`。
- `useCapitalSourceCadence.ts`：三格的「当前间隔 / 下次采集」读数——`window.platform.jobs.listSchedules()`
  里按 `id === sourceId` 或 `:sourceId` 后缀找排期（不写死产品 job 前缀），再交给
  `@capabilities/data-sources/browser` 的 `readSourceCadence` 投影；桥缺失/调用失败 = `available: false`
  （界面不画读数并让 ⓘ 说明），不画成 0。
- `CapitalSourceSettings.test.tsx`：9 例——模型分组/文案、三行渲染、英文名、备用格互斥写 payload、改档
  `saveProfile` payload、写失败回滚/重试、读失败 error+重试、源关掉时的跳转回调。

**与旧屏的关系（现状）**：旧产品「采集与数据」设置屏已随 S9 退场（产品旧设置抽屉文件已删），产品侧的
新旧等价用例 `products/market-intelligence/desktop/settings/intelligence-sources/fundsLedgerSettings.equivalence.test.tsx`
也随旧屏一并删除，不要再引用它。S10 已落：`products/market-intelligence/desktop/pages/intelligence/SettingsHubMount.tsx`
把 `SettingsHubDrawer` 挂进 `CryptoIntelligenceDashboard`，设置中心按 manifest `settings` 发现本组件并经生成的
`capabilitySettingsLoaders.ts` 懒加载 `CapitalSourceSettings`。当前证据是包内 `CapitalSourceSettings.test.tsx`
（9 例：三格渲染/互斥切换/改档 payload/失败回滚重试/读失败/源未开启回调）。

## 跨层依赖（谁用谁）

- 本包 → 产品：**没有**（G2 扫 `capabilities/**`，含 `import type`）。
- 本包 → 同层：`@capabilities/event-watch/browser`（连续美股交易日，`etfFlows`）；`@capabilities/shared-contracts`
  （`ModuleSignal`、`SignalAnalysisStateView` 等）；`@capabilities/data-sources/browser`（`readSourceCadence`）；
  `@capabilities/data-sources/ui`（`cellRow`、`BusinessCardFrequencyRow`/`FrequencyReadout`、`subscribeSettingsRevision`/
  `notifySettingsRevision`/`createSettingsOrigin`、`toSaveProfileInput`/`upsertProfile` 与共享样式）。
- 本包 → 平台：`@platform/desktop/ipc/invokeRegisteredMethod`（设置写/读路由）、`@platform/ui/*`（组件、
  `useShellLanguage`、`useShellTimeZone`）、`@platform/jobs`（仅类型）、`@platform/storage/*`（SQLite/原子 JSON
  写）、`@platform/settings/schema/appSettings`（语言类型）。
- 产品 → 本包：主进程/服务走 `@capabilities/funds-ledger`（`index.ts`）；渲染层契约壳走
  `@capabilities/funds-ledger/browser`；组件走 `@capabilities/funds-ledger/ui`（含 `settings` 组件）。当前产品
  侧仍引用本包的入口消费方包括 `intelligenceModule*` 装配、`capital-conditions/` 读链、`public-query/`、
  `activationRegistry`、`sourceCatalogEntriesMacroMarket`、`cryptoEtfFlowClient` 等；它们不在本包内，本包
  只保证入口导出稳定。

## 留产品侧（不在本包，含到期条件）

- **旧路径转发壳：0 个**。C8 slice 2d（`bb99b384c`，2026-12-19）删了 funds-ledger 的 12 个旧路径壳
  （`contracts/` 3 个、`service/intelligence/capital-conditions/` 7 个、`signals/etfFlowAnomalySignal.ts`、
  `store/etfCurrentStateStore.ts`）；A1 的 `signals/capitalStablecoinSignal.ts` 已于 2026-12-20 删除、测试改指
  `@capabilities/funds-ledger`；C6 的 `analysis/analysisCapitalQuietDay.ts` 也已由 `fbf422d3c` 删除，
  `analysisSessionDialogueExecution.ts` 与 `analysisCapitalQuietDay.test.ts` 改指
  `@capabilities/funds-ledger/browser`。
- **资金通知编排两文件**留产品：`service/intelligence/capital-conditions/stablecoinCapitalUpdateNotifier.ts`
  + 其用例、`signals/capitalFlowUpdateNotifier.ts` + 其用例。两者依赖产品 `notificationEventKeys`
  （`MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS` 的 `capitalFlowEtfUpdated` / `capitalFlowStablecoinUpdated`）
  与 `signals/notificationSentenceTemplate`（`composeBothLanguages` / `fillTemplate`）；稳定币提醒链路 P1
  「值变了」的键 `capital-flow-stablecoin-update:{day}`、一天一条、弹框+桌面、不穿透免打扰全部原样。
  **到期条件（两段，可判定）**：
  ① `notificationEventKeys` 按能力拆——资金流两键（`capitalFlowEtfUpdated`、`capitalFlowStablecoinUpdated`）
  进 funds-ledger 并落 manifest 事件声明，平台键留平台；
  ② `notificationSentenceTemplate` 进 `platform/notifications`（它现在是通用纯函数，4 个消费者全在产品、
  能力包 0 个；包里 `briefing/ui/page/dailyBriefingIssueLabels.ts` 的同名 `fillTemplate` 语义不同——缺值保留原样、
  返回 string，不许顺手合并）。两件落库后，两个 notifier 随资金流事件键进 funds-ledger，产品只留装配与投递接线。
  **到期断言**：包内出现资金流两键声明、产品 `notificationEventKeys` 无这两键、产品 notifier 文件 0。
  **不新增 `shared-contracts` 文件**，两个 notifier 与 `stablecoinCapitalUpdateNotifier.test.ts` 一行不动。
- `service/intelligence/capital-conditions/stablecoinSeriesSurfaces.test.ts`：跨「卡片/简报/AI 上下文/通知」
  四面的产品集成用例（读 `projectCapital` 与 `buildMarketPulseRows`），不进包。
- 产品 `desktop/features/industry/capital-conditions/`：3 个挂载/提供件
  （`CapitalConditionsCardHost.tsx`、`ProductFundsLedgerUiProvider.tsx`、`useProductFundsLedgerChrome.ts`）与
  **17 个集成用例**（产品侧文案/IPC/挂载，正在改走包内表；CSS 断言已改读包内
  `ui/capitalConditions.css`）；它们从 `@capabilities/funds-ledger/ui` 取组件，产品侧提供真实客户端与挂载。
  `useProductFundsLedgerChrome.ts` 里的槽位实现：`IdentityBadge`/`IdentityBadgeName` 取平台件，
  `renderSignalDetail` 走平台 `SignalDetail`，`renderSignalReadIssue` 仍走产品
  `features/industry/shared/SignalReadIssue.tsx`，分析状态句取产品徽章映射与 derivatives 的
  `signalAnalysisBadgeSentence`。**到期**：`SignalReadIssue` 在第二只能力包也要用、或
  `capabilities/shared-ui/` 建立时，把组件本体连同 CSS 提进公共件并删槽位；产品挂载件随 C8/壳收口。
- 资金面卡片文案已随包（`44f28a267`）：`capabilities/funds-ledger/i18n/` 持有两语表，manifest v8 声明
  `texts`，`FundsLedgerTextProvider.resolveText` 可选、缺 provider 时 `useFundsLedgerText` 读包内表、
  `CapitalConditionsPanel` 的 `text` prop 省略时也走包内表。**产品侧在飞**：`CryptoIntelligenceDashboard`
  挂载处已去掉 `text={text.capitalConditions}` 改走包内默认（资金情绪收口），17 个集成用例随之改走包内表；
  `productText` 的 `capitalConditions` 块与 `portal.data` 四个键仍待殿开发按清单删除，删前仍算产品侧待删键。
  「卡片文案随包（texts）是后续批次」这条到期项已关闭。

## 已知不自足与到期条件

- **卡片 CSS 已收回包（`292f40bc7`，2026-12-20）**：`cryptoDashboard.css` 里全部 `.mi-capital-conditions*`
  （含 `__dialog`）118 条规则（117 条顶层 + `@container` 内 1 条 `__content-row`）、约 250 行，以及 3 颗
  `--mi-dashboard-capital-*`（`content-column-gap: 32px`、`content-row-gap: 14px`、`summary-allocation: 10fr`）
  已整段搬进包内 `ui/capitalConditions.css`；规则/变量声明
  原样、块内顺序与 `@container (max-width: 899px)` 块保留，产品 `cryptoDashboard.css` 现在 0 条 capital
  选择器。层叠与变量核对后，包内规则自足。
- **仍由产品页面根提供的页面级变量**（不是资金卡规则，换壳要带上）：`--mi-dashboard-etf-flow-block-gap`、
  `--mi-dashboard-etf-flow-tooltip-width`、`--mi-dashboard-market-flow-allocation`、`--mi-reading-note-*`、
  `--mi-dashboard-chart-dxy` / `--mi-dashboard-chart-gold`，以及 `pages/intelligence/intelligence.css` 的
  `--mi-dashboard-muted` / `line` / `text` / `etf-*` / 状态色板；`--mi-dashboard-etf-flow-axis-width` /
  `--mi-dashboard-etf-flow-chart-height` 已在本包 `ui/capitalFlowChart.css`。这些页面级变量的归属保持为产品。
- 例外一条已随卡搬走：`.mi-capital-conditions__chart-day i` 的 `height: var(--mi-flow-height)` 那一整行
  （柱形四条声明）在 `ui/capitalFlowChart.css`，产品 `cryptoDashboard.css` 只剩删除；层叠顺序经界面设计
  核对（同元素另 6 条属性选择器特异性更高，包内无同权重竞争）。
- `sourceAvailability.css`（产品共享样式）由产品页级加载，包内不复制。**到期条件**：提到 `platform/ui` 或
  `shared-ui` 时连 derivatives 一起收（它也在用）。
- `etfFlowStaleAfterMs`（96h）仍只在 `capabilities/funds-ledger/browser.ts:3` 一处定义（不动、不复制、不注入）；
  `capabilities/briefing/contracts/marketPulse.ts` 从 `@capabilities/funds-ledger/browser` 取它放进
  `marketPulsePolicy.etfStaleAfterMs`，产品 `contracts/marketPulse.ts` 只是转发壳（转 `@capabilities/briefing/browser`），
  渲染层与装配照旧读 `marketPulsePolicy.etfStaleAfterMs`（同源断言不改）。跨能力消费者只有 `briefing`：
  `capabilities/briefing/capability.manifest.ts` 的 `dependsOn` 已声明 `funds-ledger`（`capabilityDependencyGuard`
  的 `LEGACY_UNDECLARED_DEPENDENCIES` 已去掉这条），走公开入口。**C8 判据按两条事实看**：① 产品装配仍直接
  import 本包（34 个非测试文件），那是全局 C8 收口、不是本包独有；② 删本包时 briefing 按启用检查提示缺依赖，
  产品照常启动。
- **`etfFlowStaleAfterMs` 的读取路径**：包内 `ui/capitalEtfReading.ts` 从本包 `browser` 取阈值；
  渲染层不再读产品 `marketPulsePolicy`（产品只做转出）。任何新 UI 文件请从 `browser` 取，不要再写 96h 或
  反向 import 产品。
- 生成物：`capabilities/generated/capabilityRegistry.ts` 与 `capabilitySettingsLoaders.ts` 由
  `pnpm generate:capabilities` 生成，**不手改**；`capabilityRegistry.ts` 的增长按 file-size 门禁在
  `scripts/file-size-baseline.json` 登记（当前数值以该文件为准，只减不增）。后者的 `funds-ledger/capital`
  条目指向 `@capabilities/funds-ledger/ui` 的 `CapitalSourceSettings`。

维护者：殿开发（共享文件唯一写者）；本包 `capability.manifest.ts`、`index.ts`、`browser.ts`、`agents/`、
`skills/`、`settings/` 由未羊单写。
