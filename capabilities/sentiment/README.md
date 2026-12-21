# sentiment（寅虎 · 情绪交易所）

情绪面能力包：恐惧贪婪与期权偏斜的源项解析、存储、读数、触发规则、作业、设置、界面、文案与寅虎技能。

维护者：殿开发

## 管什么 / 不管什么

- **管**：恐惧贪婪源项解析（`sources/alternativeFearGreedParser.ts`）、期权偏斜取数与 25Δ 计算（`option-skew/`）、
  DVOL/VIX/BTC 窗口收益纯读口（`volatility/`）、偏斜与 DVOL 的 JSON 存储（`store/`）、恐惧贪婪触发规则与
  分析（fear-greed profile/work 与工作记录内容，`analysis/`）、期权偏斜采集 runtime 与装配（`jobs/`）、
  fear-greed 两格设置（`settings/`）、
  看板恐贪合并卡与殿运行详情（`ui/`）、两语码表（`i18n/`）、寅虎技能（`skills/fear-greed/`）。
- **不管**：站点目录、凭据、限额与源健康底座（`capabilities/data-sources`）；产品看板布局、导航与面板顺序
  （产品挂载）；角色运行时名册由能力注册表提供；通用分析运行器/编排（run/orchestrator、work record 汇总；
  本包只提供 fear-greed profile、work 组装、规则与信号）与
  产品聚合壳（`publicQueryService` / `marketAnalysisContextQuery` 等）；options-expiry 标准表与月排期存储归
  `capabilities/event-watch`。

## 公开入口

### 根目录

- **`capability.manifest.ts`（version 4）**：本包唯一声明（纯数据，不 import 实现、不读环境、不做判断）。
  - `dependsOn`：`market-watch`（价格窗口/背离）、`derivatives`（资金费率与持仓）、`funds-ledger`
    （稳定币与 ETF 净流）、`event-watch`（options-expiry 写口直引）；`briefing` 仍按迁移期存量。
  - `agents`：寅虎（lead，`zodiac-tiger`，技能 `fear-greed` + `plain-speech`；显示元数据由本包角色行维护）。
  - `sources`：`alternative-fear-greed`（站点 `alternative-me`，parser 指向 `./sources/alternativeFearGreedParser.ts`）
    与 `deribit-options`（站点 `deribit`）。
  - `settings`：`fear-greed-sources`（恐惧与防跌溢价），绑定上面两条源项，组件
    `./settings/FearGreedSourcesSettings.tsx`。
  - `entrypoints`：`query_sentiment_snapshot`、`query_sentiment_series`（均 `public`，带 `tool`+`handler`，
    由生成物 `capabilityTools` 统一注册）；`queryFearGreedSnapshot`、`querySentimentOptionsCard`（公开读口）；
    `internalTools`：
    `get_fear_greed_snapshot`、`get_sentiment_options_card`（均 `internal`，带 tool/handler 声明；不认领
    产品的 `get_daily_pulse` / `get_latest_conclusion` / `get_evidence_excerpt`）。
  - `ipc`：新形 `{ id, channel }[]`，两条通道 `intelligence.queryFearGreedSnapshot` /
    `intelligence.querySentimentOptionsCard`（channel 值取产品封版路由表里既有值）。
  - `jobs`：`OPTION_SKEW_COLLECT_JOB_ID`（期权偏斜采集作业，平台生成装配注册）。
  - `analysis`：`hooks` 指向 `./analysis/hooks.ts` 的 `sentimentAnalysisHookContributions`（槽位 + base 四方法）。
  - `cards`：`sentiment-options` → `./ui/market-sentiment/SentimentOptionsCard`。
  - `surfaces`：`fear-greed-detail`（`drawer`，`primary`；内容由 `registerFearGreedDetail` 注册到平台殿抽屉）。
  - `texts`：`./i18n/index.ts`。
