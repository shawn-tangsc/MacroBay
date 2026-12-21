# intelligence（申猴 · 情报黑市）

情报这条线的能力包：新闻舆情的准入、判读、存储、自动分析与升级触发，广场热点（Binance Square）的
抓取、巡榜、分类与解读，以及申猴（`zodiac-monkey`）与青尾 / 墨尾两只小弟的声明和
`news-sentiment-analysis` 技能。本包不 import 产品代码、不出现产品 id（G2/G5），不依赖别的能力包
（`dependsOn: []`）。设计口径见 `capabilities/README.md` 与
`docs-private/02-architecture/capability-layer-design-2026-12-17.md`。

## 管什么 / 不管什么

- **管**：判读层（`judgement/` 的评分、聚类、标的关联、影响规则、源分类器与条目标签）、判读产物形状
  （`schema/`）、新闻情绪域本体（`news-sentiment/`）、广场热点域（`square-hot-topics/`）、
  新闻/热点的共享契约、端口与界面视图形状（`contracts/`）、判读流水线快照与新闻素材存储（`store/`）、
  本包全部设置界面（`settings/`）、渲染卡片/抽屉/组件（`ui/`）、agent 声明（`agents/`）与
  `skills/news-sentiment-analysis`。
- **不管**：站点级源目录、凭据、限额、源健康（`capabilities/data-sources`，且底座不许反向 import
  本包，G11）；其它能力包的域（日历、宏观、行情、情绪、资金、合约、日报等）；产品页面挂载、
  看板布局、产品文案表、IPC 注册与引导装配、通知事件键；角色名册由能力注册表提供；
  平台 AI 运行时、调度与通知基础设施。
- **留底座的过渡转发**：`intelligenceLayer` / `intelligenceRelevanceScope` 两组 schema 的 canonical
  在 `@capabilities/data-sources`（采集底座内部仍在用，搬入会触发 G11 反向依赖）；`index.ts` 末尾
  只保留 **13 个**过渡转发（7 个类型 + 6 个值/类型），只转发、不在这里定义第二份形状，G11 收口时收回。

## 公开入口与边界

| 入口 | 状态 / 给谁 | 说明 |
|---|---|---|
| `index.ts`（`@capabilities/intelligence`） | 运行时入口（主进程 / 服务 / 能力） | 以本包直出符号为主（声明与 agent、判读层、schema、store、新闻情绪域、契约与端口、UI 契约类型、广场热点），末尾是上述 13 个留底座过渡转发。**不**转出 `.tsx` / CSS / react / antd，也**不**转出 `ui/` 或 `settings/`。 |
| `browser.ts` | 本包唯一渲染层纯值入口（`@capabilities/intelligence/browser`） | 只转出无 node/react 的纯值：`newsInterpretationTemplateText`、`analysisVocabulary`、`newsInterpretationRequestContracts`（解读写端点的码表与结果类型）。渲染层与产品契约只能从这里取本包纯值，不能 value-import 根 `index.ts`（会带 `node:sqlite` 等）；守卫见 `dataLayerBoundary` G3 / G15 / G17。 |
| `ui/index.ts`（`@capabilities/intelligence/ui`） | 渲染层入口（仅渲染层） | 从无 node 的叶子模块转出：schema 常量/类型（`NEWS_SENTIMENT_WINDOWS/WINDOW_MS`、`NewsSentimentQuery/Settings/SettingsView/Window`）、`usableTranslatedTitle`、`newsArrivalTemplates`、存储原因码、广场热点摘要槽位、`NewsSentimentFilters`；新闻情绪组件与 hook（`NewsSentimentCard/Drawer/Feature`、`NewsSentimentUiProvider`、`useNewsSentiment`、`useNewsSentimentUi`、`createIconTextResolver`、`hasIconText`、`newsSentimentAutoAnalysisSentence`、解释轮询常量、`NEWS_SENTIMENT_VISIBLE_STEP`、`NEWS_SENTIMENT_BACKOFF_REASON_CODE`）；UI 契约类型；设置组件（`NewsSourcesSettings`、`ProcessingEntryRow`、`ProcessingSettingsPanel`、`ProcessingSection`）与设置文案表/解析器。不经过 `index.ts` 的 node 存储图。 |
| `settings/` | 本包**全部设置界面**（渲染层） | 舆情源项配置 + 内容处理屏 + 入口行 + 两语文案 + 客户端；不 import 产品、不写产品 id、不碰 `node:*`、不引包根 `index.ts`。公开组件经 `ui/index.ts` 转出，settings-hub 经生成表懒加载（见下）。 |
| `analysis/` | 本包新闻解读/触发分析（A8，36/36） | 41 个生产文件：§4.1.1 清单 36 个全部迁入 + §4.1.11/辅助件 `analysisEventEvidence`、`newsReadingValueText`、`newsRoundDetachedNote`、`analysisVocabulary`、`analysisAllowedTools`。生产符号经 `analysis/index.ts` 由根 `index.ts` 转出；产品旧路径保留转发壳或薄适配器（C8 删壳）。`analysisModelVocabulary` / `analysisConstants` 已按架构师裁定落 `capabilities/shared-contracts`，不在本目录。 |
| `tools/` | 本包可重跑运维脚本（不进产品运行时） | 现有一支 `export-news-story-fixture.mts`（见下）。 |
| `agents/roles.ts`、`skills/` | 包声明用纯数据 + 技能正文 | 角色表由 `capability.manifest.ts` 引用；skill 以目录随包打包。 |
| `capability.manifest.ts` | 能力声明（纯数据） | 见「根目录」。 |

**跨根规矩**：产品/其它根引用本包只能走 `@capabilities/intelligence`（运行时）、
`@capabilities/intelligence/browser`（纯值/契约，渲染层安全）或 `@capabilities/intelligence/ui`（渲染层）；
直接引 `settings/...` 或包内其它文件即深引（G3）。渲染层不得 value-import 根 `index.ts`
（会带 `node:sqlite` 等存储依赖）。

## 根目录

- `capability.manifest.ts`：纯数据声明，现为 **version 4**。
  - `id: 'intelligence'`、`name: 情报黑市 / Intelligence`、`dependsOn: []`；
  - `sources` 四条：`sec-rss`（`sec`）、`coindesk-rss`（`coindesk`）、`binance-announcements`（`binance`）、
    `okx-latest-announcements`（`okx`），各带 endpoint；站点级凭据/限额仍归 `data-sources`；
  - `settings` 两条：`news-sources`（`./settings/NewsSourcesSettings`，`sources` 引上述四个源项）、
    `content-processing`（`./settings/ProcessingSettingsPanel`，非源项类不写 `sources`）；
  - `agents` 取 `agents/roles.ts`；`entrypoints` 一条：`get_square_hot_topics`（`access: 'public'`）；
  - `cards` 一条：`{ id: 'news-sentiment', component: './ui/news-sentiment/NewsSentimentCard' }`；
  - `surfaces` 暂不写（抽屉 `NewsSentimentDrawer` 只在包内 `NewsSentimentFeature` 里开，没有独立挂载
    点；写它还得在 manifest 里再声明一份可见标题，需界面设计重签）。将来有独立挂载点时按注释补
    `{ id: 'news-sentiment-drawer', kind: 'drawer', component: './ui/news-sentiment/NewsSentimentDrawer', primary: true }`；
  - `texts` 不写：可见文案仍留产品 `productText`，经注入的 `runtime.text` 给组件；
    `jobs` 不是 manifest 字段：调度 id 只存后缀，注册方拼前缀（`square-hot-topics/squareHotTopicsJob.ts`）。
