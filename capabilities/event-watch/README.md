# event-watch（丑牛 · 事件监听台）

宏观日历这条线的能力包：日历事件的采集、解析、标准表与回补，发布播报与解读，事件提醒，
日历查询服务与读口，渲染组件（卡片、迷你日历、钟面、事件抽屉壳），以及丑牛（`zodiac-ox`）
与铁角、弯角两位小弟的声明和四本 skill。本包**不 import 产品代码、不出现产品 id**（G2/G5）。

## 管什么 / 不管什么

- **管**：日历域本体（`macro-calendar/`）、日历契约与形状（`contracts/`）、读口与端口
  （`application/`）、渲染组件（`ui/`）、本包全部设置界面（`settings/`）、丑牛与小弟的
  agent 声明和技能（`agents/`、`skills/`）。
- **不管**：产品页面挂载与导航、看板布局与格级启停、整页/抽屉正文的组合与挂载位、设置抽屉
  挂载位、示例模式、产品文案表与角色名册（迁移完成前仍在产品，见「仍留产品侧」）。
- **站点依赖**：Narwhal / 0xRouter / Fed / BEA / [secret] 的站点目录、凭据、限额与健康归
  `capabilities/data-sources`；`data-sources` **不许反向 import 本包**（G11）。

## 公开入口与边界

| 入口 | 状态 | 说明 |
|---|---|---|
| `index.ts`（`@capabilities/event-watch`） | 运行时入口（主进程/服务） | 日历域服务、仓储、采集/解析、标准表读写、补值/回补、播报、提醒、解读、查询服务（`createMacroEconomicCalendarQueryService` / `macroEconomicCalendarQueryPolicy`）、惯例时刻与读者投影等。**不许**出现 `.tsx`/CSS/react/antd 或转出 `./ui`（`entry.test.ts` 钉住）。 |
| `browser.ts`（`@capabilities/event-watch/browser`） | 浏览器安全入口（渲染层与主进程共用） | 只转出纯函数、常量、纯数据表与类型；不引 node-only（`entry.test.ts`、G15 钉住）。渲染层只从这里取日历纯值。 |
| `ui/index.ts`（`@capabilities/event-watch/ui`） | 渲染层入口（仅渲染层） | 转出设置面容组件、日历卡/迷你日历/钟面/抽屉壳、读口 hook、纯日历 helper 与设置子组件。不引运行时入口 `index.ts`。 |
| `settings/` | 本包全部设置界面（渲染层） | 公开组件经 `ui/index.ts` 转出；组件与就近 CSS、文案、纯模型、客户端都在包内；不 import 产品、不写产品 id、不碰 `node:*`、不 import `settings-hub`。 |
| `agents/`、`skills/` | 包声明用纯数据 + 技能正文 | 角色表由 `capability.manifest.ts` 引用；skill 以目录形式随包打包（`calendar-broadcast` 等四本）。 |
| `i18n/` | 本包自有文案（纯数据） | `macroCalendar.ts`：日历源设置文案；`macroEventNotificationSentences.ts`：宏观落地通知句子表；均经 `browser.ts` / `index.ts` 转出，产品旧路径为转发壳。 |
| `signals/` | 本包信号与通知内容（机制在平台） | `macroEventCopy.ts`（同比/环比识别）、`calendarSurpriseSignals.ts`（日历惊喜/读不到信号）、`macroEventSentence.ts`（宏观落地通知成品句子）、`macroEventLandedNotifier.ts`（落地筛选/提交/去重记忆）；机制走 `@platform/ai/analysis-run` 与 `@platform/notifications`，产品旧路径为转发壳 |
| `sources/`、顶层 `assets/` | **本包当前没有** | 本包源项是日历 feed 与官方日历（声明在 `capability.manifest.ts` 的 `sources`）；时钟图片在 `ui/clock/assets/`。 |

## 逐目录与关键文件

### 根目录

- `capability.manifest.ts`：纯数据能力声明。`id: event-watch`、`dependsOn: []`；`agents` 引自
  `agents/roles.ts`；`sources` 声明 9 个日历源项（`macro-calendar-fed/bea/bls`、Narwhal 三 feed、
  0xRouter 三 feed；Narwhal 三条共用一个接口，endpoint 以 fragment 区分各自负责的事件类）；
  `settings` 声明两个设置面：`calendar-sources`（`./settings/CalendarSourcesSettings`，
  `sources` 为上述 9 项）与 `calendar-reminder`（`./settings/CalendarReminderSettings`，无源项）；
  `entrypoints` / `cards` / `surfaces` 是注册表声明的入口、卡片与抽屉面。
- `index.ts`：运行时公开入口（见上）。导出面按族包括：`application/*`（端口、读策略、展示名工厂、
  身份/作业 id、事件存储）、`contracts/*`（查询/事件/提醒/展示形状与守卫）、`schema/*`、
  `macro-calendar/*`（采集/标准表/回补/播报/提醒/解读/查询服务/惯例时刻/读者投影/期权到期等）、
  `settings` 不在运行时入口导出。
- `browser.ts`：渲染层安全入口（见上）。
- `entry.test.ts`：入口纯度守卫（运行时入口不引 `.tsx`/CSS/react/antd、不转出 `ui`；
  `ui/index.ts` 传递闭包无 node-only；包内文件不绕回自己的 `ui` 入口）。

### `adapters/metricParsers/`

- `blsReleaseCalendar.ts`：BLS 发布日历的解析与本地 release 时刻口径（`BlsReleaseMetricKind`
  定义在包内，**不再 import macro-research**）。

### `application/`

- `calendarPorts.ts`：能力与产品之间的**运行时端口**（`CalendarNotifyPort`、`EventLandedPort`、
  `StreamLinePort`、`CalendarNotificationCopyPort`、`CalendarNotificationAuthorPort` 及注册函数）；
  未绑定时记具名日志后跳过，不假装成功。`PolicyPathLinkPort` 已随辰龙 ⑧ 收口删除。
- `calendarReadPolicy.ts`：日历读策略（可见性/状态口径）；`marketCalendarDisplayNames.ts`：展示名工厂；
  `marketEventStore.ts`：市场事件存储；`officialCalendarAvailability.ts`：官方日历可得性三态与源 id；
  `eventWatchIdentity.ts`：作业定义与通知事件 id 的唯一常量来源（产品前缀由片段拼出，源码无产品 id 字面量）；
  `isoTimeOrder.ts`：ISO 时刻比较/校验。
- `calendarPorts.test.ts`：端口未绑行为与注册转发行为逐条钉住。
- `expiryRegister.test.ts`：**数据源临时件到期棘轮**——登记临时符号全仓允许出现的文件，要求
  event-watch 包自身对 data-sources 临时符号 **0 命中**；到期删除后必须同笔把清单改空。