- **`index.ts`（运行时入口，`@capabilities/sentiment`）**：只导 `.ts`，不含 `.tsx`/CSS。导出解析器、契约、
  option-skew policy、两个 store、取数客户端（Deribit options / DVOL）与计算器、fixture、触发规则与信号、
  fear-greed profile / work / 自审 / base 钩子（`matchTrigger`/`buildPrompt`/`buildSnapshot`/`validateOutput`）、
  工作记录内容、两个查询工具声明（`querySentimentSnapshotTool` / `querySentimentSeriesTool`）与 handler /
  `setSentimentQueryToolPort`、
  `createBtcDayCloseReader`、option-skew 作业、情绪读口与 IPC 响应整形、快照运行时注入
  （`configureSentimentRuntime`/`buildFearGreedSnapshot`）、manifest 与 agent 声明。存储与 jobs 依赖注入，
  包内不写产品 id。
- **`browser.ts`（浏览器安全纯值入口，`@capabilities/sentiment/browser`）**：产品契约/常量只从这里取；导出
  查询与期权/波动率/工作记录形状、`fearGreedBandLabels` 五档词、`fearGreedStaleAfterMs`（36 小时，单一实现）、
  纯读口 `readDvol` / `readVix` / `readBtcWindowReturn`、档位配置 `fearGreedProfile`，以及两语码表
  `sentimentText` / `resolveSentimentText`。
  不拖 `node:*`、React 或本包 `index.ts`（G15）。
- **`ui/index.ts`（渲染层入口，`@capabilities/sentiment/ui`）**：导出 `SentimentOptionsCard`、`SentimentGauge`、
  `FearGreedDial`、图表组件与 option/theme 工具、卡片文案、详情注册 `registerFearGreedDetail`、设置组件
  `FearGreedSourcesSettings` 与设置模型类型、两个读客户端、看板 hook 与看板模型、寅虎头像导出
  `SENTIMENT_AGENT_AVATAR_URL` / `sentimentAgentAvatarUrls`（`ui/agentAvatar.ts`）。跨根只走这个入口（G3）；
  它覆盖 `settings/` 的公开组件（G15′）。
- **`settings/`**：不单独暴露第三个入口。`FearGreedSourcesSettings.tsx` 由 `ui/index.ts` 同名转出；读写经
  `fearGreedSettingsClient.ts`（`invokeRegisteredMethod` 查生成路由表，不写产品 id），排期读平台
  `window.platform.jobs.listSchedules`。旧设置入口本轮不切换，旧屏行为不变。
- **`agents/roles.ts`**：寅虎 agent 声明的唯一真源（manifest 从它取）；技能字段写
  `['fear-greed-skill-v1', 'plain-speech-skill-v1']`。
- **`skills/fear-greed/`**：`SKILL.md` 由 manifest `agents[].skills` 与产品 `contracts/agentSkills.ts` 的模块路径
  指向本包；包根经 `electron-builder.yml` 的 `capabilities/sentiment/skills` 条目进包。技能目录内的
  `fearGreedSkillSections.test.ts` 钉四段输出契约。
- **素材**：三张仪表切图在仓库根 `assets/capabilities/sentiment/fear-greed-arc.png`、`-knob.png`、`-needle.png`，
  由 `ui/market-sentiment/FearGreedDial.tsx` 引用；寅虎头像在包内 `ui/assets/tiger.png`，由
  `ui/agentAvatar.ts` 转出。

## 逐目录与关键文件

### `contracts/`

纯形状、常量与纯函数，不碰存储/网络/React；由 `index.ts` 与 `browser.ts` 转出。