- `index.ts`：运行时唯一公开入口。导出面按族：manifest 与 agent 声明；`judgement/`（评分、聚类、标的
  关联、影响规则、源分类器、条目标签）；`schema/`（判读形状与新闻情绪常量/类型）；`store/`（流水线
  快照、素材存储/只读访问）；`news-sentiment/`（正文抽取/富化、评分与字段判读、幅度、触发/升级、信号、
  自动分析、到达提醒、存储与设置、工作记录注入等）；`contracts/`（到达提醒句式、素材字段、质量口径、
  预算限制、存储原因、工作记录内容、端口类型、UI 契约类型）；`square-hot-topics/`（采集器、作业、
  巡榜/日摘要、批量处理、存储、只读工具）；末尾 13 个过渡转发。具体符号以文件为准，不在此复制清单。
- `ui/index.ts`：渲染层入口（见上表）。

## `contracts/` —— 跨域契约、端口与 UI 视图形状（17 个生产文件 + 3 个用例）

| 文件 | 管什么 / 主要导出 |
|---|---|
| `newsArrivalSentences.ts` | 舆情到达桌面通知的成品句式：两语模板 `newsArrivalTemplates`（标题 `{来源名} · {条目标题}`、正文只写发布时间、方向不外显）、`renderNewsArrival`、`readerTimeLabel`、`NEWS_ARRIVAL_HEADLINE_LIMIT`（60）。产品 `notifications.ts` 从包根取模板（Node 侧，不碰 CSS）。 |
| `newsBudgetLimits.ts`（+ `.test.ts`） | 新闻批量（扫描/一批信号成员数）的唯一样本上限 `newsBudgetLimits()`；按轮次挡的评分/富化额度已退役，这里不留配额。 |
| `newsMaterialFields.ts` | 「一条新闻拆出来的素材」字段闭集 `newsMaterialFields` / `newsMaterialFieldOf` / `NewsMaterialRow` / `NewsMaterialSource`（`scoring` / `interpretation`）：一行一个字段，多值一行一个值。 |
| `newsLanguage.ts` | 本能力支持的解读/评分语言联合 `NewsLanguage` 与 `NEWS_LANGUAGES`（`zh-CN` / `en-US`，架构师 2026-12-20 裁定统一为一个概念一个名字）；与平台 `supportedLanguages` 由产品装配处 `toNewsLanguage` 穷尽映射反漂移，能力包不 import `@platform/settings`（G14）。 |
| `newsQualityCriteria.ts` | 一条解读算不算合格的判据 `newsQualityCriteria(language)`（新闻线/热点线共用，只给模型的要求，不含可在代码里拦的句式）；`NewsQualityLanguage` 为 `NewsLanguage` 的兼容别名。 |
| `newsScoringLanguage.ts` | `NewsScoringLanguage` / `NEWS_SCORING_LANGUAGES` 兼容别名，真值定义在 `newsLanguage.ts`。 |
| `newsSentimentPorts.ts` | 能力注入端口形状：`SourceInjectionPort`、`SourceCoveragePort`、`PipelineReadPort`、`SignalLedgerPort`、`AnalysisRunPort`、`SignalRequestPort`、`NewsSentimentIdentity`、`NotificationEventPort`；缺失一律 fail-closed。 |
| `newsSentimentStorage.ts` | 舆情库打不开的三种原因 `NEWS_SENTIMENT_STORAGE_REASONS`（`version-newer` / `corrupt-quarantined` / `unavailable`）与消息分类 `newsSentimentStorageReasonOfMessage`；服务层与渲染层共用。 |
| `newsSentimentUiContracts.ts` | 舆情可见面随包形状与客户端读口：8 个视图形状（`NewsSentimentItemView`、`NewsSentimentView`、`NewsSentimentItemDetail`、`NewsSentimentUnavailableView`、`NewsInterpretationReadResult`、`NewsInterpretationLastRun`、`NewsInterpretationEvidenceScope`、`NewsInterpretationReadView`）、`NewsSentimentClientPort`（7 方法）、`NewsInterpretationPort`（`read`/`request`/`readSummary`）、能力自持的 `NewsInterpretationRequestView`（9 个状态，码字段为 `string`）、`NewsInterpretationCopy` 与 `NewsInterpretationSectionProps`。 |
| `newsInterpretationRequestContracts.ts` | 按条 AI 解读写端点的闭集契约：`NEWS_INTERPRETATION_FAILURE_CODES`、`NEWS_INTERPRETATION_INSUFFICIENT_REASONS`、`NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS`、`NewsInterpretationFailureCode`、`NewsInterpretationNotReadyCode`、`NewsInterpretationFailedCode`、`NewsInterpretationRequestResult`；经 `browser.ts` 转出，产品 `marketAnalysisIpcContracts` 再导出（入参校验 `isNewsInterpretationRequestInput/ReadInput` 仍留产品）。 |
| `newsInterpretationTemplateText.ts` | 新闻解读五段模板的纯文本唯一份 `newsInterpretationTemplateText`；经 `browser.ts` 转出给渲染层，产品旧路径只是转发壳；文案改动需产品经理+界面设计签字，纯搬运不改字。 |
| `newsWorkLogContent.ts` | 一次新闻运行给殿汇报的对象/摘要拼法 `newsWorkLogContentOf` / `newsWorkLogSummaryOf` / `newsWorkLogTextOf`、`NEWS_DIRECTION_WORDS`；量级不进摘要。 |
| `squareHotTopics.ts` | 广场热门话题契约：五种失败原因 `SQUARE_HOT_TOPICS_FAILURE_REASONS`（含 `proxy-not-configured` 与其它失败分开）、`SquareHotTopicRow` / `SquareHotTopicsCapture`、`squareHotTopicsPolicy`（30 分钟节流、旧数据容忍等）。 |
| `squareHotTopicsPatrol.ts` | 「值得发帖」的唯一判据 `deservesPosting` 与重要性底线 `SQUARE_HOT_TOPICS_POSTING_IMPORTANCE_FLOOR`（3）；热点库与发帖线共用，不许各写一份。 |

## `schema/` —— 判读产物与舆情记录形状（6 个文件）

| 文件 | 管什么 |
|---|---|
| `intelligenceAssessment.ts` | 判读评估 `IntelligenceAssessment` / `IntelligenceAssessmentType`（`rule` / `ai`）。 |
| `intelligenceImpact.ts` | 单条影响的形状 `IntelligenceImpact` / `IntelligenceImpactDraft` / `IntelligenceImpactEvidence` 与证据解析 `parseImpactEvidence`。 |
| `intelligenceItem.ts` | 判读侧事件簇与条目 `IntelligenceItem` / `IntelligenceEventCluster`（`IntelligenceEventClusterStatus` / `Type`）；G11-5 按符号从 `data-sources` 切出，采集层的原始记录/修订仍留底座。 |
| `intelligenceMetricEvent.ts` | 落库后的完整指标事件 `MetricIntelligenceEvent`（采集草稿 `MetricIntelligenceEventDraft` 在 `data-sources`）。 |
| `intelligenceSentiment.ts` | 情绪聚合形状（`IntelligenceSentimentSignal/Aggregate/Label/Scope/Horizon`）与权重/时限常量（`HORIZON_MS`、`LABEL_BASE_SCORE`、`LAYER_WEIGHTS`、`SCOPE_WEIGHTS`、`TRUST_WEIGHTS`）。 |
| `newsSentiment.ts` | 舆情稳定契约（471 行）：方向 `NewsPolarity`、引擎、符号（只 BTC/ETH）、实体类别与事件类闭集 `NEWS_SENTIMENT_EVENT_KINDS`、来源闭集/窗口、重要性与市场影响定义、模型失败码、`NewsDocumentRecord` / `NewsSentimentJudgment` / `NewsSentimentRecord` / `NewsSentimentQuery` / `NewsSentimentSettings(View)` / `NewsSentimentSourceReadiness` 等；渲染层需要的常量也从这里取（巡榜视图类型在 `news-sentiment/newsSentimentPatrolView.ts`）。 |

## `judgement/` —— 判读层（25 个生产文件 + 9 个用例）