### `contracts/`

日历契约、形状、事件码与跨文件纯数据（32 个文件，均不引 node-only）：

- `marketCalendarQueryContracts.ts`：市场日历事件/页/查询主形状与形状守卫（`isMarketCalendarEvent` 等）、
  值来源与回补形状、公共策略（时间精度、生命周期、来源闭集）；`marketCalendarPageShape.ts` /
  `marketCalendarShapeDiagnostics.ts`：整页形状与诊断；`marketCalendarPageFieldContracts.ts`：
  日期注记与期权到期字段形状。
- `marketCalendarEventContracts.ts`：事件实体形状；`marketCalendarEventLifecycle.ts`：事件生命周期
  与 `providerAwaitingData` / `providerLifecycleState`。
- `economicCalendarQueryContracts.ts`：经济日历视图形状、IPC 方法名（`MACRO_ECONOMIC_CALENDAR_IPC_METHODS`）、
  回补/刷新入参与结果、提供方设置策略；`macroCalendarProviderContracts.ts`：提供方契约。
- `calendarEventReminder.ts`：提醒设置形状、默认值、提前档（`CALENDAR_REMINDER_LEAD_MINUTES`）与组键
  （`CALENDAR_REMINDER_GROUP_KEY`）；`calendarLandedCountries.ts`：落地国家三态与选择归一；
  `calendarConsensus.ts`：共识合并；`calendarEventMetricKeys.ts`：事件测度键；
  `calendarFactMetrics.ts` / `calendarReaderEnteredFacts.ts`：分析与读者填值口径；
  `macroCalendarReleaseIdentity.ts`：发布身份/发布键；`indicatorNames.ts`：指标名登记；
  `macroIndicatorCardDisplay.ts`：核心指标卡数值与偏差格式化；`marketCalendarSurprise.ts`：意外幅度评估；
  `marketCalendarWriteFailureContract.ts`：写库失败形状；`coverageClosedSet.test.ts` 等守卫。
- `oxDivisionIpc.ts`：丑牛事业部成员名单只读 IPC 的方法名与结果类型（成员类型取本包 `oxDivision.ts`）；
  经 `browser.ts` 与 `index.ts` 公开导出。
- `marketCalendarOptionsExpirySeries.test.ts` 等：形状/字段守卫用例。

### `schema/`

- `marketEvent.ts`：情报时间线市场事件形状与归一；`macroCalendarContracts.ts`：日历契约公共类型；
  `marketCalendarEventIdentity.ts` / `marketCalendarPeriodKey.ts` / `marketCalendarPeriodProvenance.ts`：
  事件身份、期次键与期次来源；`narwhalReleaseContracts.ts`：Narwhal 发布契约；`sha256Hex.ts`：哈希工具。

### `macro-calendar/`（日历域本体）

顶层关键文件按职责分组（均为产品无关实现；测试就近同目录）：

- **仓储与存储**：`macroCalendarRepository.ts`（月读/有效事件/时点读、发布行读写、生命周期与盘点）、
  `macroCalendarSqlite.ts`、`macroCalendarSchema.ts`、`macroCalendarRevisionRows.ts`、
  `macroCalendarScheduleRevisionFactory.ts`、`macroCalendarEventTimes.test.ts`。
- **标准表**：`marketCalendarStandardTable.ts`（建表/upsert/台账/未映射）、`marketCalendarStandardPolicy.ts`、
  `marketCalendarStandardSchema.ts`、`marketCalendarStandardRowRouting.ts`（唯一分流）、
  `marketCalendarStandardDualWrite.ts`（观测→标准行双写）、`marketCalendarStandardBackfill.ts`（回填规划）、
  `marketCalendarStandardBackfillBatches.ts`（分批写、批间让出）、`marketCalendarStandardMonthRead.ts` /
  `marketCalendarStandardEventAdapter.ts`（月读与事件适配）、`marketCalendarStandardMonthPage.ts`、
  `marketCalendarStandardConservation.ts`、`marketCalendarStandardDuplicateGuard.ts` /
  `marketCalendarStandardDuplicateHealing.ts`、`marketCalendarStandardRowSnapshot.ts` /
  `marketCalendarStandardRowLedger.ts` / `marketCalendarStandardRowLookups.ts`、
  `marketCalendarStandardSeriesIdFill.ts`、`marketCalendarStandardWriteFailureReport.ts`、
  `marketCalendarValueRevisionAudit.ts`（值修订审计/盘点）、`marketCalendarUnmappedGrouping.ts`、
  `calendarStandardWriteLayer.ts`、`calendarStandardValueMerge.ts`、`calendarTaskDurations.ts`。
- **事件映射与口径**：`marketCalendarCodeTable.ts`（+ `.json` 码表）、`marketCalendarCodeNames.ts`、
  `marketCalendarCountryCodeTable.ts`（+ `.json`）、`marketCalendarCountryAliases.ts`、
  `marketCalendarCountryNameCodes.ts` / `marketCalendarCountrySourceMappings.ts` /
  `marketCalendarZeroXRouterSourceMappings.ts` / `marketCalendarGermanSourceMappings.ts` /
  `marketCalendarDisplayNameTables.ts`、`marketCalendarMetricIdentity.ts`、`marketCalendarMetricTiers.ts`、
  `marketCalendarReleaseGroups.ts` / `marketCalendarReleaseGroupAliases.ts`、`marketCalendarSameConceptCodes.ts` /
  `marketCalendarSameConceptParking.ts`、`marketCalendarSameIdentityMerge.ts` / `marketCalendarSameIdentityWrite.ts`、
  `marketCalendarEventAliasMerge.ts` / `marketCalendarEventIdentities.ts` / `marketCalendarEventPairing.ts` /
  `marketCalendarEventCodeTable.ts`、`marketCalendarTierVisibility.ts`、`marketCalendarNumericParse.ts` /
  `marketCalendarNumericUnits.ts` / `marketCalendarValueEncoding.ts`、`marketCalendarSourcePeriodFromTitle.ts` /
  `marketCalendarSourcePeriodMigration.ts`、`marketCalendarSourceCountryCorrection.ts`、
  `marketCalendarSourceEventId.ts` / `marketCalendarSourceFeedIds.ts` / `marketCalendarSourceIdAudit.ts`、
  `marketCalendarObservationNormalization.ts`、`marketCalendarPublishWindow.ts`、`marketCalendarFeedLiveness.ts`、
  `marketCalendarReleaseStatusMigration.ts`、`marketCalendarWriteErrorText.ts`、`macroCalendarPolicy.ts`、
  `macroCalendarTimeZone.ts`、`macroCalendarConventionTime.ts`、`macroCalendarReaderProjection.ts`、
  `macroCalendarValueKey.ts`、`macroCalendarSourceIdentityNames.ts`、`macroCalendarMonthLevelProviders.ts`。