| 文件 | 管什么 |
|---|---|
| `fearGreedQueryContracts.ts` | 恐惧贪婪读数形状、五档边界与档位解析，查询与 UI 共用的口径 |
| `sentimentOptionsContracts.ts` | 恐惧贪婪 + 期权偏斜 + VIX/DVOL/价格叠线的合并卡响应形状（四态与「未接 ≠ 没有」在类型里） |
| `sentimentVolatilityWindow.ts` | VIX 叠线窗口的唯一算法（共同首日、末日、归一化起点） |
| `fearGreedWorkRecord.ts` | 寅虎一次工作的结构化记录形状（只记快照外的东西；记录不许回卡输出） |
| `fearGreedLabels.ts` | 五档档位词唯一实现（分析与工作记录共用） |
| `publicQueryMethods.ts` | 情绪公开查询方法 id（`SENTIMENT_PUBLIC_QUERY_METHODS`） |
| `settingsMethods.ts` | 设置面读写的产品服务方法 id（`SENTIMENT_SETTINGS_METHODS`，包内不写产品 id） |
| `dvolContracts.ts` | DVOL 读数与快照形状（BTC/ETH 分开，不含方向与阈值） |
| `index.ts` | 契约层统一转出 |
| `contracts.test.ts` | 契约形状用例 |

### `sources/`

- `alternativeFearGreedParser.ts`：一条 payload → 每天一条 `MetricIntelligenceEventDraft`（新→旧），支持回补；
  是 `alternative-fear-greed` 的 parser，不再存在于 data-sources。
- `alternativeFearGreedParser.test.ts`：payload 解析与回补用例。

### `option-skew/`

- `optionSkewJobId.ts`：`OPTION_SKEW_COLLECT_JOB_ID`（`jobDefinitionIdOf('market-intelligence', 'collect-option-skew')`；
  §4.1.9 迁移期命名空间豁免，A9/B4 改命名空间后收回）。
- `deribitOptionsClient.ts`：同一次抓取拿 Deribit BTC/ETH 期权链，只走平台 proxy-aware `fetch`，不新开传输。
- `deribitDvolClient.ts`：经同一条 `deribit-options` 通道读 BTC/ETH DVOL；只读当前值与采集时刻。
- `optionSkewCalculator.ts`：从链算 30 天 25Δ 风险反转与失败码；口径读 `optionSkewPolicy`。
- `optionSkewPolicy.ts`：目标期限、25Δ、深虚过滤、保留期、sourceId 等唯一口径基座；不带产品身份/jobId。
- `optionSkewChainFixture.ts`：合成链夹具（明确不是真实读数，只用于测试）。
- 同目录 `.test.ts` 覆盖两个客户端、计算器与夹具。

### `volatility/`

- `dvolReading.ts`：读 DVOL 的只读口（四态、缺与读不到分开、BTC/ETH 各一条，不给方向）。
- `vixReading.ts`：把宏观线采集的 VIX 行读成一条只读读数；不采集、不改 FRED 配置。
- `btcCloseReading.ts`：读窗口首末日 BTC 收盘并算涨跌幅（两态分开）；日期起点取
  `@platform/time/utcDay` 的 `utcDayStartMs`，`readDayClose` 仍由调用方注入。
- 三个 `.test.ts` 覆盖四态、窗口边界与两态区分。

### `store/`

- `optionSkewPointStore.ts`：偏斜点 JSON 存储（一天一行、失败不动历史、损坏留证；读口带
  `lastFetchFailureCode` / `readFetchFailureCode`；`EMPTY_OPTION_SKEW_STORE` 在 policy 基座）。
- `deribitDvolStore.ts`：DVOL JSON 存储（一天一点、同 UTC 日替换、400 天保留期）。
- 两者都**注入 `JsonFileStorage`**，包内不 import `node:fs`；文件名为 `option-skew-points.json` /
  `deribit-dvol-points.json`，由 `jobs/optionSkewWiring.ts` 在 `dataDir` 下创建并传入。
- `.test.ts` 覆盖往返、损坏留证与失败保留。

### `analysis/`

- `fearGreedTriggerPolicy.ts`：恐惧贪婪什么时候触发分析的**唯一口径**（指数与偏斜两条规则、阈值、合并窗、
  每日上限、理由码）；同文件测试钉边界。
- `fearGreedSignal.ts`：从合并卡读数生成 `ModuleSignal<'fear-greed'>`；信号形状、去重键、窗口与时间判据全部从
  `@capabilities/shared-contracts` 引，不走产品 `moduleSignal`。