- 根下：`sentimentScoring.ts`（= 情绪信号评分、聚合与衰减）、`buildSentimentSignals.ts`（impact → 情绪信号、时间窗映射）、
  `buildAssessmentFromImpacts.ts`（多条影响 → 判读评估，含中性评估）、`clusterResolver.ts`（按标题/实体/
  事件类归并事件簇）、`symbolExposureMatcher.ts`（事件 → 关注标的/市场事件匹配；事件形状暂为本地镜像，
  避免反向 import event-watch，G11 收口时改回引用）、`intelligenceItemLabels.ts`（处理标签序列化/解析、时间与
  回填判定、文本清洗、评估状态类型）。
- `impactRules/`：`impactRuleEngine.ts`（`evaluateImpact` 汇总入口）、`impactRuleTypes.ts`、
  `impactRuleHelpers.ts`（证据构造与通胀类共用规则）、`impactClassifierHint.ts`（分类器提示的
  方向/情绪/动作读取），以及七组规则：`centralBankImpactRules`、`exchangeAnnouncementImpactRules`、
  `industryImpactRules`（现为空实现）、`macroImpactRules`（CPI/PCE/就业/收益率等）、
  `marketStructureImpactRules`、`microImpactRules`、`regulatorImpactRules`、`statusIncidentImpactRules`。
- `sourceClassifiers/`：`classifyParsedIntelligence.ts`（分发并富化分类结果，`SOURCE_CLASSIFIER_VERSION`）、
  `sourceClassifierTypes.ts`（输入/结果/忽略原因码/caveat 形状），以及
  `exchangeAnnouncementClassifier`、`fedTextClassifier`、`marketStructureMetricClassifier`、
  `regulatorRelevanceClassifier`、`statusIncidentClassifier` 五个分类器。

## `store/` —— 判定流水线快照、新闻素材、详情投影与深评存储（14 个生产文件 + 13 个用例）

- `intelligencePipelineStateStorage.ts`：判读流水线快照形状 `IntelligencePipelineSnapshot` 与 JSON/内存
  两种存储、同步读取与归一化。
- `newsMaterialStore.ts`：新闻素材 SQLite 表（按字段一行一值，不存整段题面/答复），`createNewsMaterialStore`、
  `createNewsMaterialStoreOrUndefined`、`readNewsMaterialsOf` 等。
- `newsMaterialReadAccess.ts`：素材只读访问器（延迟开库、复用实例），三态结果 `materials` / `empty` /
  `unreadable` 分开，不把「读不到」写成「没有」。
- 详情投影：`newsAnalysisDetail.ts`（殿抽屉新闻分析投影，`catalog`/`vocabulary` 由装配注入）、
  `newsAnalysisDetailExtras.ts`（拆解块与账本触发依据，共享 `parseSignalEvidence` + 本包模块闭集）、
  `newsAnalysisIoReader.ts`（六问原文读口）、`newsScoringComposition.ts`（评分组成与三档闸门）。
- 深评与条目读口：`newsDeepReviewStore.ts` / `newsDeepReviewTransfer.ts` / `newsDeepReviewRecorder.ts`
  （深评选题包库、构建/转出、落库后回调）、`persistedNewsItemReader.ts` /
  `pipelineSnapshotNewsItemReader.ts`（持久化条目读口与快照/冷启动装配）、`newsMarketLineSource.ts`、`workLogNewsContent.ts`。
  对应产品旧路径均为薄转发壳。

## `jobs/` —— 新闻解读作业装配

- `newsInterpretationGroupEnsurer.ts`：按条解读建组（已有组复用；新建按 `news` 意图解析后落库；不落库不建组）。
- `newsInterpretationPreparationPorts.ts`：能力侧端口装配（`prepareSnapshot`、`catalog` 等由产品薄适配注入）。

## `news-sentiment/` —— 新闻情绪域本体（57 个生产文件 + 36 个用例）

- **存储、迁移与设置**：`newsSentimentStore.ts`（SQLite 主存储、`newsSentimentStoragePolicy`、打开/读/写/聚合）、
  `newsSentimentSchemaSql.ts`（建表/索引 SQL）、`newsSentimentRowMapping.ts`（行 ↔ 记录）、
  `newsSentimentRecordValidation.ts`（记录/文档形状断言）、`newsSentimentStoreRecovery.ts`（隔离损坏库与重建）、
  `newsSentimentV17Migration.ts`（v17 迁移：去掉 strength 的 NOT NULL）、`newsSentimentAuxStores.ts`
  （升级表 + 模型健康表合建）、`newsSentimentDocumentStore.ts`、`newsSentimentEscalationStore.ts`、
  `newsSentimentSettings.ts` / `newsSentimentSettingsStore.ts`（设置默认值、归一、补丁、模型解析与 JSON 存储）、
  `newsSentimentModelHealth.ts` / `newsSentimentModelHealthStore.ts`（模型不可用暂停与持久健康状态）、
  `newsAnalysisBaselineStore.ts`（自动分析冷启动基线）、`newsBodyUrlFailuresStore.ts`（正文 URL 连续失败
  退避）、`newsSentimentRetention.ts`（保留期切点与清理目标）、`newsSentimentRecordBuilder.ts`
  / `newsSentimentRules.ts`（记录构造与例行通知判据）。
- **抓取、正文、翻译与素材**：`newsDocumentExtractor.ts`（HTML 正文抽取与可用性下限）、
  `newsSentimentBodyGate.ts`（评分前正文闸：正文缺失升级给申猴，不拿标题硬猜）、
  `binanceAnnouncementBody.ts`（币安公告 URL/正文提取）、`newsBodySuccessReport.ts`（正文成功率日报）、
  `newsSentimentEnrichmentService.ts`（补正文服务）、`newsSentimentTranslationAdmission.ts`（翻译准入）、
  `newsTitleLanguage.ts`（中文标题可用性）、`newsSentimentProperNames.ts`（专名纠错）、
  `newsSentimentMaterialRows.ts`（评分素材行落库）、`newsSentimentFactsExtraction.ts`（事实抽取与未核验
  事实名检查）、`newsSentimentEntities.ts`（实体解析/归一化）。
- **判读、评分、模型与幅度**：`newsSentimentItemJudge.ts`（条目判读编排，字段提示词版本）、
  `newsSentimentFieldQuestions.ts`（字段题面：事实/方向/主流/理由/标题/受众与 token 预算）、`newsSentimentFieldScoring.ts`（字段评分与失败码）、
  `newsSentimentDirectionPrompt.ts` / `newsSentimentDirectionParsers.ts`（方向题面、事件类边界/反例、方向与
  结论解析）、`newsSentimentImpactGradeQuestion.ts`（影响量级答案解析）、`newsSentimentModel.ts`（旧整块
  模型消息与极性解析）、`newsSentimentLocalAsk.ts`（本地文本调用口）、`newsSentimentScoringLog.ts`
  （评分日志与 sink）、`newsSentimentMagnitude.ts` / `newsSentimentMagnitudePrompt.ts` /
  `newsSentimentMagnitudeReader.ts`（影响量级清单、权重、档位、闸门阈值与读口）、
  `newsSentimentJudgementReader.ts`（按条读判读结果）、`newsSentimentReadiness.ts`（源/覆盖就绪度汇总）、
  `newsSentimentAdmission.ts`（进不进评分/空态共用的唯一准入判据；OKX 只判三类公告）、
  `newsSentimentQueryDiagnostics.ts`（查询失败日志）。
- **身份、归并与查重**：`newsSentimentStoryKey.ts`（`storyKeyOf` / `itemIdOfStoryKey`、故事合并策略）、
  `newsSentimentTitleLookup.ts`（按标题+时间回查 itemId）、`newsStoryPeerReader.ts`（同故事其他条目读口）。