- **查询服务**：`macroEconomicCalendarQueryService.ts`（月查询、事件详情、下次/未来 FOMC 会议；
  `createMacroEconomicCalendarQueryService` 与结果类型经 `index.ts` 公开导出）；
  `macroEconomicCalendarQueryService.test.ts`；产品旧路径的同名文件现为转发壳。
- **发布分析**：`marketCalendarReleaseAnalysisScheduling.ts`（发布触发判定与待跑行写入口）、
  `marketCalendarAnalysisDueTable.ts`（待跑表、判窗纯函数与触发依据编解码）、
  `calendarReleaseAnalysisIdentity.ts`（运行身份、规则名与去重键）、
  `marketCalendarReleaseAnalysisEnqueue.ts`（待跑行 → 分析入队适配）、
  `marketCalendarReleaseAnalysisScanJob.ts`（一分钟扫描作业与 handler 注册辅助）；产品旧路径为转发壳，
  作业排期与注册接线仍留产品。
- **回补与值/取证**：`marketCalendarWebBackfill.ts`（待跑表/资格/写回；派单与收口在产品的
  `marketCalendarWebBackfillDispatch.ts` 等，见「仍留产品侧」）、`macroCalendarWebBackfillValues.ts`、
  `macroCalendarManualValues.ts`、`macroCalendarValueOverrideStore.ts`、`fredIndicatorYoY.ts`（+ 观测
  fetcher 用例）、`marketCalendarBackfillAge.ts`、`marketCalendarBackfillSourceProfiles.ts`、
  `macroCalendarEvidenceArchive.ts` / `macroCalendarEvidenceParser.ts` / `macroCalendarEvidenceStore.ts`、
  `macroCalendarReleaseValueMappingPolicy.ts`、`macroCalendarOfficialSourceRegistry.ts`、
  `macroCalendarProviderProfile.ts` / `macroCalendarProviderProfileStore.ts`、`coreIndicatorValueSources.ts`、
  `macroIndicatorCardFacts.ts` / `macroIndicatorCardGroups.ts`、`marketCalendarInterpretationHallAudit.ts`。
- **播报与提醒**：`calendarBroadcastLog.ts`（播报记录表/档位闭集/读口）、`calendarBroadcastDelivery.ts`
  （手机那一跳的判据，含 `merged` 单独一档）、`calendarReleaseBroadcast.ts`（四档候选选择）、
  `calendarBroadcastRetry.ts`、`calendarBroadcastWorkLogContent.ts` / `calendarBroadcastWorkLogWiring.ts`、
  `calendarDayTypeBroadcast.ts`、`calendarEventReminderCopy.ts`、`calendarEventReminderJob.ts`
  （提醒/播报作业；`calendarInterpretationReleaseDue.ts` 判「值晚到再看一眼」）、
  `calendarEventReminderSettingsStore.ts`、`calendarFeedRegistry.ts`（日历 feed 注册表，本包自有）、
  `registerCalendarEventReminder.ts`、`calendarManualBroadcast.ts`、`calendarPushUpcomingService.ts`、
  `calendarNotificationTestCandidates.ts`、`calendarOptionExpiryDayList.ts`、`calendarPeriodLabel.ts`、
  `calendarCollectionStreamLine.ts`、`macroCalendarAuthor.ts`、`calendarEventImportance.ts`。
- **解读**：`macroCalendarEventInterpretationService.ts`、`calendarInterpretationPush.ts`、
  `calendarInterpretationReleaseDue.ts`、`interpretation/` 子目录（见下）。
- **读者读口与渲染只读**：`marketCalendarStandardMonthRead` / `marketCalendarStandardEventAdapter`、
  `rendering/*`、`macroCalendarReaderProjection.ts`。
- **期权到期事件行**：`calendarOptionExpiryDayList.ts`（当日列表读口）与 `options-expiry/` 子目录。
- **市场结构/交易日**：`marketStructureSchedule.ts`、`tradingDayCalendar.ts`、`usEquityTradingDayClosures.ts`。
- **丑牛事业部（小弟实体）**：`oxDivisionMemberStore.ts`（成员实体与生命周期、固定两只常驻铁角/弯角、
  名字派生与保留名，角色数据取本包 `agents/roles.ts`）、`oxDivisionMemberStorage.ts`（落盘读回逐条
  校验与原子写）、`oxDivisionMemberFileStorage.ts`（旧 JSON 文件存储实现，当前无引用，留待清理）、
  `oxDivisionRunner.ts`（执行层：并发上限下领活、60 秒超时与结局回写）；对应测试
  `oxDivisionMemberStore.test.ts` / `oxDivisionRunner.test.ts` 就近同目录。
- **期权到期**：`options-expiry/`（见下）。
- **组合根实现（2026-12-21 从产品 `service/wiring/` 迁入）**：`calendarStartupMigration.ts`（启动迁移、
  落地对齐与历史补值编排）、`calendarStandardRowsNarwhal.ts`（Narwhal 标准行 writer 与启动首帧 defer）、
  `landedReleaseSyncJob.ts`（官方落地一次性同步 job 定义与 `runOnce`）、`zeroXRouterCalendarSchedule.ts`
  （0xRouter 自动刷新→标准行回填的水位线/单飞编排）、`calendarInterpretationWiring.ts`（解读装配、
  onReady 推送/回执/作者、DSH 运行时与发布到点 runner；WorkLog 写点工厂与 DSH 运行时解析经端口注入）、
  `calendarJobsDomain.ts`（value-filled 推送闸、发布时刻覆盖层缓存包装、殿写点 fallback）、
  `calendarStandardRowTitle.ts`（标准表行标题三档取名）、`calendarReadingsWiring.ts`（读侧装配，
  接收 `dataDir`/`hooks`/`intelligenceModule` port）、`calendarJobsWiring.ts`（作业装配，平台工作记录与采集流水）、
  `calendarInterpretationWiring.ts`（解读装配，默认 WorkLog 写点与 DSH 运行时解析）。产品 `wiring/calendar*`
  旧路径已删除。

### `ipc/`

- `oxDivisionIpc.ts`：丑牛事业部只读 IPC 的 handler 本体（`createOxDivisionIpcHandler`，只收
  `Pick<OxDivisionMemberStore, 'list'>`）；productId 与方法名的注册壳留在产品
  `service/intelligence/ipc/registerOxDivisionIpc.ts`。