- `fearGreedBase.ts` + `fearGreedBase.test.ts`：第 3 批 base 钩子的 `matchTrigger`（本模块信号 / 带本模块
  moduleId 的触发）、`buildPrompt`（§4.1.15 收口：导读/档位/题面/切片四段、profile 与版本、
  `outputSchemaVersion`、领域 `systemRules`（4 段逐字照搬切前 golden `messages.json` 的
  `FEAR_GREED_PROMPT_SYSTEM_RULES` 旧领域规则，按原拼接顺序）、`readableNames`，
  `outputContract` 只交领域扩展）
  与 `validateOutput`（平台校验骨架 + 情绪领域规则）。
- `golden.test.ts` + `__fixtures__/golden/`：S2 切前实跑夹具（产品 `marketAnalysisLine` 的
  buildMessages / validate / persist、结论 notifier、`recordDragonHallEntry` 与
  `fearGreedWorkLogContentOfRun`，非手写）；用例钉住 messages 的 user 载荷逐字节与 system
  行级对照表、`validateOutput` 逐项结果、`buildSnapshot` 字段/哈希与落库/推送/work record 基线。
- `fearGreedHooksDriverGolden.test.ts`：S2 切前独立对拍，走平台 `createHooksAnalysisRunDriver`
  与 `goldenConformance` 复用助手，只读上述夹具：messages system+user 逐字节、validateOutput
  各 case 逐项、snapshot 字段/哈希、records 的 committed 与 workRecord.workLogContent 全等；
  push 请求与殿指针（产品 notifier / 宏研究 `recordDragonHallEntry`）保留在 golden.test.ts 基线。
- `fearGreedSnapshot.ts` + `fearGreedSnapshot.test.ts`：§4.1.14 裁定 C 的 `buildFearGreedSnapshot`；经
  `configureSentimentRuntime(ports)` 注入一次运行时读口（本能力指数/偏斜、`market-watch` 跨资产、
  `derivatives` 资金费率、`funds-ledger` 资金面与可选来源健康），未配置抛
  `analysis-read-runtime-unconfigured`；golden 用例对同 run/同读数与产品冻结快照字段对拍，哈希走平台口径。
- `selfReview.ts` + `selfReview.test.ts`：寅虎自审回合的领域提示词与 `fearGreedSelfReview` 槽位实现；调用面读平台
  `AnalysisSelfReviewContext.invokeText`，解析/落正文/调用复用平台 `validation/selfReview`，三种结局都不拦发布。
- `hooks.ts` + `hooks.test.ts`：`sentimentAnalysisHookContributions`（身份 `sentiment / market / fear-greed`）；
  槽位含触发键、可读名、缺口/读数、档位、`dialogue`、`agentRole`、`selfReview`，base 四项即上面三个文件；
  用例覆盖槽位形状与「合并进 `AnalysisHookRegistry` 后身份/认领/snapshot/validate 由能力实现接管」的运行期断言。
- `fearGreedProfile.ts`：寅虎六问的档位配置（每问读数白名单、族名、四段归属、第一问骨架）；问题与 profile 形状
 取 `@capabilities/shared-contracts`，不依赖产品 `analysisSessionProfiles` / `analysisSessionDialoguePrototype`。
- `fearGreedWork.ts`：一次寅虎工作的结构化记录组装（六路 legs、每问结果、重跑关系、四段语义声明、
  `withFearGreedWork`）；只读本次运行的冻结事实，不重算、不卡输出；记录形状取本包
  `contracts/fearGreedWorkRecord.ts`，caveat 码取 `@capabilities/briefing/browser`；同目录 `fearGreedWork.test.ts`。
- `fearGreedWorkLogContent.ts`：工作记录里寅虎那一行的标题/摘要/字段内容（一条记录一个读数，五档词来自包内）。
- `fearGreedWorkLogContentOfRun.ts`：运行级入口（从 `mi_analysis_runs`/摘要读本跑内容；只认
  `module_id = 'fear-greed'`，其它模块返回 `undefined`；依赖 `node:sqlite` 的只读连接）；
  同文件转出平台 `WorkLogRunContentProvider` 规范入参的 `fearGreedWorkLogRunContentProvider`
  与纯投影 `fearGreedWorkLogContentOfSummary`（`base.buildWorkRecord` 共用这一份）。