- **触发、升级、信号与自动分析**：`newsSentimentTriggerPolicy.ts`（触发/升级策略、键与防重键、可触发判据）、
  `newsSentimentEventTriggers.ts`（事件触发判定）、`newsSentimentSignals.ts`（最近舆情读口与
  `newsSentimentSignalOf` / 窗口/升级信号构造）、`newsSentimentAutoAnalysis.ts`（自动分析视图解析）、
  `newsSentimentAutoAnalysisReader.ts`（端口注册与触发入口、待分析计数）、
  `newsSentimentEscalationHandoff.ts`（入队后按条目把待升级行标为已处理，失败/关闭不标）、
  `newsSentimentSignalReaders.ts`（判定行与待升级行两个读口；库打不开就抛）。产品旧路径
  `signals/newsSentimentEscalationHandoff.ts`、`signals/newsSentimentSignalReaders.ts` 为薄转发壳。
- **到达提醒与产品衔接件**：`newsArrivalNotice.ts`（到达通知判据、请求构造、提交）、
  `newsSentimentNotificationPort.ts`（通知端口形状）、`newsSentimentPatrolView.ts`（巡榜视图类型）、
  `workLogNewsJudgementInjection.ts`（工作记录注入申猴的记录库口径）。

## `square-hot-topics/` —— 广场热点域（13 个生产文件 + 14 个用例）

- 采集与解析：`binanceSquareNews.ts`（`binanceSquareNewsAdapter`：Square 新闻源适配器）、
  `binanceSquareNewsParser.ts`（列表/响应解析与 raw 记录构造）、`squareTrendsPayload.ts`（趋势页 → 榜单行，
  纯函数，失败方向可单测）、`squareHotTopicsCollector.ts`（真浏览器页面读取 → 一次抓取的分类与节流）。
- 状态与作业：`squareHotTopicsLifecycle.ts`（热点状态机：新进/更新/重判）、
  `squareHotTopicsJob.ts`（30 分钟一次的 `@platform/jobs` 作业定义与调度后缀 `collectSquareHotTopics`）、
  `squareHotTopicsStore.ts`（SQLite 主存储与展示判定）、`squareHotTopicsPatrolStore.ts`（巡榜/日摘要存储）。
- 巡榜、处理与读口：`squareHotTopicsPatrol.ts`（榜单变化、值得深读、值得发帖、每日综述时段）、
  `squareHotTopicsPatrolRun.ts`（巡榜与每日综述运行）、`squareHotTopicsProcessing.ts`（批量分类/解读处理，
  `SquareHotTopicsAskPort`）、`squareHotTopicsPrompts.ts`（分类 6 问 + 解读 3 问提示词与阈值）、
  `squareHotTopicsTool.ts`（只读工具读口 `handleGetSquareHotTopics` / `setSquareHotTopicsReader`；
  不触发抓取，交 `capturedAt` / `stale`）。

## `settings/` —— 本包全部设置界面（11 个文件）

- `NewsSourcesSettings.tsx`：舆情源项配置面——四个新闻源（SEC / CoinDesk / 币安公告 / OKX 公告）的行、
  开关与采集频率档；复用 `@capabilities/data-sources/ui` 的 `BusinessSettingsContent` / `SourcesUiProvider`，
  读写走能力自有客户端与运行时。
- `newsSourcesModel.ts`：四个新闻源数据（`newsSentimentSourceModule`，模块 id `news`、四格 `cellKey` 显式等于
  sourceId、`cellId` 形如 `news:<sourceId>`、`sourceRows` 模板 `setting:sources.enabled@<sourceId>` /
  `setting:sources.collection-preset@<sourceId>`）与 `readNewsSourceCadence`（按作业 id 的 `:<sourceId>` 后缀
  匹配节奏读数）。
- `newsSourcesRuntime.ts`：`data-sources` 的 `SourcesUiRuntime` 在舆情这一面的最小实现（只写方法 id，
  不写产品 id）；`newsSourcesClient.ts`：源项设置客户端（`intelligenceSources.getSettingsView` /
  `listProfiles` / `saveProfile`、`intelligence.readCellEnabled` / `setCellEnabled`，经
  `invokeRegisteredMethod` 查生成路由表）。
- `useNewsSourceCadence.ts`：`window.platform.jobs.listSchedules()` 的节奏读数 hook（读不到按整批
  「读不到」）。
- `ProcessingSettingsPanel.tsx`：配置抽屉「内容处理」屏——翻译偏好 + 情绪评分（模型开关与模型下拉），
  读写 `intelligence.getNewsSentimentSettings` / `saveNewsSentimentSettings`，打开模型设置走平台
  `navigateTo({ page: 'settings', panel: 'models' })`。
- `ProcessingEntryRow.tsx`：舆情源项卡里的「内容处理」入口行（整行可点，`onOpen` 由宿主给）。
- `newsSentimentSettingsClient.ts`：内容处理设置客户端（两个方法 id）。
- `newsSentimentSettingsText.ts`：设置面自持文案表（54 个键 × 两语，键路径与产品旧表一致；另 4 个源名
  `newsSentimentSourceNames`）与 `resolveNewsSentimentSettingsText`。
- `ProcessingSettingsPanel.css`、`processingEntryRow.css`：设置面样式。

**加载路径**：生成表 `capabilities/generated/capabilitySettingsLoaders.ts` 有
`intelligence/news-sources` 与 `intelligence/content-processing` 两条，均懒加载
`@capabilities/intelligence/ui` 上的同名导出；`capabilities/generated/capabilityRegistry.ts` 的
`intelligence` 条目携带 manifest v4（含两条 `settings`）。生成物归注册表线，本线改 manifest 后只在
工作区跑 `pnpm generate:capabilities` 核对 diff，不手改、不夹带别线。

## `ui/` —— 渲染层（`ui/index.ts` + `ui/news-sentiment/` + `ui/zodiacHall/`，33 个生产/资源文件 + 9 个用例）

- 入口：`ui/index.ts` 是唯一跨根渲染入口；`ui/news-sentiment/index.ts` 是包内小桶（被 `ui/index.ts` 转出）。
- 新闻域 IPC 客户端（§4.1.10）：`ui/read/newsInterpretationClient.ts`、`ui/read/newsSentimentClient.ts`（经平台 `invokeRegisteredMethod` 查生成路由表，方法 id 契约在 `contracts/newsIpcMethods.ts`；不写产品 id），经 `ui/index.ts` 转出；产品旧路径 `desktop/shared/ipc/news*Client.ts` 为薄转发壳。
- 殿详情域（桌面残留搬迁）：`ui/zodiacHall/newsAnalysisDetail/NewsAnalysisDetailContent.tsx`（申猴 · 新闻分析详情九块，纯吃 `data`/`text`，样式同目录 `newsAnalysisDetail.css`）、`NewsAnalysisDetailSlot.tsx`（只吃窄结构 `NewsAnalysisDetailSlotDetail`，投影→界面数据与折叠本地态；不 import 产品）、`NewsAnalysisScoringBlock.tsx`（评分组成折叠）、`ui/zodiacHall/tokenCount.ts`（用量 token 计数读法）。经 `ui/index.ts` 转出，产品旧路径为薄转发壳（CSS `@import`），页面装配暂留产品。
- 组件：`NewsSentimentFeature.tsx`（卡片 + 抽屉 + 模型设置的主组件，读取只经 `useNewsSentiment`）、
  `NewsSentimentCard.tsx`（看板卡，首屏与「加载更多」步长 30）、`NewsSentimentDrawer.tsx`（全量抽屉，
  含右键菜单与解释/巡榜入口）、`NewsSentimentDrawerFilters.tsx` / `NewsSentimentDrawerList.tsx` /
  `NewsSentimentDrawerToolbar.tsx`、`NewsSentimentAvailability.tsx`（缺失/停用/读不到三态）、
  `NewsSentimentInterpretation.tsx`、`HotTopicsPatrolPanel.tsx`（巡榜/日摘要面板，在抽屉内用）。