- `oxCalendarTaskIpc.ts`：丑牛四个任务手动入口的 handler 本体（`registerOxCalendarTaskIpc`：
  认键、同任务单飞、回执与日志；productId 用能力常量 `CALENDAR_PRODUCT_ID`）；
  产品旧路径 `service/intelligence/ipc/registerOxCalendarTaskIpc.ts` 为转发壳，
  装配处仍由 `registerIntelligenceIpc` 注入四个 runner。

### `tools/`

- 能力工具 handler/schema（2026-12-20 从产品 `agent-capabilities/` 迁入，经根入口公开）
  - `calendarWriteHandlers.ts`：`operate_macro_calendar` 的 handler（`handleOperateMacroCalendar`），
    日历动作端口 `MacroCalendarWriteOps` 与审计写入/快照读由产品旧壳注入（`.../agent-capabilities/calendarWriteHandlers.ts` 为转发壳）；
  - `readCalendarHandlers.ts`：`query_macro_calendar`、`get_calendar_state` 的 handler
    （`handleQueryMacroCalendar`、`handleGetCalendarState`），查询服务与设置读口以最小结构接口接收；
  - `releaseLookupCapability.ts` / `releaseLookupSchemas.ts`：`search_release_value` 的声明与 schema；
  - `searchReleaseValueHandler.ts`：`search_release_value` 的 handler（平台 hooks 与联网设置视图由产品旧壳注入）。
  产品 `handlerRegistry.ts` / `capabilityCatalog.ts` 的注册与目录接线暂留产品，由 Agent 框架收口。

### `public-query/`

- 日历域公开读口（2026-12-20 从产品 `service/intelligence/public-query/` 迁入，经根入口公开；产品旧路径为转发壳）：
  - `macroCalendarAdmission.ts`：日历事件进分析上下文的发布组配额准入（一级指标不受组限约束、估算单独占位取最新）；
  - `macroCalendarEventContextQuery.ts`：选中日历事件的上下文契约、覆盖度与 caveat 组装；
  - `macroCalendarEventContextAdapter.ts`：按截止时点可见性与事件身份从读数组装上下文；
  - `macroCalendarEventContextReaders.ts`：按月读取官方/市场两侧并 memo；分析上下文投影（产品读模型）由产品旧壳注入；
  - `marketAnalysisCalendarReader.ts`：分析侧读一个月日历（翻页、额度、估算去重）的唯一入口。
- `exports.ts`：以上读口的集中转出，根入口只加一行 `export *`。

### `analysis/`

- 日历线分析相关口径：`calendarProfile.ts` / `calendarQuestions.ts`（日历解读档位与题面）、
  `macroReleaseTriggerFacts.ts`（发布解读触发事实）、`marketAnalysisCalendarUpdateTrigger.ts`
  （日历更新→分析触发策略）、`analysisVocabulary.ts`（本包分析词表片段）、
  `analysisTimelineBroadcast.ts`（日历播报时间轴行：已发布/复盘尝试两把读口的映射与读取，旧路径为转发壳）、
  `hooks.ts`（能力分析钩子槽位贡献：`triggerKeys` / `readableNames` / `caveats` / `contextMetrics` /
  `contentChecks` / `profiles` / `dialogue` / `agentRole`，manifest 的 `analysis.hooks` 指向它，根入口转出数组；
  `selfReview` 暂无日历专属实现，生成物由 Agent 框架统一落；`base` 现含
  `matchTrigger` / `buildPrompt` / `buildSnapshot` / `buildWorkRecord` / `validateOutput`）、
  `calendarBase.ts`（base 的 `matchTrigger` / `buildPrompt`：`sections` 收为 guide/profile/questions/slices，
  `outputContract` 只交领域扩展 `CALENDAR_EVENT_OUTPUT_CONTRACT`；`systemRules` 现为 4 段带领域词的旧规则
  （权衡引用、marketReaction 准入、nextCatalysts 日历事件键、分析顺序），逐字照搬切前 golden system
  第 66/75/78/79 行、原序；共享骨架/共享规则/schema/通用规则归平台渲染层，平台按旧位置拼回）、
  `calendarWorkRecord.ts`（`buildCalendarEventWorkRecord`：W2 能力侧 `base.buildWorkRecord`，只认日历
  触发/模块，actor `zodiac-ox`、`run:<runId>`、`ox.aiAction`，与切前 `runLogRowFor` 同形）、
  `calendarSnapshot.ts`（base 的 `buildSnapshot`：`configureEventWatchRuntime(ports)` 注入运行时，
  未配置抛 `analysis-read-runtime-unconfigured`；日历域自己投影，宏观其余三路走 macro-research 公开投影，
  反向依赖四域由 `projectOtherDomains` 端口注入，事件证据/新闻窗口走 intelligence 公开入口，
  含 `calendarContextProjection.ts` / `calendarSnapshotSupport.ts` 与产品同输入的 golden 快照）、
  `calendarValidate.ts` / `calendarContentChecks.ts`（base 的 `validateOutput` 与 `selfReview` 槽位：
  平台 `validateAnalysisOutput` 骨架 + 日历发布/事件键规则）、
  `__fixtures__/golden/`（S2 切前实跑夹具 `snapshot` / `run` / `messages` / `validateOutput` / `records` /
  `index`：产品 `buildAnalysisMessages`、`validateAnalysisModelOutput`、`frozenEvidenceForRun`、
  `marketAnalysisLine.persist`、结论 notifier、`runLogRowFor` 与 `recordDragonHallEntry` 落盘）、
  `golden.test.ts`（钉住快照哈希、`buildPrompt` 形状、四段旧规则逐字/原序、`validateOutput` 逐项与落库/推送/work record 基线）、
  `calendarHooksDriverGolden.test.ts`（S2 切前独立对拍：经平台 `createHooksAnalysisRunDriver` 与
  `goldenConformance` 助手，messages 逐字节、validateOutput 四例逐项、snapshot 字段/哈希与
  records 的 workRecord 全等；committed/push 属产品 `marketAnalysisLine.persist` 全链路、按 G2 能力层不 import 产品，
  其切前基线由 `golden.test.ts` 钉住）、
  `__fixtures__/eventWatchGoldenVocabulary.json`（切前装配注入的合并词表输入夹具，由产品装配落盘；
  本包按 G7 不能 import 其它能力词表片段，期望值仍只来自 `golden/`）、
  `baseRuntime.test.ts`（运行期断言：base 方法经 `AnalysisHookRegistry` 合并注册后，触发认领、
  提示词、快照与输出校验均从能力 base 走通）。

### `store/`

- `workLogLateRows.ts`：W7 上网取证 / W8 发布解读的晚到工作记录行（标题键取本包角色声明）；
  `workLogStreamLanguage.ts`：流水线语言缓存；`workLogInterpretationBody.ts`：解读正文读取桥。