- `fearGreedWorkRecord.ts` + `fearGreedWorkRecord.test.ts`：W2 的 `base.buildWorkRecord`
  （`buildFearGreedWorkRecord`）：只产 `actorKey`/`workKey`/`titleKey`/`titleParams`/`moduleId`/
  `detailRef`/`payload`，不写库；只认 `moduleId = 'fear-greed'`，与运行级内容读口同源。
- `fearGreedDialogue.test.ts`：经平台 `runSessionDialogueForProfile` 跑寅虎六问（切片隔离、骨架/非骨架失败、
  自审三种结局、触发背景与缺口），词表/自审用本包导出。
- `fearGreedWorkLogContentOfRun.test.ts`：运行级内容与平台 `WorkLogRunContentProvider` 的寅虎断言
  （成功行对象与两行摘要、无摘要返回 undefined、无指数读数只留 completeness 且无占位串）。
- 其余 `.test.ts` 为规则、工作记录内容与上述 base/自审/快照用例。

### `jobs/`

- `optionSkewRuntime.ts`：期权偏斜采集一轮的 runtime（抓链 → 算偏斜 → 写偏斜/DVOL/到期规模端口 → 启动补跑）；
  通过注入的 `JobRuntime`、store、clients 工作。
- `optionSkewWiring.ts`：把 runtime、客户端、两个 JSON store、平台 job runtime 装配起来，并直接调用
  `@capabilities/event-watch` 公开的 options-expiry 写口；`productId`/`jobId` 由调用方注入。
- 同目录测试覆盖 runtime 与装配。

### `tools/`

- `dashboardFactTools.ts`：`get_fear_greed_snapshot`、`get_sentiment_options_card` 的工具声明、输入输出 schema 与 handler；
  reader 端口由产品 `handlerRegistry.ts` 注入。
- `sentimentQueryTools.ts` + `sentimentQuerySchemas.ts`：`query_sentiment_snapshot`、`query_sentiment_series` 的
  `CapabilityToolDeclaration`（`querySentimentSnapshotTool` / `querySentimentSeriesTool`）、schema、handler
  （读口走注入的 `SentimentQueryToolPort`，未配置返回具名 unavailable）；manifest `entrypoints[].tool` 指向它们。
- `sentimentOptionsCardHandler.test.ts`、`sentimentQueryTools.test.ts` 分别覆盖两个读口与查询工具。

### `public-query/`

- `btcDayCloseReader.ts`：把跨资产 `closeAtUtcDay` 的 BTC 日收盘搬给情绪卡（日界与折叠归 `market-watch`，
  读不到返回 `undefined`）。
- `fearGreedDailyPoints.ts`：恐惧贪婪「哪天是哪天、每天值多少」的唯一读口（源日 UTC、同日取最新、最新日严格校验）；
  `FearGreedPipeline` 只是 `listItems/listMetricEvents` 的结构类型，由调用方注入。
- `fearGreedSnapshotQuery.ts`：最新一天快照（复用 `readFearGreedDailyPoints`，不与曲线各算一套）。
- `sentimentOptionsCardPolicy.ts`：情绪期权卡口径（30/90 窗口、一年分位门槛、方向 5 点/停更 2 天/不连续 10 天、
  死区 0.5）；纯函数 `computeOptionSkewDirection` / `computeFearGreedPercentile` / 日期工具。
- `sentimentOptionsCardQuery.ts`：恐惧贪婪 + 期权偏斜 + VIX/DVOL/价格叠线的合并卡复合查询；`pipeline`、期权偏斜
  store 读取、VIX/BTC 收盘/DVOL 读取与源 readiness 全部注入。