- 运行时注入：`runtime.ts` 定义 `NewsSentimentUiRuntime` 五项——`text(key, params?)`、
  `sentimentClient`（`NewsSentimentClientPort`）、`interpretationClient`（`NewsInterpretationPort`）、
  `interpretationCopy`、可选 `aiInterpretationSlot`（缺省整节不画）；`NewsSentimentUiProvider` /
  `useNewsSentimentUi` 把产品注入值交给组件树，能力包内不构造运行时。
- hook：`useNewsSentiment.ts`（窗口/列表/刷新重试）、`useNewsSentimentItemDetail.ts`（抽屉正文单条读）、
  `useNewsInterpretationRead.ts`、`useNewsInterpretationView.ts`（解释轮询与等待）。
- 纯逻辑与常量：`types.ts`（`NewsSentimentFilters`）、`newsSentimentFilters.ts`、`newsSentimentDriverOrder.ts`
  （排序：发布时间倒序 → 强度×置信度，缺失不按 0）、`newsSentimentEmptyState.ts`（五种空态归因）、
  `newsSentimentFreshness.ts`（过期阈值）、`newsSentimentTimeout.ts`、`newsSentimentDrawerModel.ts`、
  `newsSentimentIconText.ts`（图标按钮文案键闭集）、`newsSentimentAutoAnalysisCopy.ts`
  （自动分析到哪一步）、`newsSentimentInterpretationMenu.ts`（AI 解读菜单项四态）。
- 样式：`newsSentiment.css`、`sourceAvailability.css`。

## `analysis/` —— 新闻解读与触发分析（A8）

按架构师 §4.1.1 的 intelligence 清单 36 个文件**已全部迁入**（36/36）；另把
`analysisEventEvidence`、`newsReadingValueText`、`newsRoundDetachedNote`、`analysisVocabulary`、
`analysisAllowedTools` 5 个辅助件一并迁入，共 **41 个生产文件**（都在 `capabilities/intelligence/analysis/`，
生产符号经 `analysis/index.ts` 转出）。产品旧路径保留转发壳或薄适配器，C8 删壳；产品侧只保留装配注入
（目录读口 `productSourceCatalogReader`、合并词表 `analysisModelVocabulary`、角色映射 `sourceAgentIdOfRun`、
冻结预计算 `newsInterpretationPreparationPorts` 等）：

- 触发与判读：`analysisAttemptVerdict.ts`（冻结取最新判定，自动按 storyKey、手动回落条目级）、
  `analysisItemSeverity.ts`（一条情报的严重度尺子）、`analysisNewsPushGate.ts`（推送量级闸）、
  `analysisTriggerNews.ts`（运行 → 账本 → 新闻条目身份解析）、`analysisNewsAnchor.ts`（舆情档触发锚点：
  从本次账本行取条目 id / 账本读不到单列）、`newsSentimentTriggerFactValidation.ts`（舆情档触发新闻引用判据）、
  `analysisNewsBodyEnsure.ts`
  （手动解读正文缺失时现场补正文）、`analysisNewsReadingPredicate.ts`（日历事实/市场读数谓词）、
  `newsEventStaleness.ts`（新闻硬时效线与过时效句）、`newsFactSummary.ts`（本机事实段的使用与回退）、
  `newsInterpretationMaterialRows.ts`（判读素材行）、`newsInterpretationTools.ts`（申猴可自查工具与审计）、
  `newsPromptSlice.ts`（新闻提示词的读数/事实切片）、`newsTimeText.ts`（读者时区的观测时刻文本）、
  `newsWeightedScore.ts`（申猴权重评分 S1–S5）、`analysisNewsRoundsIo.ts`（四问逐问留痕调用包装）、
  `analysisAllowedTools.ts`（分析档联网工具声明：宏观与舆情的只读放行名单）、
  `newsRoundDetachedNote.ts`（会话切断诊断，只记日志）。
- 读数：`newsReadingLabel.ts`（按词表取读数可读名）、`newsReadingBaseline.ts`（上一期对比基线）、
  `newsReadingCheck.ts`（新闻里写出的数与快照读数逐条比对）、`newsReadingHistoryStore.ts`（历史库读口）、
  `newsReadingValueText.ts`（读数取值文本）、`analysisVocabulary.ts`（本能力自己的词表片段）。
- 解读与提示词：`analysisNewsIdentityLine.ts` / `analysisNewsIdentityRule.ts`（新闻身份行与规则）、
  `analysisNewsInterpretationAdmission.ts`（手动解读准入）、`analysisNewsInterpretationRead.ts` /
  `analysisNewsInterpretationRequest.ts`（只读判读与写端点，窄依赖注入 `prepareSnapshot`/`SourceCatalogReader`）、
  `newsInterpretationTemplate.ts` / `newsInterpretationRounds.ts` / `newsInterpretationRoundsRun.ts` /
  `analysisNewsRoundsWiring.ts`（五段模板、三轮问答与执行/接线）、`newsConclusionCopy.ts`（推送正文）、
  `newsValidation.ts`（新闻线 13 条校验）、`newsAnalysisPrompt.ts`（三段式提示词，词表经上下文注入）、
  `newsAnalysisLine.ts`（新闻分析线，构造时注入目录/词表/角色解析）。
- 新闻证据：`analysisEventEvidence.ts`（事件摘录证据拼接；`EvidenceExcerptQuery` 窄读口替代产品公共查询类型）、
  `analysisNewsSentimentEvidence.ts`（把新增非中性舆情作为可引用事实写入快照）、
  `analysisTriggeredNewsFact.ts`（触发那条新闻进入快照的 `triggered-news:<itemId>` 事实）。
- 用量：`newsAnalysisUsage.ts`（新闻线观察期运行/模型调用汇总与 SQL；状态归类取 `shared-contracts/analysisRunDisplayStatus.ts`）。
- 对应用例：目录内有 15 个 `.test.ts`；仍未迁的产品侧用例（如 `newsFactSummary`、`newsInterpretationTools`、
  `newsPromptSlice`、`analysisNewsPushGate`、`newsValidation`、`newsAnalysisPrompt`、`newsAnalysisLine`）
  继续经产品旧路径壳/适配器覆盖同一实现，是否随 C8 一起搬由删除旧壳时一并处理。
- **已下沉平台的 P 组依赖**：`analysisValidationRules` → `platform/ai/analysis-run/validation/rules.ts`、
  `analysisConclusionText` → `run/conclusionText.ts`、`analysisToolBudget` → `run/toolBudget.ts`、
  `analysisReferenceHandles` → `prompt/referenceHandles.ts`；产品旧路径为指向平台具体模块的转发壳
  （避免渲染层经平台根入口拉入 `node:crypto`）。平台入口统一转出，守卫见 `platform/ai/analysis-run/boundary.test.ts`。
  架构师 2026-12-20 裁定：`validation/rules.ts` 的规则码表整体留平台（是输出契约诊断码，不是领域内核），
  `newsSentimentTriggerFactVerdict` 等判定逻辑留各自能力。
- **S 组词表/常量已按架构师 2026-12-20 裁定落位**：`analysisModelVocabulary` 的公共类型/纯函数与
  `analysisConstants` 已迁 `capabilities/shared-contracts`；`analysisVocabulary.ts` 是本能力自己的词条片段，
  产品侧 `analysisModelVocabulary` 负责合并各能力片段并经上下文注入新闻提示词/轮次问答。
  **到期条件**：各能力片段都已归位后，产品侧合并表继续只作为装配视图，不再回能力包；若再有能力需要整表，
  走装配注入而不是包内静态持有。
- **仍留产品侧的 P/S 适配件（不在 36 清单内）**：`analysisSnapshotPreparation`（领域冻结步骤，读/写端点经
  `prepareSnapshot` 端口注入）、`analysisProbabilityCitation` / `analysisModelRepair` / `analysisSourceAgent` /
  `analysisRecordBuilders` / `analysisInterpretationKind` / `analysisConclusionPush`（平台机制已下沉
  `platform/ai/analysis-run`，产品侧只保留领域策略/文案）；`newsAnalysisPrompt.ts` / `newsAnalysisLine.ts` /
  `analysisOutputLanguage.ts` 为注入装配或结构示例的薄适配器。`analysisLineRegistry` 的平台契约在
  `platform/ai/analysis-run/line/contracts`，新闻线已是能力包实现；到期条件随 C8 删除旧路径壳时一并收回。