- `eventWatchWorkLogWritePoints.ts`：W5 播报 + 启动对账条目补记、W7 上网取证、W8 发布解读出稿的能力侧
  平台约定写点端口（`eventWatchWorkLogWritePoints`：`broadcastSaved` / `backfillBusinessRows('broadcast', …)` /
  `webBackfillRecorded` / `interpretationRecorded`）及纯入参构造
  `buildEventWatchBroadcastWorkRecord` / `buildEventWatchWebBackfillWorkRecord` /
  `buildEventWatchInterpretationWorkRecord`；全部经 `@platform/agent-hall` 的
  `recordLateWork` / `hasWorkRecord` / `withWorkLogActivity` 写入，actor 固定 `zodiac-ox`，
  `moduleId` 用 `CALENDAR_PRODUCT_ID`；旧 `writeWebBackfillRow` / `writeInterpretationRow` 留兼容。
- `calendarEvidenceTaskRecord.ts`：日历取证任务链（`calendar-evidence:<requestKey>`，阶段 accepted/working/final），
  写事件经平台 `appendVersioned`；productId 用 `CALENDAR_PRODUCT_ID`。

### `macro-calendar/` 子目录

| 子目录 | 管什么 | 关键文件 |
|---|---|---|
| `0xrouter-calendar/` | 0xRouter 三路日历的采集、解析、存储、调度与刷新 | `zeroXRouterCalendarCollectionService.ts`、`zeroXRouterCalendarRefreshService.ts`、`zeroXRouterCalendarScheduler.ts`、`zeroXRouterCalendarTransport.ts`、`zeroXRouterEconomicDataParser.ts` / `zeroXRouterFinancialEventsParser.ts` / `zeroXRouterCentralBankActivitiesParser.ts`、`marketCalendarEventRepository.ts`、`marketCalendarStorageQueries.ts`、`marketCalendarStorageReclaim.ts`、`marketCalendarStandardProjection.ts`、`marketCalendarValueIdentities.ts`、`marketCalendarObservationPrecedence.ts`、`fixtures/` |
| `bea-official-release/` | BEA 官方发布页/RSS 的证据、识别、刷新与修订 | `beaOfficialReleaseRefreshService.ts`、`beaOfficialReleasePageParser.ts`、`beaOfficialReleaseRssRecognizer.ts`、`beaOfficialReleaseRevisionFactory.ts`、`beaOfficialReleaseJobRuntime.ts`、`fixtures/` |
| `bls-api/` | BLS API 兼容探测与宿主 | `blsApiCompatibilityProbe.ts`、`blsApiCompatibilityHost.ts` |
| `bls-employment-refresh/` | BLS 就业数据刷新与展示值 | `blsCalendarDisplayValue.ts`、就业刷新服务与证据 |
| `bls-ics-manual/` | 手动导入 BLS ICS 的解析、契约与导入服务 | `blsManualIcsParser.ts`、`blsManualIcsImportService.ts`、`blsManualIcsContracts.ts`、`fixtures/` |
| `bls-observations/` | BLS 观测值请求、解析与出处 | `blsObservedValuesRequest.ts`、`blsObservedValuesParser.ts`、`blsObservationProvenance.ts`、`fixtures/` |
| `bls-python/` | BLS 年度日程同步的 Python 请求桥与同步服务 | `blsPythonRequestsBridge.ts`、`blsEmploymentScheduleSyncService.ts` |
| `bls-schedule-catch-up/` | BLS 日程/最新值追补工作流与调度 | `blsScheduleAndLatestValuesSyncWorkflow.ts`、`blsScheduleAndValuesScheduler.ts`、`blsOfficialCalendarAvailability.ts` |
| `fed-statements/` | Fed 声明历史与 FOMC 决议的解析、证据、刷新 | `fedFomcDecisionRefreshService.ts`、`fedFomcManualRefreshService.ts`、`fedFomcStatementHistoryParser.ts`、`fedFomcDecisionParser.ts`、`fedFomcDecisionProvenance.ts`、`fixtures/` |
| `interpretation/` | 日历事件解读：候选窗（45 分钟）、生成器、DSH 调用、存储、桥与**旧补生成作业模型** | `calendarEventInterpretationBackfillJob.ts`（`releaseWindowMs` 常量与候选读口在此，定时作业已撤）、`calendarEventInterpretationGenerator.ts`、`calendarInterpretationInvoke.ts`、`calendarEventInterpretationStore.ts`、`calendarInterpretationIoStore.ts`、`calendarInterpretationReleaseBridge.ts`、`calendarEventInterpretationPolicy.ts`、`calendarInterpretationFacts.ts`、`calendarInterpretationHallBackfill.ts`、`fixtures/` |
| `narwhal-calendar/` | Narwhal 经济数据三 feed 的采集、解析、归一与调度（三条 feed 共用同一接口，按事件类拆分） | `narwhalCalendarCollector.ts`、`narwhalCalendarParser.ts`、`narwhalCalendarHttp.ts`、`narwhalCalendarIngest.ts`、`narwhalCalendarNormalization.ts`、`narwhalCalendarRuntime.ts`、`narwhalCalendarScheduler.ts` |
| `narwhal-holidays/` | Narwhal 休市/交易所关闭日历的读取、投影与存储 | `narwhalHolidaysRuntime.ts`、`narwhalHolidaysParser.ts`、`narwhalHolidaysPolicy.ts`、`calendarDayNotesStore.ts`、`calendarDayNotesProjection.ts`、`fixtures/` |
| `options-expiry/` | 期权主到期的规则日程、聚合、显著性、分页读与存储 | `optionsExpirySchedule.ts`、`optionsExpiryAggregator.ts`、`optionsExpirySignificance.ts`、`optionsExpiryDaysStore.ts`、`optionsExpiryPageRead.ts` |
| `parsers/` | 已核实日程解析器（BEA/Fed）的公共契约与支持 | `beaReleaseScheduleParser.ts`、`fedFomcScheduleParser.ts`、`verifiedScheduleParserContracts.ts`、`verifiedScheduleParserSupport.ts` |
| `rendering/` | 渲染读口的只读映射（日历页读、映射规则、官方源解析、未映射/冲突读） | `marketCalendarMappingRulesRead.ts`、`marketCalendarEventListRead.ts`、`marketCalendarEventIndexRead.ts`、`marketCalendarCodeTableRead.ts`、`marketCalendarUnmappedMonthRead.ts`、`marketCalendarSourceConflictsRead.ts`、`officialSourceResolve.ts` |
| `fixtures/` | 解析与口径的测试夹具（随用例，不是生产数据） | 各 parser/fixture 文件 |
| `marketCalendarCountrySourceMappings-byCountry/` | 按国家拆分的来源映射声明（数据表） | 按国家的映射表 |

### `settings/`（本包全部设置界面）