- `sentimentFactProjection.ts`：情绪域进分析快照的两条腿（指数水平/档位/变化/连续天数/分位与期权偏斜事实）；
  `SentimentProjectionPorts` 注入 `fact` / `pushDivergenceFacts` / `observation` / caveat 码，包内只用
  `@platform/ai/analysis-run` 的 `AgentFact` 与本包契约。

### `ipc/`

- `sentimentOptionsCardSanitizer.ts`：合并卡 IPC 响应的纯整形（逐字段精确形状、缺键/多键整段回退、四态区分）；
  IPC 注册接线留产品。

### `settings/`

- `FearGreedSourcesSettings.tsx`：fear-greed 两格（恐惧与贪婪、期权偏斜）的格级开关、源未启用跳配置、采集频率档；
  文案取包内 i18n，组件经 `ui/index.ts` 转出。
- `fearGreedSettingsModel.ts`：两格 → 源项绑定（`fear-greed:index` → `alternative-fear-greed`、
  `fear-greed:skew` → `deribit-options`）、设置视图取源事实、频率预设/内置节奏判据、采集作业前缀与 cadence；
  顺序与旧模块表一致，格 id 是读者存储键、不变。
- `fearGreedSettingsClient.ts`：`FearGreedSettingsPort`（读格开关、写格开关/选源、读源列表/设置视图、保存 profile、
  读排期）；经 `invokeRegisteredMethod`，不新增 IPC 通道。
- `FearGreedSourcesSettings.test.tsx`：设置面交互与写 payload 用例。

### `ui/`

- `ui/index.ts`：渲染层唯一跨根入口（见上）。
- `ui/agentAvatar.ts` + `ui/assets/tiger.png`：寅虎头像（`SENTIMENT_AGENT_AVATAR_URL` /
  `sentimentAgentAvatarUrls`，经 `ui/index.ts` 导出；产品 `agentHallAvatars.ts` 从这里取）。
- `ui/read/`：
  - `intelligenceFearGreedClient.ts`：恐惧贪婪快照读口；按固定形状清洗、失败闭合为 unavailable。
  - `intelligenceSentimentOptionsCardClient.ts`：合并卡复合查询读口；两半状态原样带出，失败闭合。
  - `useDashboardSentimentOptionsCard.ts`：看板合并卡唯一读 hook（首帧 loading、后台重读保留旧读数、单飞、
    30 天窗口、查询 deadline）。
  - `dashboardFearGreedModel.ts`：看板读数投影（只带分数/档位/观测时刻）与新鲜度（`fearGreedStaleAfterMs`）；
    含两个 `.test.ts`。
- `ui/market-sentiment/`：
  - `SentimentOptionsCard.tsx`：恐惧与防跌溢价合并卡（左恐惧贪婪/中仪表/右偏斜、三列与状态面、刷新与来源动作、
    cellOff）；文案用 `defensivePremiumCardText` 与包内 i18n。
  - `SentimentGauge.tsx`、`FearGreedDial.tsx`、`fearGreedDialScale.ts`：金属仪表、切图与角度标定。
  - `DefensivePremiumCharts.tsx`、`defensivePremiumChartOptions.ts`、`defensivePremiumChartTheme.ts`、
    `defensivePremiumChartPalette.fixture.ts`、`defensivePremiumVolatility.ts`、`skewAxisFit.ts`：两张曲线/叠线图与
    偏斜轴拟合；ECharts 只在图表栈两文件按需注册。
  - `defensivePremiumCardText.ts`：卡面文案形状（从包 i18n 取值）。
  - `fearGreedIdentity.ts`：寅虎卡头身份数据（身份徽记组件在平台，标签取包内文案）。
  - `optionsExpiryVenueLink.ts`：期权到期详情的外链拼法（基址取 data-sources 站点表）。
  - `sourceCellOff.ts`、`sourceAvailability.css`：格关闭状态与来源不可用样式。
  - `defensivePremiumDvol.css`、`defensivePremiumVolatility.css`、`defensivePremiumChart*.test.ts` 等：样式与
    图/叠线用例。