## `i18n/` —— 新闻域读者可见文案

- `analysisNewsInterpretationResult.ts`（按条解读结果条两语文案，含 `status` 词）、`analysisTimelineFailureReasons.ts`（两条新闻原因句）、`newsInterpretationResultCopy.ts`（结果码 → 文案键与动作 token）；`i18n/index.ts` 汇总。
- 纯文案经 `browser.ts` 转出给渲染层与产品 `productText`；产品旧路径 `desktop/shared/i18n/newsInterpretationResultCopy.ts`、`text/pages/analysisNewsInterpretationResult.ts`、`text/analysisTimelineFailureReasons.ts` 是转发壳，现网文案键不丢；到期随旧路径清理批删除。

## `tools/` —— 能力工具与可重跑运维脚本

- `newsTools.ts`：`query_news_sentiment`、`get_news_sentiment_item`、`get_news_material` 三个只读工具的声明、输出契约与 `handle*` 端口实现。
- `readNewsHandlers.ts`：新闻读工具的能力侧依赖装配（`NewsReadHandlerDeps`，只接收结构化窄口；素材默认读口的数据目录由装配注入；handler 仍走 `newsTools.ts` 端口）。
- `squareHotTopicsTool.ts`：广场热点只读工具（`handleGetSquareHotTopics` / `squareHotTopicsTool`）与读口注册。

- `export-news-story-fixture.mts`：只读导出库里已评分条目（实体集、归并键、`why`、`prompt_version`、
  `model_ref`）成夹具 JSON，给 `news-sentiment/newsSentimentStoryKey.fixture.test.ts` 钉真实运行产出；
  不写库、不生成内容。库文件名取本包 `newsSentimentStoragePolicy.fileName`，数据路径只认显式
  `--db`/`--state`，或 `--data-dir <目录>` / `MACROBAY_DATA_DIR`（不写死产品数据路径）；库与状态
  文件路径写在输出 `source` 里。用法见脚本头注释。

## `agents/` 与 `skills/`

- `agents/roles.ts`：申猴（`zodiac-monkey`，`lead`，`violet`，`order: 900`，技能
  `news-sentiment-analysis` / `plain-speech`）+ 青尾 · 取数（`zodiac-monkey-fetch`，`order: 901`）+
  墨尾 · 提炼（`zodiac-monkey-digest`，`order: 902`）的纯数据声明；两位小弟归申猴。
- `skills/news-sentiment-analysis/SKILL.md`：申猴的舆情解读与定时巡热点写法；产品
  `contracts/agentSkills.ts` 的 `news-sentiment-analysis-skill-v1` 行 `module` 指
  `@capabilities/intelligence/skills/news-sentiment-analysis`，产品目录不再留副本。

## 仍留产品侧（与到期条件）

- **角色名册与技能注册已归本包**：`agents/roles.ts` 的申猴/青尾/墨尾三行与技能本体由本包维护，
  能力注册表统一读取。漂移由 `intelligencePackageManifest.test.ts` 钉住（agent 名单/主人/显示字段/技能路径/无产品 id），
  `agents/agents/monkeyRoles.test.ts` 读本包 SKILL.md 核职责与「抓取不归它」。
- **产品转发壳（到 C8/S10）**：
  - `desktop/pages/intelligence/ProcessingSettingsPanel.tsx`、`ProcessingEntryRow.tsx` 只转发
    `@capabilities/intelligence/ui`（旧看板设置抽屉 `DashboardSettingsDrawer.tsx` /
    `CryptoIntelligenceDashboard.tsx` / 看板页接线仍用旧容器，S10 才切入口并删旧抽屉）。**到期**：S10 切换后删壳与旧调用；
  - 类型再导出（消费者零改动、不留第二份定义）：`contracts/marketAnalysisIpcContracts.ts`（`NewsInterpretationEvidenceScope/LastRun/ReadResult`
    与请求结果/码表均从能力包再导出，只留入参校验）。`desktop/shared/ipc/newsSentimentClient.ts` /
    `newsInterpretationClient.ts` 已是转发壳（实现迁 `ui/read/`），`desktop/shared/i18n/newsInterpretationResultCopy.ts`
    等旧文案路径同样改为转发壳。**到期**：各文件所属收口批次删壳，消费者改直取 `@capabilities/intelligence` / `/ui` / `/browser`。
    `service/intelligence/news-sentiment/newsSentimentQuery.ts` 的转发壳已在 B4-4 删除（消费者直取能力根入口）。
- **产品服务与装配（实现与端口适配已归本包，产品薄壳已删）**：`service/intelligence/` 里 intelligence 域非测试件
  已清零（2026-12-21）；原留在 `products/market-intelligence/application/` 的三件薄装配
  `newsSentimentScoringService.ts`、`newsSentimentServices.ts`、`newsSentimentPortAdapters.ts`
  已按 §4.1.19 ② 删除。服务本体在 `news-sentiment/{newsSentimentScoringService,newsSentimentServices}.ts`；
  端口适配本体在 `news-sentiment/newsSentimentPortAdapters.ts`（`createNewsSentimentSourcePorts` 直取
  data-sources 源目录读口 + 共享覆盖投影，`createNewsSentimentAnalysisPorts` 只收结构读口，
  `createNewsSentimentNotificationEvent` 在 `news-sentiment/newsSentimentIdentity.ts` 按注入的 `productId`
  派生任务 id 前缀与到达通知身份——`productId` 由平台经 `configureIntelligenceRuntime({ productId })`
  按 `product.manifest.id` 注入，未注入时回落到包内既有身份常量，值不变）。
  能力实现仍在本包 `news-sentiment/{newsSentimentQuery,newsSentimentScoringService,newsSentimentServices,postNewsReadPort}.ts`；
  原产品薄装配 `askbot/postNewsReadAdapter.ts` 已迁入 we-media `entry/registerPostCapabilityWiring.ts`（`a7bd74313`），
  `askbot/wireNewsWorkflow.ts` 已在 `4e287482c` 迁入本包 `askbot/wireNewsWorkflow.ts`。
  `intelligenceModuleNewsSentiment.ts` 及 `intelligenceModule*.ts`、`bootstrap.ts`（模块装配、store/job/reader
  接线）；`ipc/registerIntelligenceIpc.ts` / `registerIntelligenceSourcesIpc.ts` 与
  `contracts/intelligenceIpcMethods.ts`（IPC 方法名与注册；设置客户端 `invokeRegisteredMethod` 查生成路由表）；
  `service/intelligence/analysis/*` 的新闻解读请求/准入/轮次编排；`contracts/newsInterpretationContracts.ts`、
  `newsInterpretationTemplateText.ts`（旧路径壳）。**到期**：平台接管方法注册/能力编排，或后续批次收口时再搬；
  在此之前只经端口注入能力包。到期清单棘轮见本包 `expiryRegister.test.ts`。