| 文件 | 管什么 |
|---|---|
| `CalendarSourcesSettings.tsx` | 设置面 `calendar-sources`：日历源项配置。复用 `@capabilities/data-sources/ui` 的通用展示件渲染九个日历源项（官方/聚合/provider 分组），格级开关与频率档写入走 `intelligence.readCellEnabled` / `setCellEnabled` 与 `intelligenceSources.saveProfile`（同 payload）；含 `macro-calendar-bls` 的 ICS 行内动作 |
| `CalendarReminderSettings.tsx` | 设置面 `calendar-reminder`：日历提醒（开关、提前量、重要性、推送面、落地过滤、国家）；读写入走 `intelligence.getCalendarReminderSettings` / `setCalendarReminderSettings` 与平台通知表面选择桥 |
| `calendarSourcesModel.ts` | 九个日历源项的格子身份（保留历史 `0xRouter …` 三个 `cellKey`）、`OFFICIAL_CALENDAR_COVERAGE`、feed 查询、格 id/默认值、作业→源 cadence 读数（后缀配对） |
| `calendarSourcesClient.ts` | 能力自有 IPC 客户端：只写方法 id，经平台 `invokeRegisteredMethod` 路由；含日历提醒客户端与 BLS ICS 预览/导入客户端 |
| `calendarSourcesRuntime.ts` | 给 data-sources 通用设置件构造的 `SourcesUiRuntime`（日历这一面用到的 market/calendar/sourceRows 等） |
| `calendarSettingsText.ts` | 这些设置自己的两语文案（扁平键，`resolveCalendarSettingsText` 支持 `{param}`） |
| `useCalendarSourceCadence.ts` / `useCalendarSurfaceSelection.ts` | 日历源项 cadence 读数（监听 `sources` 域重读）与平台通知表面选择读写 |
| `calendarReminderSettings.css` | 日历提醒设置版式（从旧通知样式截出的行/标签/控件/说明规则） |
| `calendarSettings/` | 日历提醒的组件与纯逻辑：`calendarDetail.tsx`（通知方式/开始前/发生后三段）、`calendarLandedCountriesRow.tsx`（落地国家选择）、`calendarSettingsUi.tsx`（自持 SettingField/SettingsRow/SettingsGroup 与描述符表）、`useCalendarReminderSettings.ts`（值从服务读/写失败原地提示） |
| `blsIcs/` | BLS 手动 ICS 导入动作：`BlsIcsImportAction.tsx`（行内按钮）、`ImportBlsIcsDialog.tsx`（预览/结果对话框）、`useBlsIcsImport.ts`、`blsIcsImport.css` |
| `calendarSettings.test.tsx` | 设置面定向用例：源项模型/写入 payload 逐值相等、两个设置面渲染与开关写入 |

`settings/` 组件只经 `ui/index.ts` 转出（不直接深引）；不 import 产品、不出现产品 id、不 import
`settings-hub`、不碰 `node:*`、不 import 自己包根 `index.ts`（G15″/G2/G5/G3）。

### `signals/`

| 文件 | 管什么 |
|---|---|
| `macroEventCopy.ts` | 从源标题识别同比/环比口径（`yoy`/`mom`），认不出返回 `undefined` |
| `calendarSurpriseSignals.ts` | 日历惊喜信号与「日历读不到」信号；判据复用 `providerReleaseSurprises`，仅给信号形状 |
| `macroEventSentence.ts` | 宏观落地通知成品句子（国家/指标名/方向/三值/口径，中英各一份）；拼句零件走 `@platform/notifications/contracts/notificationSentenceTemplate` |
| `macroEventLandedNotifier.ts` | 落地发布筛选、通知提交请求、提交与去重记忆；作者走能力 `CalendarNotificationAuthorPort`，事件 id 用 `CALENDAR_NOTIFICATION_EVENT_IDS` |

### `agents/`

- `roles.ts`：纯数据角色声明——丑牛 `zodiac-ox`（lead，事件监听台）+ 铁角 `ox-division-fetcher` /
  弯角 `ox-division-checker` 两位常驻小弟（`owner: zodiac-ox`）；`capability.manifest.ts` 引用它。
  角色行由本包唯一声明，产品侧 `eventWatchPackageManifest.test.ts` 对账。

### `skills/`

四本随包技能（`SKILL.md`，技能根由平台/打包显式登记）：

| 目录 | 给谁 | 管什么 |
|---|---|---|
| `calendar-broadcast/` | 丑牛 | 发布前播报：只播名字、时刻、还有多久；不解读/不预测/不代发 |
| `calendar-evidence-scout/` | 取证小弟 | 一次一条、零上下文地取回一条事件的共识/发布时刻/官网之一；不写库、不猜 |
| `calendar-release-value-lookup/` | 分析/取证侧 | 网上回补某一期读数：只找那一期那一个测度并交可复核证据；找不到是合法答案 |
| `ox-macro-event-analysis/` | 丑牛 | 日历发布解读（v1）：发布到点、值落库后由丑牛解读，事实来自同一份库/冻结快照，分析方式自己一套 |

### `ui/`

| 文件/目录 | 管什么 |
|---|---|
| `index.ts` | 渲染层唯一公开入口：转出日历卡、迷你日历、钟面、抽屉壳、设置面与设置子组件、读口 hook、纯日历 helper |
| `read/` | 日历域渲染层读 client：`macroEconomicCalendarClient.ts`、`macroCalendarProviderClient.ts`、`macroCalendarBackfillClient.ts`、`marketCalendarClient.ts`、`macroIndicatorClient.ts`、`intelligenceReminderClient.ts`、`calendarBroadcastRetryClient.ts`、`oxCalendarTaskClient.ts`、`oxDivisionClient.ts`、`calendarPushUpcomingReadback.ts` 与共识准入策略；统一经 `invokeRegisteredMethod` 查生成路由表，不写产品 id。产品旧路径均为薄转发壳 |
| `calendar/` | 日历渲染与纯模型：`MarketCalendarCard.tsx`（看板日历卡）、`MiniReleaseCalendar.tsx`（迷你日历）、`MinicalEventRows.tsx` / `MinicalPushUpcomingParts.tsx` / `calendarUpcomingPolicy.ts`（即将发布与播报按钮片段）、`SelectedCalendarEventDrawer.tsx` / `EventDetailLayer.tsx`（抽屉壳/详情层）、`CalendarTextContext.tsx`、`readMarketCalendarMonth.ts` / `useCalendarCardData.ts` / `monthReadOnce.ts`（读口 hook）、`calendarCardEventProjection.ts` / `calendarCardReactionModel.ts` / `calendarCountryLabel.ts` / `calendarEventContext.ts` / `calendarSessionRow.ts` / `dayStatusSlot.ts` / `economicCalendarDayModel.ts` / `economicCalendarModel.ts` / `holidayDayMarker.ts` / `holidayDayStatusCopy.ts` / `macroEconomicCalendarCaveatPolicy.ts` / `minicalCellCount.ts` / `minicalDayItems.ts` / `optionsExpiryCopy.ts`（含 `isOptionsExpiryEvent` 唯一判据）/ `projectUpcomingCalendarCard.ts` |
| `clock/` | 钟面卡片与可选详情：`ClockCard.tsx`、`ClockFace.tsx`、`ClockCategoryDetail.tsx`、`ClockStructureDetail.tsx`、`useUpcomingStructureDays.ts`、`clockCardModel.ts` / `clockCardSvg.ts` / `clockCardText.ts` / `clockCardTextFormat.ts` / `clockCenterFace.ts` / `clockPlaqueLayout.ts` / `clockRingArrows.ts` / `clockRingCategories.ts` / `clockScheduleMetrics.ts`、`clockCard.css` |
| `clock/assets/` | 钟面图片资源（`clock-rim.webp`） |