- `ui/market-sentiment/zodiacDetail/`：
  - `fearGreedDetailModel.ts`：`WorkLogDetail.analysis` → 寅虎详情视图模型（只从冻结快照取）。
  - `FearGreedDetailBody.tsx` + `fearGreedDetail.css`：殿运行详情的业务内容区；壳由平台抽屉画。
  - `registerFearGreedDetail.tsx`：向平台 `registerHallDetailContent('zodiac-tiger', …)` 注册内容；无分析时退回
    平台默认块。
  - 同目录 `.test.tsx` 覆盖模型、注册与详情显示。

### `i18n/`

- `copy.zh.ts` / `copy.en.ts`：从产品 `productText`/`workLog` 逐字迁入的 sentiment 专属文案底稿。
- `zh-CN.ts` / `en-US.ts`：两语成品码表；`tables.ts`：展平、查表、参数替换（缺参保留占位，查不到返回空串）；
  `index.ts`：`useSentimentText()` hook 与转出。
- 包内组件直接读 `i18n`；产品宿主读已删除的产品键时经 `browser.ts` 的 `sentimentText` /
  `resolveSentimentText`，或产品 `resolveProductOrSentimentTextKey` / `useProductOrSentimentTextKey` 回退。
- `i18n.test.ts`：两语键集与占位符一致。

### `agents/`

- `roles.ts`：寅虎唯一 lead 声明（无小弟）、技能清单与显示元数据；`capability.manifest.ts` 直接引用。
  角色行由本包唯一声明，漂移由产品侧 `sentimentPackageManifest.test.ts` 钉住。

### `skills/fear-greed/`

- `SKILL.md`：寅虎技能（读口、触发口径解释、波动率边界、四段输出、读数触发句、芯片只一行）。
- `fearGreedSkillSections.test.ts`：四段顺序/非空/主语点名/动作段禁数字/手动触发不写触发句等静态契约。
- 共享落库现状：`products/market-intelligence/contracts/agentSkills.ts` 的 `'fear-greed-skill-v1'` 模块路径已是
  `@capabilities/sentiment/skills/fear-greed`；`electron-builder.yml` 已有
  `capabilities/sentiment/skills → skills/capabilities/sentiment` 条目。

## 留产品侧及到期条件