- **产品页面、运行时注入与文案（挂载位与产品文案表）**：
  - `MarketAnalysisAgentWorkspace.tsx` 挂 `NewsSentimentFeature` 并注入五项运行时：`text`（产品
    `resolveProductText` 同源解析器）、`sentimentClient`（`newsSentimentClient` 实现 7 方法）、
    `interpretationClient`（`read` / `requestNewsInterpretation` / `readInterpretationSummary`）、
    `interpretationCopy`（`newsInterpretationResultCopy`）、`aiInterpretationSlot`（
    `desktop/features/shared/AiInterpretationSection.tsx`，留产品，缺省不画）。
  - `desktop/shared/i18n/productText.ts` 与 `desktop/shared/i18n/text/notifications.ts`（后者从包根取
    `newsArrivalTemplates`）；本包 `settings/newsSentimentSettingsText.ts` 是设置面自持文案，产品旧表已按
    S9 删过一批已由能力接管的键，剩余旧抽屉/预览/站点源页仍读的键（如 `configDrawer.menus.processing`、
    `rows.sentimentModel`、`reasonAria`、`newsSentiment.settingsModal`）**到期**：S10 删旧抽屉/旧调用后删。
  - 通知事件键：`contracts/notificationEventKeys.ts`（`market-intelligence.news.item-arrived`、
    `OPEN_SENTIMENT_ACTION_KEY`）、`contracts/newsArrivalNotificationEvents.ts`、`intelligenceNotificationTest.ts`
    留产品（事件键归产品/平台通知目录）。
  - 站点源页与旧设置容器：`desktop/settings/intelligence-sources/`（`sourcesUiRuntime.ts`、
    `dashboardSourceModules.ts`、`sourceSettingRows.ts` 等站点级配置 UI 与旧看板模块表）留产品；站点级源目录
    `service/intelligence/application/sourceCatalog.ts`、`providerRegistry.ts` 与 `product.manifest.ts` 的源/工具
    声明留产品（AGENTS 规定源注册表在产品；manifest 四个 `sources` 只是能力名下的源项声明）。
  - 广场热点工具接线：`tools/square-hot-topics.ts`、`product-tools/registerIntelligenceProductTools.ts`
    （调包内 `handleGetSquareHotTopics`）、`agent-capabilities/handlerRegistry.ts` / `capabilityCatalog.ts`
    / `product.manifest.ts` 的工具声明；读口由 `intelligenceModuleNewsSentiment.ts` 的
    `setSquareHotTopicsReader` 装配。
  - 产品侧集成/守卫用例（使用真 `productText` / 真 IPC 客户端）：`desktop/features/industry/news-sentiment/`
    的 4 个用例、`ProcessingSettingsPanel.test.tsx`、`drawerTranslationDom/Placement/drawerScreenImports`、
    `intelligencePackageManifest.test.ts`、`newsSentimentTierWords.test.ts` 等留产品。

## 收尾核对（2026-12-20）

- 扫描产品侧 `jobs/`（`newsInterpretation*`）、`ipc/`、`store/`、`application/`、`public-query/`、
  `desktop/pages/intelligence`、`desktop/shared`：**无未迁的 intelligence 真实实现**。剩余的是转发壳
  （`jobs/newsInterpretationGroupEnsurer.ts`、`jobs/newsInterpretationPreparationPorts.ts`、
  `desktop/shared/ipc/newsInterpretationClient.ts`、`desktop/shared/ipc/newsSentimentClient.ts`、
  `desktop/shared/i18n/newsInterpretationResultCopy.ts`、`desktop/pages/intelligence/zodiacHall/newsAnalysisDetail/*`）、
  产品装配接线（`jobs/newsInterpretationPreparationWiring.ts`、`askbot/wireNewsWorkflow.ts`、
  `ipc/registerIntelligenceIpc.ts`、`ipc/registerIntelligencePublicQueryIpc.ts`、`ipc/marketAnalysisIpc.ts`）与产品展示/文案；
  按 §4.1.4 / §11.4.1 留产品，到期随旧路径清理批删壳。
- 本次从产品侧补迁两处真实实现：`store/monkeyNewsWorkStore.ts`（申猴工作记录库，§4.1.4「monkey-work → intelligence」）与
  `askbot/newsWorkflow.ts`（新闻四跳链，§11.4.1）；产品旧路径改转发壳，`askbot/wireNewsWorkflow.ts` 改引能力入口。
- 运行期断言：`analysis/hooks.test.ts` 覆盖 `news-sentiment` base 经 `selectAnalysisCapabilityHookBase` +
  `mergeAnalysisHookSlots` 合并、注册进 `AnalysisHookRegistry` 后 `resolve` 可用——四方法替换兜底、槽位生效、
  未配置运行时 `buildSnapshot` 抛 `analysis-read-runtime-unconfigured`。
- 仍留后续批次的真实实现（README「产品服务与装配」已列，依赖产品 pipeline/端口适配器）：
  `service/intelligence/news-sentiment/` 的 `newsSentimentServices/ScoringService/Query/PortAdapters`。

### B4/A9 续收（2026-12-21）

- 删除 11 个本地消费的产品转发壳（已随 `7f4ad06cb` 入库）：`zodiacHall/newsAnalysisDetail/{NewsAnalysisDetailContent,NewsAnalysisDetailSlot,NewsAnalysisScoringBlock}.tsx`、
  `zodiacHall/tokenCount.ts`、`desktop/shared/ipc/{newsInterpretationClient,newsSentimentClient}.ts`、
  `desktop/shared/i18n/newsInterpretationResultCopy.ts`、`desktop/shared/i18n/text/analysisTimelineFailureReasons.ts`、
  `askbot/newsWorkflow.ts`、`monkey-work/monkeyNewsWorkStore.ts`、`jobs/newsInterpretationPreparationPorts.ts`；
  域内页面/测试改直引 `@capabilities/intelligence` / `/ui` / `/browser`。
- 仍留共享装配/共享文案消费的 2 个壳（到期随共享装配/产品读模型收口删除）：
  `jobs/newsInterpretationGroupEnsurer.ts`（`registerMarketAnalysisRuntime`）、
  `desktop/shared/i18n/text/pages/analysisNewsInterpretationResult.ts`（`productText` 在途改动落库后随 import 改指一起删）。
  原列的 `signals/newsSentimentEscalationHandoff.ts`、`signals/newsSentimentSignalReaders.ts` 与
  `public-query/sentimentFactProjection.ts` 已随 signals/能力迁移（`140f33770`、`2d76df9f5`）不在产品。
- B4-4 已删 `service/intelligence/schema/intelligenceEvents.ts`（导出已在 `@capabilities/intelligence/browser`，
  3 个产品用例改直引能力入口，只比对转发壳的 `intelligenceEventContracts.test.ts` 随壳删）与
  `desktop/pages/intelligence/zodiacHall/newsAnalysisDetail/newsAnalysisDetail.css`（无产品消费方）。
- 迁入 4 个真实实现（已随 `a7a1af04f` 入库）：`news-sentiment/{newsSentimentQuery,newsSentimentScoringService,newsSentimentServices,postNewsReadPort}.ts`；
  原 `askbot/postNewsReadAdapter.ts` 已于 2026-12-21 迁入 we-media
  `entry/registerPostCapabilityWiring.ts`，产品侧已删。
- **§4.1.19 ② 收尾（2026-12-21）**：`products/market-intelligence/application/newsSentiment{ScoringService,Services,PortAdapters}.ts`
  三件已删；端口适配本体迁至本包 `news-sentiment/newsSentimentPortAdapters.ts`（源端口、账本/运行读口、到达通知事件），
  产品身份（`productId`）经 `configureIntelligenceRuntime(ports)` 的 `productId` 端口注入，未注入时回落包内
  `INTELLIGENCE_PRODUCT_ID`（逐字等于旧值）。`capabilities/intelligence/expiryRegister.test.ts` 钉住这三个旧路径不存在。
- 到期登记棘轮：`capabilities/intelligence/expiryRegister.test.ts` 钉住已删壳不存在、共享壳仍指向能力入口、
  实现已在能力包且产品旧路径只留薄壳/适配器、README 登记齐。

### S2 切前准备（2026-12-21）

- `analysis/newsSentimentBase.ts` 的 `base.buildPrompt` 按 §4.1.15① 收口：`profileId: 'news-sentiment'`、
  `promptVersion`/`skillVersion`、`outputSchemaVersion: 1`、`readableNames`；`sections` 交 `guide`
  （`07-news-sentiment.md` profile 文本，经 briefing 公开表）、`profile`（档位/版本/署名）、`output`
  （新闻四块字段结构示例）、`slices`（切片口径）；领域规则（引用/数字/事件时间/缺口语义/合格判据/
  五段模板）进 `systemRules`；`outputContract` 只留新闻领域扩展（顶层四块与枚举闭集），不再把整份
  schema JSON 塞进去；不复制平台共享角色声明/语言指令/输出骨架。