## 端口、临时件与到期断言

端口形状与注册在 `application/calendarPorts.ts`；运行时绑定在
`application/installCalendarPorts.ts`（由产品 `application/dataSourcePortBindings.ts` 调用）。

| 端口 | 语义 | 未绑时 | 到期 |
|---|---|---|---|
| `CalendarNotifyPort` | 刷新失败通知 | 记具名日志后跳过 | **永久** |
| `EventLandedPort` | 发布落地通知（带去重表） | 记具名日志后跳过 | **永久** |
| `CalendarNotificationCopyPort` | 通知文案解析 | 返回 `''` + 记日志（等价缺句不发） | 文案表迁出产品后换实现 |
| `CalendarNotificationAuthorPort` | 通知署名角色 | 返回 `undefined` + 记日志 | 角色表切能力注册表后换实现 |
| `StreamLinePort` | 采集流水线进度行 | 记具名日志后跳过 | hall 有通用实现后换实现，**签名不变** |
| `createMarketCalendarDisplayNames`（工厂） | 展示名工厂，必传 `{ metricConceptOf, priorityConcepts }` | 缺参编译期红 | `priorityConcepts` 待 `macro-research` 导出后只传引用 |

数据源临时件（`application/expiryRegister.test.ts` 棘轮住；event-watch 包自身 0 命中）：

| 临时件 | 现在为什么存在 | 到期条件 |
|---|---|---|
| `derivedReleaseCalendarPort`（G11-3） | parser 已搬进 `macro-research`，端口与注册已删；清单 `allowed: []` | 已到期（保持全仓 0 命中） |
| `symbolExposureMatcher` 事件形状镜像（G11-5） | `intelligence` 形状还没被正式引用（judgement 层随 intelligence 包迁入后由 `application/intelligenceService.ts`、`application/intelligenceWorkspaceQueries.ts` 内部读取） | 仅 `capabilities/intelligence/index.ts`、`application/intelligenceService.ts`、`application/intelligenceWorkspaceQueries.ts` 允许出现；intelligence 收口后删 |
| data-sources 的 `sourceRowAction` 源项动作插槽（E5 后通用 `extraAction`，无日历专用分支） | 承载源项行内动作；data-sources 不认识日历 | 仅 data-sources 的 `SourcesSettingsPane.tsx` / `ProviderDetail.tsx` / `SourceConfigSurface.tsx` / `sourcesUiPorts.ts` 与产品 `sourcesUiRuntime.ts` 允许出现；有通用动作注册表后删插槽 |
| `CALENDAR_EVENT_PROMPT_SYSTEM_RULES` 4 段旧领域规则原文 | S2 逐字节对拍期间按 §4.1.15 迁移期约定由能力 `systemRules` 原文承载、平台 `buildPrompt` 按旧位置拼回（切前/切后 87 行逐行相等，平台侧剩余 0 行；前提是装配 `promptInputOf` 注入 `extras.profile`/`outputPolicy`/词表） | 平台 S1 收口、产品旧 prompt（`analysisModelPrompt`/`marketAnalysisLine`）退场时随批评估是否仍保留旧骨架原文 |

## 仍留产品侧（与到期条件）

- **统一运行时自足（2026-12-22）**：`configureEventWatchRuntime(ports)` 在 `start()` 里自建全部日历运行时——`createMacroCalendarScheduleBackend`、政策路径存储（供 macro-research 读口取用）、日历读侧 `wireCalendarReadings`、`wireZeroXRouterCalendarSchedule`、`macroCalendarJobs`/BEA/BLS/Narwhal 作业、提醒/重试/任务/日历 24+11/指标/oxDivision 共 41 条 IPC 与工具依赖（经 `ports.ipc.register`、`ports.jobRuntime`、`ports.dataDir`、`ports.readPorts`）。跨能力共享存储经 `ports.readPorts.get('intelligence')`（source profile / raw records / fetchText）与 `get('data-sources')`（凭据 / 治理队列）取同一份实例；日历库/政策路径存储经 `eventWatchReadPorts.calendarBackend()` 对 macro-research 暴露。`bootstrap.ts` 的日历后端、作业、IPC、`configureEventWatchIpc` 与 `macroCalendarOps` 构造已移除；产品侧只剩过渡适配：把事件日历/市场日历/宏观读口喂给旧 `intelligenceModule.publicQueryService`、给旧期权偏斜接日历库句柄、以及旧 `sourceEnableListeners` 转发本能力的开关回调（待旧查询面与旧分析读路径退场后一起删）。
- **旧路径收口核对（2026-12-22）**：event-watch 已进 `platformCapabilities`，统一路径只走 `configureEventWatchRuntime(ports)`。产品 `service/bootstrap.ts` 仍有 legacy 调用待殿开发摘除：`createEnabledCalendarFeeds`/`createEnabledZeroXRouterFeeds`、`wireZeroXRouterCalendarSchedule`、`registerMacroEconomicCalendarIpc`、`configureEventWatchIpc`（剩余日历工具依赖绑定）、`scheduleHistoricalValueFill`（死 import）；这些调用摘掉后，能力包内 `registerMacroEconomicCalendarIpc` 与 `implementationExports.ts` 中只服务旧路径的导出同批删除。`wireCrossAsset` 的 `installBriefBackfill` 已交回 briefing：`briefingReadPorts.installBriefBackfill` 暴露给 market-watch 统一入口读取。