| 留产品的东西 | 为什么留 | 到期/收口条件 |
|---|---|---|
| sentiment 专属非测试件（`service/` 与产品根） | 已清 0：旧转发壳、`optionSkewPolicy/optionSkewWiring`、`optionSkewPortBindings`、`btcDayCloseReader` 均已删除或迁入本包；`public-query` 仍需产品共享读模型承载的只剩 `marketAnalysisContext*` / `publicQueryService` 等跨域文件 | 随产品读模型/装配收口由殿开发统一处理 |
| 产品根共享装配：`bootstrap.ts`、`jobs/analysisCapabilityRuntimeWiring.ts`、`jobs/dataChangedJobMap.ts`、`application/sourceJobRegistration.ts`、`application/dataSourcePortBindings.ts`、`agent-capabilities/handlerRegistry.ts`、`agent-hall/registerProductAgentHallPorts.ts` | 跨域运行时注入、源/作业登记与工具读口接线（能力定义与本包导出已齐全，产品侧只保留注入/聚合） | 平台/殿开发统一收口装配入口；本包不 import 产品 |
| 通用分析运行/编排：`analysisSessionProfiles.ts` 聚合器、`analysisOrchestrator*`、run/orchestrator、work record 汇总、`workLogRunContent.ts` 对包内 `fearGreedWorkLogContentOfRun` 的调用（W2 起可直用 `fearGreedWorkLogRunContentProvider`，切换归殿开发） | 2026-12-20 §4.1 新口径：通用运行机制下沉平台 `platform/ai/analysis-run`，产品只留展示/挂载；本包已提供 fear-greed profile、work、规则与信号 | 平台通用运行器 A0/A9 收口后产品编排删净；本包不再搬 |
| `products/market-intelligence/desktop/shared/i18n/productText.ts` 的 `analysisWorkspace.triggerOrigin.zodiac.fear-greed`、产品 `analysisConclusionPushBadges` 对应词 | 产品结论详情的触发来源行与十二徽记表读**整张**干支名表，分析推送测试逐项对它；其余 sentiment 专属键已删 | C3/结论详情收口时改读包内码表或统一到名册 |
| `products/market-intelligence/desktop/settings/intelligence-sources/dashboardSourceModules.ts` 的 `fear-greed` 模块行 | 旧业务设置/源详情按模块排顺序仍由产品持有；格→源绑定与设置模型已在包内 | S10 设置抽屉收口后按能力 `settings` 声明取用 |
| `products/market-intelligence/desktop/shared/i18n/useProductOrSentimentTextKey.ts`、`productTextTable.ts` 的 `resolveProductOrSentimentTextKey`、设置页 `useSourcesUiRuntime` 的包回退 | 产品宿主在旧键删除后仍要解析包内句子（含 workLog tiger 行、设置模块名） | C3/C8 产品文案收口后随宿主的包入口直读一起删 |
| 产品侧共享运行时/集成测试（如 `analysis-runtime/analysisSessionProfiles.test.ts`、`analysisSessionDialogueSlices.test.ts`、`analysisSessionProfilesManualAttribution.test.ts` 及桌面挂载/产品文案测试） | 多档共享运行时或产品展示/文案组合，不能搬进本包；寅虎专属的 `fearGreedDialogue.test.ts`、`fearGreedWorkLogContentOfRun.test.ts`、`optionSkewExpiryHealth.test.ts`、`fearGreedWorkLog*` 等已全部迁入本包 | 随共享运行时与产品挂载收口；本包测试清单见各目录 |
| `desktop/pages/intelligence/{CryptoIntelligenceDashboard,index}.tsx`、`zodiacHall/zodiacHallDetailModules.ts`、`desktop/settings/intelligence-sources/dashboardSourceModules.ts` 及头像/徽记/文案/白名单等展示辅助 | 只是看板布局、挂载位、页面级数据流、角色资源与产品文案；恐贪卡/看板 hook/读客户端/详情内容都从 `@capabilities/sentiment/ui` 取，产品侧核对无 sentiment 真实 UI/组件/hook | 产品壳收口时仅留挂载与布局（S10/A9 口径） |

产品侧的 `productText.ts` / `text/pages/workLog.ts` 里 sentiment 专属键（`dashboard.fearGreed`、`dashboard.defensivePremium`、
`dashboard.sentiment`、`workLog.detail/title/field.tiger`）已经删除；两条通用键 `data.sourcesNotEnabledWithSource` /
`data.temporarilyUnavailable` 仍留产品给其它卡使用。

## 依赖与边界

- **平台**：`@platform/jobs`（作业 runtime/排期）、`@platform/storage/jsonFileStorage`（store 注入）、
  `@platform/time/utcDay`（`utcDayStartMs`）、`@platform/desktop/ipc/invokeRegisteredMethod`（读口与设置写口）、
  `@platform/agent-hall/desktop/detailRegistry`（殿详情注册）、`@platform/ui/*`（组件/壳语言/时区/格式化/仪表几何）。
- **能力包**：`@capabilities/shared-contracts`（信号形状、去重键、窗口、事实构造）、`@capabilities/data-sources` 与
  `/browser`（源项视图、站点链接、parser 类型）、`@capabilities/event-watch/browser`（options-expiry 形状/策略）、
  `@capabilities/market-watch`（跨资产/背离）、`@capabilities/derivatives`（资金费率与持仓投影）、
  `@capabilities/funds-ledger`（稳定币/ETF 与累计窗口）；`briefing` 仍按迁移期存量引用。
- **硬边界**：包内不 import 产品代码、不写产品 id；`browser.ts` 与 `ui/index.ts` 闭包不拖 `node:*`；`settings/**`
  不拖 `node:*`、不 import 本包 `index.ts`（G2/G3/G15′/G15″）；可见文案零字面量，时刻走统一格式化，存库时间用 UTC。