- S2 切前实跑 golden 落 `analysis/__fixtures__/golden/`（由产品真实 `createAnalysisOrchestrator` +
  新闻线跑出，不手写）：`input.golden.json`、`messages.golden.json`（逐字节）、`validate.golden.json`
  （接受/拒绝与 errorCode/detailCode/rule/detail 逐项）、`persist.golden.json`（summary/predictions/
  timeline/recordGroupPointer）、`notices.golden.json`（推送/到达/深评/素材回执）、`workRecord.golden.json`
  （殿行内容）与 `snapshot.golden.json`（`buildNewsSentimentSnapshot` 字段与哈希，由
  `newsSentimentSnapshot.test.ts` 对拍）；对拍用例 `analysis/newsGolden.test.ts`。
- `service/wiring/newsLanguageMapping.ts` 的实现迁入 `contracts/newsLanguage.ts` 的 `toNewsLanguage`
  （按平台 `AnalysisProseLanguage` 穷尽映射，不 import `@platform/settings`，G14 保持绿）；
  产品旧路径留薄转发壳，调用方未改。

### W2 工作记录内容（2026-12-21）

- `store/workLogNewsContent.ts` 抽出 `newsWorkRecordFieldsOf`（`titleParams.object` / `payload.summary`
  的唯一拼法），`newsWorkLogContentOfRun` 走它；另导出平台 `WorkLogRunContentProvider` 规范入参的
  `newsWorkLogRunContentProvider`（入参 `WorkLogRunContentInput`，`newsJudgementOf` 由写点装配注入）。
- `analysis/newsWorkRecord.ts` 的 `buildNewsWorkRecord` 挂到 `base.buildWorkRecord`：只认新闻线
  （`analysisKind === 'news'` / `news.manual` / `signal.news-sentiment.*`），`itemId` 取快照触发指针、
  `what.whyRelated` 取本次输出，判定读口取 `configureIntelligenceRuntime(ports)` 的 `reads.newsJudgementOf`
  （运行时持有处抽到 `analysis/intelligenceRuntime.ts`，快照与工作记录共用一份）；返回
  `{ actorKey: 'zodiac-monkey', workKey: 'run:<id>', titleKey, titleParams, moduleId: 'news-sentiment',
  detailRef, payload }`，只产内容不写库；非新闻线/缺 itemId/缺判定都返回 `undefined`。
- 依赖产品（列给殿开发装配批，本包不改产品文件）：`registerProductAgentHallPorts` 的 provider 注册改引
  `newsWorkLogRunContentProvider`；`configureAnalysisCapabilityRuntimes` 增入参 `newsJudgementOf` 并注入
  `configureIntelligenceRuntime({ reads: { newsJudgementOf } })`（源为 `intelligenceModuleRuntimes.ts`
  已有的 `createWorkLogNewsJudgement`）。
- 用例：`analysis/newsWorkRecord.test.ts`（golden 殿行对拍、provider 与钩子同源、非本线/缺件 undefined、
  base 挂接）。

## 守卫与验证

- `platform/product-registry/dataLayerBoundary.test.ts`：G2（能力不 import 产品、不点名产品 id）、
  G3（跨根只走 `index.ts` / `ui/index.ts`）、G5（允许 UI，仍禁产品/壳内部）、G6（不直连网络）、
  G11（data-sources 不反向 import 本包）、G12（主进程不 import 能力 `ui/` / `settings/`）、
  G13、G14（本包不依赖 `@platform/settings`）、G15′/G15″（`ui/index.ts` 与 `settings/**` 传递闭包无
  `node:*`、不引自己 `index.ts`）、G17、G18（舆情 UI 不命中 `@products/`、`products/`、`window.`、
  `@platform/desktop/preload`）。
- `platform/capability-registry`：G8 注册表同步、G10 manifest 校验（`sources` / `settings`：
  `component` 在 `./settings/` 下且文件存在、`sources` 是 manifest `sources` 非空去重子集且一源项一声明、
  `cards` / `entrypoints` 等）。
- 包内用例：`capabilities/intelligence/**/*.test.ts(x)`（72 个文件；其中 `news-sentiment/` 36、
  `square-hot-topics/` 14、`judgement/` 9、`ui/news-sentiment/` 9、`store/` 3、`contracts/` 1）。
- 常用检查：`pnpm exec vitest run capabilities/intelligence`、`pnpm typecheck:products`、
  `pnpm exec vitest run platform/product-registry/dataLayerBoundary.test.ts platform/capability-registry`、
  `pnpm generate:capabilities`（只核对生成物，不提交别线生成物）。

维护者：殿开发（共享文件与生成物唯一写者）；本包 `capability.manifest.ts`、`index.ts`、`agents/`、`skills/`
由申猴单写。

## 共享卡点清单（2026-12-21 13:25，供殿开发/Agent 框架照表落）

intelligence 域在 `service/intelligence/` 的非测试件已为 0；以下为仍留在产品根、需装配线收口的件：

| 文件 | 当前消费者 | 建议目标 |
|---|---|---|
| `products/market-intelligence/public-query/marketAnalysisContextProjection.ts` | `marketAnalysisContextQuery.ts`、`marketAnalysisContextSupport.ts`、`marketAnalysisSourceAccess.ts`、`analysisCapabilityRuntimeWiring.ts`、`ipc/marketAnalysisIpc.ts` | §4.1.17 过渡期读模型：各能力 `buildSnapshot` 接替后整组删 |
| `products/market-intelligence/public-query/marketAnalysisContextQuery.ts` | `analysisSnapshotPreparation.ts`、`marketAnalysisSourceAccess.ts`、`product-tools/registerIntelligenceProductTools.ts` | 同上（平台/产品自动装配接管） |
| `products/market-intelligence/public-query/marketAnalysisContextSupport.ts` | `marketAnalysisContextQuery.ts`、`marketAnalysisContextProjection.ts`、`analysisCapabilityRuntimeWiring.ts` | 同上 |
| `products/market-intelligence/public-query/marketAnalysisSourceAccess.ts` | `marketAnalysisContextQuery.ts` | 同上 |
| `products/market-intelligence/public-query/publicQueryService.ts` | `wiring/crossAsset.ts`、`ipc/registerIntelligencePublicQueryIpc.ts`、`agent-capabilities/*`、`jobs/*`、`service/intelligence/intelligenceModule*`、`analysisSnapshotPreparation.ts` | 平台公开读口/产品自动装配接管；本轮保留产品过渡件 |
| ~~`products/market-intelligence/application/newsSentimentScoringService.ts`~~ | 已删（`intelligenceModule.ts`、`registerIntelligenceJobs.ts` 改直取 `@capabilities/intelligence`） | §4.1.19 ② 已到期：任务 id 前缀改由产品身份派生 |
| ~~`products/market-intelligence/application/newsSentimentServices.ts`~~ | 已删（`intelligenceModuleNewsSentiment.ts` 改直取 `@capabilities/intelligence`） | §4.1.19 ② 已到期：源端口与轮询解析默认走本包 |
| ~~`products/market-intelligence/application/newsSentimentPortAdapters.ts`~~ | 已删（`intelligenceModuleRuntimes.ts`、`jobs/analysisNewsPushMagnitudeWiring.ts` 改直取 `@capabilities/intelligence`） | §4.1.19 ② 已到期：适配体迁入 `news-sentiment/newsSentimentPortAdapters.ts` |
| `products/market-intelligence/service/intelligence/askbot/chiefActionsWorkLog.test.ts`、`groupTaskMonitorWorkLogPorts.test.ts` | 真实产品 `workLogStore` | 平台/Chief 动作装配测试，归平台/殿开发 |