| 留产品的部分 | 在哪 | 到期条件 |
|---|---|---|
| 产品文案表（含日历与设置文案） | `products/market-intelligence/desktop/shared/i18n/**` | settings-hub 切换（S10/S9）后删已迁旧键；包内设置文案已自持（`settings/calendarSettingsText.ts`） |
| 装配与作业/IPC 注册接线 | 日历组合根已迁入本包 `macro-calendar/`（`calendarStartupMigration.ts`、`calendarStandardRowsNarwhal.ts`、`landedReleaseSyncJob.ts`、`zeroXRouterCalendarSchedule.ts`、`calendarReadingsWiring.ts`、`calendarJobsWiring.ts`、`calendarInterpretationWiring.ts`、`calendarJobsDomain.ts`、`calendarStandardRowTitle.ts`）、端口绑定在 `application/installCalendarPorts.ts`；产品只剩 `service/bootstrap.ts`（传 `dataDir`/`hooks`/`intelligenceModule` port）与 `service/intelligence/application/*` 的跨域装配 | 作业/端口随平台注册表切换（C4/C5/C7）；**handler 本体在能力包 `ipc/`，产品只留 productId 绑定的注册调用；能力侧客户端走 `invokeRegisteredMethod`** |
| 日历域旧路径转发壳与产品侧小件 | `products/.../service/intelligence/macro-calendar/` **已清空删除**（剩余转发壳全部退场；`macroCalendarScheduleJobRuntime` 的注入移到 `macro-calendar/calendarJobsWiring.ts`，测试迁回本包 `macro-calendar/`）；产品侧 `jobs/sourceCollectionStreamLine.ts`、`public-query/asOfVisibility.ts`（能力通过端口/再导出复用）；页面挂载组件 `pages/intelligence/AnalysisDashboardCalendarCard.tsx` 仍因布局文件 500 行上限暂留 | `AnalysisDashboardCalendarCard` 随布局拆块后并入挂载位；产品工作日志/采集流水迁移后，能力端口换成平台实现 |
| 页面、抽屉组合与挂载位 | `desktop/pages/intelligence/*`（`MacroIndicatorDrawer`、`macroIndicatorDrawerSlots`、`CryptoIntelligenceDashboard`、`calendarDashboardInjectedProps` 等）及产品看板行；日历域 UI（含 `CalendarDayDetailLayers`、`calendarMinicalWithPush`、看板日历卡）的实现已搬进 `ui/`，旧路径为转发壳 | C5/C7 页面迁入能力包/壳后收缩；产品只保留入口与挂载位 |
| 旧设置入口与旧容器 | `desktop/settings/intelligence-notification/NotificationDrawerScreen.tsx` 日历块、`desktop/settings/intelligence-sources/dashboardSourceModules.ts`（日历格与 `OFFICIAL_CALENDAR_COVERAGE` 旧副本）、`sourcesUiRuntime.ts`（`sourceRowAction` 映射）、data-sources 的 `BusinessSettingsView` 通用展示件 | S9/S10 设置抽屉切换后删旧容器与旧副本；本轮旧屏照常可用 |
| 日历 Work record（W5/W7/W8）产品写点与注入 | `products/.../store/workLogWritePoints.ts` 的 `broadcastSaved`、`backfillBusinessRows` 的 broadcast 分支、`webBackfillRecorded`、`interpretationRecorded` 仍由产品实现/注入；`service/bootstrap.ts` 仍把产品 `workLogWrites` 传进本包 `wireCalendarBroadcastWorkLog` / `wireMacroCalendarEventInterpretation` / `calendarJobsWiring`；`calendarEvidenceTaskRecord` 的 `{ database, workLog }` 与 `workLog.setInterpretationBodyReader` 仍由产品装配给；`buildWorkRecord` 尚待装配接进 hooks 驱动 | 殿开发装配批将上述写点改为委托/注入 `eventWatchWorkLogWritePoints`（或删除产品实现），装配须先以平台 `configureWorkRecordRuntime` 配置工作记录存储；Agent 框架把 `base.buildWorkRecord` 接进运行器后，产品 `workLogWritePoints` 的 W5/W7/W8 与 `workLogWrites` 注入随之回收 |
| 通知事件登记与批准表 | 产品 `product.manifest.ts` / `contracts/notificationEventKeys.ts` / `contracts/notificationApprovals.ts`（`market-intelligence.calendar.*` 等） | 平台/能力注册表接通知事件登记后（C4/C7 侧），事件 id 常量已由 `application/eventWatchIdentity.ts` 收口 |
| 产品 IPC 客户端旧路径转发壳 | `desktop/shared/ipc/` 下的 `macroEconomicCalendarClient.ts`、`macroCalendarProviderClient.ts`、`macroCalendarBackfillClient.ts`、`marketCalendarClient.ts`、`macroIndicatorClient.ts`、`intelligenceReminderClient.ts`、`calendarBroadcastRetryClient.ts`、`calendarPushUpcomingReadback.ts`、`oxCalendarTaskClient.ts`；以及 `desktop/shared/macroEconomicCalendarConsensusPolicy.ts`、`desktop/shared/i18n/text/settings/macroCalendar.ts` | 实现已迁入 `ui/read/` 与 `i18n/`；旧路径只做转发壳，随旧屏在 S10/S9 退出 |
| 界面非阻塞备注（2026-12-18） | `MiniReleaseCalendar` 的 `push` 由产品挂载处注入（`calendarMinicalWithPush.tsx` / `useCalendarPushUpcoming`） | 不传不报错，但会静默没有播报按钮；随挂载位迁移解决 |

## 守卫与验证

- `platform/product-registry/dataLayerBoundary.test.ts`：G1/G2/G3/G5/G6/G11/G12/G15（能力层不 import 产品/不点名产品 id、跨根只走公开入口、UI/运行时分离、`settings/**` 闭包无 `node:*`）。
- `platform/capability-registry/validate.test.ts`（G10：`settings`/`sources` 声明与组件文件存在）与 `capabilityRegistrySync.test.ts`（生成物与 manifest 一致）。
- `capabilities/event-watch/entry.test.ts`：两个入口纯度与包内不绕回自己 `ui` 入口。
- `capabilities/event-watch/application/expiryRegister.test.ts`：数据源临时件到期棘轮 + 本包 0 命中。
- `products/market-intelligence/contracts/eventWatchPackageManifest.test.ts`：manifest 与产品角色表/技能注册对账。
- `platform/ai/agent/frameworks/dsh/capabilitySkillsRoots.test.ts`、`scripts/release/capability-skills-packaging.test.mjs`：技能根与打包逐包显式条目。
- 定向用例：`pnpm exec vitest run capabilities/event-watch`；设置面用例
  `pnpm exec vitest run capabilities/event-watch/settings/calendarSettings.test.tsx`；
  两个 typecheck：`pnpm -s typecheck:products`、`pnpm --filter @macrobay/desktop-shell typecheck`。

维护者：殿开发。
