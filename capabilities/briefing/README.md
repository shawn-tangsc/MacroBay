# briefing（卯兔 · 日报社）

每日简报（日报）能力的归宿：日报的版次内容、AI 开关与设置、六行读数与结论的组织、生成与发布链路、
jobs/记录、完整日报页面与文案、通知身份与成品句，以及卯兔（`zodiac-rabbit`）的角色声明与技能。

## 管什么 / 不管什么

- **管**：日报域本体与它的契约/形状——日报 AI 设置、生成策略与期次契约、版次文档/读法/格式化/汇总、
  期次与设置持久化、日报生成链与回补读 helper、发布/通知、jobs 定义与记录、日报设置屏、完整日报页面（布局/分享卡/海报窗/推送/hooks/CSS）、
  两语文案与通知身份/文案、卯兔角色与技能。
- **不管**：源站目录、凭据、限额、源健康（`capabilities/data-sources`）；模型运行时、定时调度与通知基础设施（`platform`）；
  产品分析编排（分析结论/快照/推送判定留产品，由产品经公开入口引用本包）；源项目录/公开查询聚合与产品开关接线；
  产品页面挂载、看板布局、产品菜单/路由与启用清单；产品文案总表；角色名册与 IPC/装配接线（C3/后续收口仍留产品）。

## 公开入口

| 入口 | 用途 | 规矩 |
|---|---|---|
| `index.ts` | 运行时（主进程/服务、其它能力、产品服务侧） | 导出契约、schema、已搬 service/read/jobs、能力声明与 `browser` 契约；**不导出 `.tsx`/CSS**，不导出 `settings/`。 |
| `browser.ts` | 浏览器安全纯值入口（渲染层与主进程共用） | 只转出纯契约/纯函数/设置形状/两语文案/身份；传递闭包无 `node:*`、react/antd，不引自己的 `index.ts`。产品旧契约转发壳指向这里。 |
| `ui/index.ts`（`@capabilities/briefing/ui`） | 渲染层组件与客户端 | 唯一组件入口；转出 `settings/`、`ui/page/` 整页组件/hooks 与 `ui/read/dailyBriefingClient`；不导出到运行时入口。 |
| `capability.manifest.ts` | 构建期扫描的唯一声明 | 纯数据：id/version/name/dependsOn/agents/settings/jobs/ipc/runtime；不 import 实现、不读环境。 |

## 目录与关键文件

### 根文件

- `index.ts`：运行时公开入口（契约、schema、service/read/jobs、包声明）；不导出 `.tsx`/CSS/settings。
- `browser.ts`：纯值公开入口（全部日报纯契约、设置形状、`dailyBriefingText`/`releaseTimeWords`、身份与通知文案）；
  产品旧契约/文案转发壳指向这里，保证渲染层不拖入 node。
- `capability.manifest.ts`：`id: briefing`、`name: 日报社 / Daily briefing`、`dependsOn: ['funds-ledger']`、
  `agents`（卯兔 lead，`skills: ['daily-briefing','plain-speech']`）、`jobs: [{ id: DAILY_BRIEFING_JOB }]`、
  `notifications: { events: briefingNotificationEvents }`、
  `runtime: { configure: { module: './index.ts', export: 'configureBriefingRuntime' }, reads: ['data-sources','intelligence','event-watch','sentiment','derivatives','funds-ledger','market-watch','macro-research'] }`、
  `readPorts: { module: './index.ts', export: 'briefingReadPorts' }`、
  `windowEntries: [{ id: 'briefing-poster', component: { module: './ui/page/BriefingPosterEntry.tsx', export: 'BriefingPosterEntry' } }]`（全局 id `briefing.briefing-poster`，§4.1.21）、
  `ipc: [{ id: 'dailyBriefing.<key>', channel: '<通道>' } x16]`（12 日报 + 4 期次，通道值取 `contracts/briefingIpcMethods.ts`）、
  `settings: [{ id: 'daily-briefing', title: '日报设置', component: './settings/DailyBriefingSettingsPanel.tsx' }]`（无 `sources`）。
- `entry/configureBriefingRuntime.ts`：能力运行时出口 `configureBriefingRuntime(ports: CapabilityRuntimePorts | undefined)`，
  只收平台统一契约（不再收任何产品定制 `ipc`/`jobs` 对象或服务实例）；返回 `{ start, dispose }`。由能力自建：
  `dataDir` 下的日报库/期次/设置/会话链接/事实缓存，`ports.ipc.register` 注册 16 条 IPC（按 `ports.productId`），
  `ports.jobRuntime` 接线每期作业（`getAppLanguage`/`getTimeZone`/`notifications.submit`/`log`），订阅
  `ports.onSettingsCommitted` 换时区重排，`start` 跑 `ensureDailyBriefFactsAtStartup`；跨能力读经
  `ports.readPorts.get(...)` 调用时晚取（缺读口按 unavailable 结果处理，不造数）。
- `public-query/briefingReadPorts.ts`：本包公开读口 `briefingReadPorts`（`queryMacroHistoryAsOf`，经
  `ports.readPorts.get('macro-research')` 取宏观历史读口；没配返回 `undefined`，不当成没有数据）；
  另含 `installBriefBackfill`（= `installBriefMarketBackfill`，供 market-watch 的 cross-asset 装配经
  `ports.readPorts.get('briefing')` 取用，跨资产库建好后回填简报素材）。
- `expiryRegister.test.ts`：到期棘轮——产品 `service/intelligence/daily-briefing/` 0 非测试实现、旧 IPC 壳已删、
  日报 job id 只由本包 manifest 声明、纯产品展示文件与 README 到期登记在。
- `README.md`：本文件。

### `agents/`

- `roles.ts`：卯兔（`zodiac-rabbit`）身份行、`briefingAgentDeclarations`、`BRIEFING_RABBIT_AGENT_ID`。
  角色行由本包唯一声明，漂移由产品 `briefingPackageManifest.test.ts` 钉住。

### `schema/`

- `dailyBriefingAiSettings.ts`：日报 AI 编辑开关/联网搜索授权/默认值与补丁归一化（类型与四个纯函数）。

### `contracts/`

日报域纯契约（全部无 node、无产品 import；产品同名旧路径为转发壳指 `browser`，C8/C9 删壳）：

- 根：`dailyBriefing.ts`（文档/读数行/列表/历史/尝试/运行结果形状与 re-export）、
  `dailyBriefingPolicy.ts`（冻结策略数字/生成策略/生成时刻表/窗口/`DEFAULT_PERIOD_ID`）、
  `dailyBriefingLocale.ts`、`dailyBriefingPeriod.ts`、`dailyBriefingDataGroups.ts`、`dailyBriefingFormat.ts`、
  `dailyBriefingGenerationWindow.ts`、`dailyBriefingMacroValueText.ts`、`dailyBriefingMarkdown.ts`、
  `dailyBriefingRowFigures.ts`、`dailyBriefingSession.ts`、`marketPulse.ts`、`marketAnalysisReadableText.ts`、
  `factSources.ts`、`latestPublishedAnalysis.ts`、`moduleSignal.ts`、`analysisDirection.ts`、
  `briefingCalendarFreshness.ts`（日历新鲜度/补采结果形状）、`briefingIdentity.ts`（产品 id 分段拼出的作业/通知/动作
  身份与卯兔徽记，避免能力层出现产品 id 字面量）、`dailyBriefingDocument.ts`（渲染层文档守卫）、
  `dailyBriefingFailureCodes.ts`（两个分离的失败码）。
- `dailyBriefing/`：`readings.ts`、`conclusion.ts`、`guards.ts`、`completeness.ts`、`periodId.ts`、`policies.ts`（转发策略）。
- `analysis/`：从产品 `contracts/` 随依赖搬入的分析/工作记录纯形状（`marketAnalysisContracts`、`analysisKinds`、
  `analystSharedWriting`、`marketAnalysisWorkRecord`、`marketAnalysisEvidenceContracts`、`marketAnalysisRunContracts`、
  `marketAnalysisCaveats`、`marketAnalysisDragonWork`、`newsInterpretationContracts`、`newsAudience`）；产品旧路径均为转发壳。

### `analysis/`

- `analysisTimelineBriefing.ts`：简报自己的分析侧投影——把日报只读投影转成时间线那一行（`RendererBriefingEntry` / `rendererBriefingEntryOf`；一期一条、不造假组 id、失败行只透传原因码），经 `index.ts` 与 `browser.ts` 转出；产品旧路径 `products/market-intelligence/service/intelligence/analysis/analysisTimelineBriefing.ts` 留转发壳指 `browser`，A9 收口删壳。

### `i18n/`

- `dailyBriefingText.ts`：整页日报两语文案总表（`dailyBriefingText['zh-CN'|'en-US']`；产品
  `desktop/shared/i18n/text/pages/dailyBriefing.ts` 与 `releaseTimeWords.ts` 改转发壳指 `browser`）。
- `releaseTimeWords.ts`：官方未公布发布时刻的共享词（日历与日报共用；产品同名旧路径转发壳）。
- `briefingSettingsText.ts`：设置面自己的文案与 `resolveBriefingSettingsText` 解析器、档位说明。
- `briefingNotificationCopy.ts`：日报三条通知（failure/ready/timezone invalid）的两语成品句表。
- `briefingUiText.ts`：页面复用的一小段看板文案（方向词、利率概率两词、生成横幅文案/卯兔生肖名）。
- `ui/page/briefingProductTextCompat.ts`：页面内兼容表与 `resolveProductTextKey`/`useProductTextKey`，只暴露日报页实际用到的上述三处。

### `notifications/`

- `events.ts`：`briefingNotificationEvents`（日报失败/完成、时区非法、分析失败与**分析结论**
  `market-intelligence.analysis.conclusion` 的事件声明）。
- `analysisConclusionPush.ts`（+ `analysisConclusionPushTriggerCopy.ts`）：AI 分析结论推送的
  判定/正文绑定与触发句词表（原产品 `notifications/` 迁入）；平台 `analysis-run` 只留机制，
  事件 id 取 `briefingIdentity`，规则/读数名并能力 `readableNames` 钩子。
- `analysisConclusionNotifier.ts` / `analysisConclusionManualSend.ts`：自动推送与「发送到频道」的
  出站绑定；`sourceAgentIdOfRun` 由调用方（产品装配）传入，能力不 import 产品。

### `settings/`

日报设置面（S8 已落；组件只经 `ui/index.ts` 转出，不进根 `index.ts`）：

- `DailyBriefingSettingsPanel.tsx`：设置屏本体（期次列表/增删改、生成设置、AI 编辑开关、补查/联网搜索、排期注册状态）。
- `BriefingPeriodDialog.tsx` / `BriefingPeriodList.tsx`：期次弹框与期次行列表（空/错/加载四态）。
- `useDailyBriefingAiSettings.ts`、`useBriefingSettingsFacts.ts`：AI 设置读写/脏判据、页面事实读取。
- `dailyBriefingSettingsClient.ts`：设置/期次读写（`invokeRegisteredMethod` 查生成路由，不写产品 id）；`briefingSettingsScreen.css`。
- 就近用例：`DailyBriefingSettingsPanel.test.tsx`、`BriefingPeriodDialog.test.tsx`、`dailyBriefingSettingsClient.test.ts`。
- 旧设置抽屉入口**不切不删**（产品抽屉经 `@capabilities/briefing/ui` 挂本屏），S10 切 settings-hub 后由产品删旧抽屉。

### `service/`

已搬入的生成链/校验/记录/发布/通知与纯逻辑块（当前 133 个非测试文件；产品同名旧路径为转发/适配壳，C8 删壳）：

- 生成服务与文档：`dailyBriefingService.ts`、`dailyBriefingServiceContracts.ts`、`dailyBriefingDocument.ts` /
  `dailyBriefingDocumentMacro.ts` / `dailyBriefingDocumentSession.ts`、`dailyBriefingPrompt.ts`、`dailyBriefingValidation*.ts`、
  `dailyBriefingGenerationGuards.ts`、`dailyBriefingConclusion*.ts`、`dailyBriefingDataBlocks.ts` / `dailyBriefingDataSelection.ts`、
  `dailyBriefingMarketRows.ts`、`dailyBriefingFactPacket.ts` / `dailyBriefingFactSnapshot.ts`、`dailyBriefingReads.ts` /
  `dailyBriefingHistory.ts` / `dailyBriefingListHistory.ts` / `dailyBriefingProgressReader.ts`、`dailyBriefingRegenerate.ts`、
  `dailyBriefingPublish.ts` / `dailyBriefingPublishToPhone.ts`、`dailyBriefingTimelineProjection.ts` 等。
- 存储/持久化：`dailyBriefingStore.ts` / `dailyBriefingStoreRow.ts`、`dailyBriefingStorageMigration.ts`、`dailyBriefingAttemptJournal.ts`、
  `dailyBriefingStoredAttempt.ts`、`dailyBriefingPeriodStore.ts` / `dailyBriefingPeriodDataMigration.ts` / `dailyBriefingPeriodsSource.ts`、
  `dailyBriefSessionLinks.ts`、`briefingPosterStore.ts` / `briefingPosterFiles.ts`、`dailyBriefingAiSettingsStore.ts` /
  `dailyBriefingAiSettingsService.ts`、`dailyBriefingSettingsService.ts`、`dailyBriefingLanguageSettings*.ts`。
- 期次/设置/记录/运行辅助：`dailyBriefingGenerationSettings.ts`、`dailyBriefingPeriodDeletion.ts`、`dailyBriefingPeriodValidation.ts`、
  `dailyBriefingPeriodRunJournal.ts`、`dailyBriefingPeriodFactsValidation.ts`、`dailyBriefingAttemptState.ts`、`dailyBriefingGenerationTrace.ts`、
  `dailyBriefingEditorialState.ts`、`dailyBriefingAutoRetry.ts`、`dailyBriefingCatchUp.ts`、`dailyBriefingEmptyCodes.ts`、
  `dailyBriefingMissedPeriods.ts`、`dailyBriefingPreviousEdition.ts`、`dailyBriefingRunCoalescer.ts`、`dailyBriefingRunDeadline.ts`、
  `dailyBriefingRunRow.ts`、`dailyBriefingReadOnlyOpen.ts`、`dailyBriefingRailDates.ts`、`dailyBriefingSafeRead.ts`、
  `dailyBriefingWindow.ts` / `readerTimeZone.ts`、`dailyBriefingCalendarWindow.ts`、`briefingDisplayValue.ts`、`briefingRefusalReasons.ts`、
  `briefingPorts.ts`、`briefingPosterProducer.ts` / `briefingPosterSource.ts`、`briefingWorkLogContent.ts`、
  `briefingMacroDiagnostic.ts`、`briefingFirstTierEvents.ts`、`briefingHistoryWindows.ts`、`briefingMacroReleaseLifecycle.ts`、
  `dailyBriefAgentAllowedTools.ts` / `dailyBriefAgentRunner.ts` / `dailyBriefAgentTurn.ts` / `dailyBriefProviderRunner.ts` /
  `dailyBriefRunnerWiring.ts`、`dailyBriefCoreFactPolicy.ts`、`dailyBriefCrossAssetGap.ts`、`dailyBriefEditorSessionNaming.ts`、
  `dailyBriefGracePolicy.ts`、`dailyBriefMarketReading.ts`、`dailyBriefReadinessGate.ts`、`dailyBriefWebEvidence.ts`、
  `dailyBriefBackfillFacts.ts`、`dailyBriefCollectDataGaps.ts`、`dailyBriefMarketBackfill.ts`、`dailyBriefProgressWaiting.ts`、
  `dailyBriefSessionFacts.ts`、`dailyBriefRunFinalize.ts`、`dailyBriefTurnRounds.ts`、`dailyBriefingTier1Upcoming.ts`、
`dailyBriefingMacroEmptyReason.ts`、`dailyBriefingTextScanner.ts`、`dailyBriefingSeries.ts`、`dailyBriefingTradingDay*.ts`、
`dailyBriefingValidationGuards.ts`、`dailyBriefingNextFocusValidation.ts`、`briefingContractGuards.ts` 等。
- `store/workLogBriefingWrite.ts`：W4 工作记录能力侧——`buildBriefingWorkRecord`（actor 取 `briefingActorDeclaration`
  的 `zodiac-rabbit`、`workKey: briefing:<key>`、标题键取声明 `.aiAction`、`detailRef: { edition }`、内容原样带出，
  只产内容不写库）、`briefingWorkKey`、`briefingWriteDecision(latest)`（纯决策 `write | repair | skip`；入参是平台写点
  端口 `latestOf` 读出的最新行 `{ titleParams, payload }`，不查库）、`runBackfill`；平台
  `platform/agent-hall/store/workLogWritePoints.ts` 的 `briefingSaved` / `backfillBusinessRows('briefing')` 通过能力扩展端口转调。

- `briefingPosterRuntime.ts` 与 `ui/page/BriefingPosterEntry.tsx`：海报默认 `entryId` 取 `BRIEFING_POSTER_WINDOW_ENTRY_ID = briefing.briefing-poster`，与 manifest `windowEntries` 的 `<capabilityId>.<entryId>` 由 `expiryRegister.test.ts` 守卫；`BriefingPosterEntry.tsx` 是能力窗口入口（§4.1.21）。
- `dailyBriefingNoticeSentences.ts` / `dailyBriefingNotifier.ts`：通知成品句与提交请求（用 `briefingIdentity`/`briefingNotificationCopy` 与平台通知契约）。
- B1 余项（读口/事实补齐/补采/海报/jobs）：`dailyBriefingSource.ts`（事实读口编排；`repository`/`publicQuery`/`news`/源声明/源作业/源问题判定全走端口）、`dailyBriefingRenderLocalize.ts` / `dailyBriefingMarketAsOf.ts` / `dailyBriefingCalendarCatchUp.ts` / `dailyBriefingMacroBackfill.ts` / `dailyBriefingMacroValueLookup.ts` / `dailyBriefingMacroWebSource.ts` / `dailyBriefingNewsFallback.ts`、`dailyBriefingReadingSources.ts`、`dailyBriefingSourceIssues.ts`、`dailyBriefFactEnsure.ts` / `dailyBriefFactEnsureCache.ts` / `dailyBriefFactEnsureStartup.ts` / `dailyBriefCoreFactPatch.ts`、`dailyBriefingJobs.ts`、`briefingPosterRuntime.ts`。包内不 import 产品；依赖产品的源注册表/公开查询/源目录/静默判定/WorkLog 写点由产品旧路径适配壳注入（见「仍留产品侧」）。

### `read/`

- `dailyBriefBackfill.ts`：日报历史回补工具（按截止/窗口校验请求、查本地存储与公共历史、给具名缺口）；`DailyBriefBackfillPublicQuery` 为其结构化查询形状。
- `etfHistoryAsOf.ts` / `stablecoinHistoryAsOf.ts` / `macroHistoryAsOf.ts`：ETF、稳定币与宏观历史 as-of 读 helper。
- `dayClosePercentile.ts`：收盘序列分位辅助。

### `jobs/`

- `registerDailyBriefingJob.ts`：每期一个作业定义、处理器按 payload 的期号重读期配、`setSchedule` 注册/移除。
- `dailyBriefingSchedules.ts`：期次→作业定义同步（id/时区/cron、差异与孤立清理）。
- 产品旧路径（`service/intelligence/jobs/registerDailyBriefingJob.ts` / `dailyBriefingSchedules.ts`）留转发壳。

### `ipc/`

- `registerDailyBriefingIpc.ts`：日报 16 个 IPC handler（`DAILY_BRIEFING_IPC_METHODS` 已移到纯契约 `contracts/briefingIpcMethods.ts`，今日/列表/读取/尝试/重生成/推手机/进度/设置/存储态/重试升级/删期次；海报字节走平台 `channelPosterOutbox`）；产品 id 缺省取 `BRIEFING_PRODUCT_ID`（迁移期调用方不变），`configureBriefingRuntime` 走平台注入的 `ports.productId`。
- `registerDailyBriefingPeriodIpc.ts`：期次增删改查四个方法（形状校验 + 期内规则），写同一个 `BriefingPeriodStore`；同样可由装配传入产品 id。
- 产品旧路径 `service/intelligence/ipc/registerDailyBriefing*.ts` 已删；`service/bootstrap.ts` 直接从 `@capabilities/briefing` 调 `registerDailyBriefingIpc`，注册接线仍留产品，待平台自动装配改调 `configureBriefingRuntime`。

### `ui/`

- `index.ts`：渲染层公开入口：转出 `ui/read/dailyBriefingClient`、`settings/` 两件与 `ui/page/` 全部页面组件/hooks/helper（`dailyBriefingIssueLabels` 显式导出避免 `rowLabel` 重名）；转出 `BriefingPosterWindow` 与能力窗口入口 `BriefingPosterEntry`（manifest `windowEntries` 经全局 id `briefing.briefing-poster` 懒加载）。
- `read/dailyBriefingClient.ts`：日报 IPC 客户端（`invokeRegisteredMethod` + 方法 id；`getToday/list/get/listAttempts/regenerate/publishToPhone/getProgress/getSettings/saveSettings/getStorageState/retryUpgrade/deletePeriod`），产品旧路径转发壳指 `@capabilities/briefing/ui`。
- `page/`：完整日报页面与部件：`DailyBriefingPage.tsx`（页面本体/多期/历史轨/语言/分享/发布/设置入口）、`DailyBriefingContent`/`BriefingDataArea`/`DailyBriefingShareCard`（含 `dailyBriefingShareCard.css`）/`BriefingPosterWindow.tsx` + `dailyBriefingPoster.ts`（含导出与海报）、
  `DailyBriefingHistoryRail`/`DailyBriefingRailDrawer`/`DailyBriefingIssueDrawer`/`BriefingManualRunDialog`/`DailyBriefingAttempts`/`DailyBriefingGenerationTimeline`/`DailyBriefingLiveSteps`/`DailyBriefingStageList`/`DailyBriefingFailurePanel`/`DailyBriefingNoEditionPanel`/`DailyBriefingStorageNotice`/`DailyBriefingGeneratedBanner`（含 CSS）等全部页面件；
  `useBriefingReload.ts`/`useBriefingRunActions.ts`/`useBriefingManualRun.ts`/`useBriefingEditionDelete.ts`/`useBriefingPushToPhone.ts`/`useBriefingShareActions.ts`/`useDailyBriefingProgress.ts`/`useDailyBriefingIssueDeletion.ts`/`useBriefingBackgroundRunReload.ts`/`useBriefingEditionReader.ts` 等 hooks；
  `dailyBriefingPushClient.ts`/`dailyBriefingPushWiring.ts`/`dailyBriefingPushText.ts`/`DailyBriefingPushToPhoneButton.tsx`/`BriefingPushResultStrip.tsx` 推送件；
  `BriefingPosterEntry.tsx`（能力级窗口入口，默认导出 `BriefingPosterEntry({ params })` → `<BriefingPosterWindow params={params} />`，只画海报、不挂壳层）；
  `briefingPageChrome.ts`（去平台设置用 `navigateTo({page:'settings',panel:'models'})`）、`dailyBriefingPaymentDirections.ts`（复用 derivatives/sentiment 文案 + `briefingUiText` 两词）、`dailyBriefingText.ts`（`DailyBriefingText` 类型、档位说明、`resolveBriefingStateReason`、`briefingTextForLocale`）、`dailyBriefingPoster.ts`、`dailyBriefingExport.ts`、`dailyBriefingMode.ts`、`dailyBriefingIssues.ts`、`briefingIssueRows.ts`、`briefingIssueMacro.ts`、`briefingPublishInputs.ts`、`briefingEventTitles.ts`、`briefingFailureSentence.ts`、`briefingMacroEmptyCopy.ts`、`briefingDataGeometry.ts`、`briefingDocumentInvalidIssue.ts`、`briefingEditionDeleteConfirm.ts`、`briefingEditionSelection.ts`、`briefingFailureSentence.ts`、`briefingScreenEdition.ts`、`briefingPageChrome.ts`、`dailyBriefingCompletenessNote.ts`、`dailyBriefingEditorialNotice.ts`、`dailyBriefingEventTitle.ts`、`dailyBriefingFailureDetail.ts`、`dailyBriefingGeneratedBanner.css`、`dailyBriefing.css`、`dailyBriefingStorageNotice.css`、`dailyBriefingShareCard.css` 等；
  共享 helper：`analysisConclusionDirectionPolicy.ts`、`analysisDrawerDrag.ts`、`channelResultText.ts`、`policyGaugePaint.ts`、`useMatchMedia.ts`（产品同名旧路径转发壳，产品分析/日历 UI 仍可引用）。
- 产品侧当前保留的页面挂载/导航：`products/market-intelligence/desktop/pages/intelligence/index.tsx` 等（旧 `DailyBriefingPage`/`DailyBriefingGeneratedBanner` 等为转发壳指 `@capabilities/briefing/ui`）。海报窗入口已由产品 `desktop/pages/briefing-poster/` 迁入本包 `ui/page/BriefingPosterEntry.tsx`，产品 `windowEntries` 声明已删（§4.1.21；平台产品字段/壳回落分支的 S3 清理另批）。到期：挂载/导航永不进能力包（产品壳职责），旧转发壳 C8 删。

### `skills/`

- `daily-briefing/SKILL.md`：卯兔（生成者）技能；产品 `agentSkills` 指 `@capabilities/briefing/skills/daily-briefing`。
- `daily-brief-editor/SKILL.md`：日报 AI 编辑技能；产品 `agentSkills` 指 `@capabilities/briefing/skills/daily-brief-editor`。

### `tools/`

- `seed-daily-briefing-history.mts`：`pnpm seed:briefing-history --out <目录>` 造临时 profile 的「已清理」演练数据；输出目录只来自显式 `--out`（不默认指向产品数据目录），产品 id 取能力包 `BRIEFING_PRODUCT_ID`，写库走统一 `openSqliteDatabase`。
- `scan-briefing-language.mts`：只读扫已有期次的日报语言命中；数据库只来自显式 `<dbPath>`、`--data-dir <目录>` 或 `MACROBAY_DATA_DIR`（取目录下 `daily-briefings.sqlite`），不默认拼本机产品数据路径。

## 仍留产品侧与到期条件

- 产品 `service/intelligence/daily-briefing/` 目录已空（**0 个文件**）：16 个服务实现、2 个 IPC handler 与全部测试都在能力包；
  最后 3 个端口适配壳（`dailyBriefingSource`、`dailyBriefFactEnsure`、`dailyBriefingReadingSources`）也已删除，
  产品侧端口绑定移入产品装配：`service/intelligence/intelligenceModule.ts`（源注册表/源作业/源目录与静默判定注入 `createDailyBriefingSource`、`createDailyBriefFactEnsure`）、
  `products/market-intelligence/agent-capabilities/readHandlers.ts`（`dailyBriefingEnabledFromProfiles` 注入源声明）、对应产品测试自行注入。
  产品侧端口实现（`products/market-intelligence/application/providerRegistry`、`sourceJobRegistration`、`sourceCatalog`、
  `store/workLogWritePoints`、`service/intelligence/public-query/publicQueryService`、`store/marketAnalysisRepository`，
  以及 `capabilities/intelligence/news-sentiment/newsSentimentQuery`）随各自归属批次迁走或留平台。
- 配套测试全部归能力包：`capabilities/briefing/service/` 含 `dailyBriefFactEnsureCache`、`dailyBriefingMacroBackfill`、
  `dailyBriefingMacroValueLookup`、`dailyBriefingMacroWebSource`、`dailyBriefingRenderLocalize`、`dailyBriefFactEnsure`、
  `dailyBriefingAsOfData`、`dailyBriefingCalendarCatchUp`、`dailyBriefingSource`、`dailyBriefingSourceIssues`、`dailyBriefingDocument`、
  `dailyBriefingNewsItem`、`dailyBriefingService`、`dailyBriefMarketReading`、`dailyBriefingCatchUpFailureReachable`、`dailyBriefingNotifier`、
  `dailyBriefingPublishToPhone`、`dailyBriefingPushSessionLine`、`dailyBriefingReadyTitleBadge`、`dailyBriefFactEnsureStartup`、
  `dailyBriefingCadence`、`dailyBriefingDocumentIdentity`、`dailyBriefingUnmappedObservationBoundary` 等；另有
  `registerDailyBriefingIpc`、`registerDailyBriefingPeriodIpc` 在 `ipc/`，`registerDailyBriefingJob`、`dailyBriefingSchedules.runtime` 在 `jobs/`
  （改引本包 `DAILY_BRIEFING_JOB`），`dailyBriefBackfill` 在 `read/`。原依赖产品装配的测试改引
  `@capabilities/data-sources`（源注册表/源目录/源静默判定/`sourceJobIds`）、本包通知事件与文案表、`BRIEFING_BADGE`；
  产品签署表仍由 `products/market-intelligence/contracts/notificationApprovals.signedTable.test.ts` 钉住。
  另迁移的契约测试在 `contracts/analysis/`：`analysisFailureReasons`、`analysisTriggerOrigin`、`analysisProfileTexts`、`analysisProfiles`；
  `webSearchHooks.ts`（`WebSearchProductHooks` / `macroWebReadFromHooks`）已从产品 service 迁入本包 service；`analysisRecordReader` 的行为测试归平台 `platform/ai/analysis-run/store/`。
- 产品 `service/intelligence/ipc/registerDailyBriefing*.ts` 已删；`service/bootstrap.ts` 直接引用 `@capabilities/briefing` 的注册入口（到期随 C4/B4 收口）。
- 旧 AI 分析时间轴整组（`hallBriefingRow`、`hallBriefingMerge` 及其页面测试）已于 2026-12-21 随旧时间轴 UI 删除；
  产品侧只剩 `desktop/shared/ipc/marketAnalysisBriefingSanitizer.ts`（旧摘要形状校验，到期：旧校验器收口时同删）；
  产品 `desktop/pages/briefing-poster/` 已删，海报窗走本包 manifest `windowEntries` 的全局 id `briefing.briefing-poster`（生成物 `capabilityWindowLoaders` 由注册表主人重生成）。
- 产品旧 `jobs/intelligenceJobIds.ts` 的调用方已由殿开发改直引能力入口，本包不再断言该文件存在（由殿开发删除）；
  产品 `jobs/dataChangedJobMap.ts` 仍登记 `'market-intelligence.dailyBriefing' → NONE`（产品作业影响面表，随产品作业表收口）。
- `macro-calendar/macroCalendarBriefingCatchUp.test.ts` 属 event-watch 日历补采旧壳测试，不计 briefing 实现。
- 旧契约/UI 转发壳（`products/market-intelligence/contracts/dailyBriefing*` 等、`desktop/pages/intelligence/*briefing*`）：指能力包公开入口，C8/C9 删壳。
- 产品 `store/workLog*`、`desktop/shared/i18n/productText.ts`、`product.manifest.ts`、`service/bootstrap.ts`、`service/intelligence/intelligenceModule*.ts`：共享文件仍由殿开发唯一写；产品 `productText` 中日报设置同句副本按 S9 由文案表 owner 清理，旧设置抽屉入口待 S10。
- 同值文案双份（界面设计 W5 复签登记）：`i18n/briefingUiText.ts` 与产品 `desktop/shared/i18n/productText.ts` 的
  `dailyBriefingGeneratedBanner` / `analysisWorkspace.conclusionDirection` / `policyPath` / `triggerOrigin.zodiac.dailyBriefing`
  逐值同值；`i18n/briefingNotificationCopy.ts` 与产品 `desktop/shared/i18n/text/notifications.ts` 的三条日报通知
  （failure / ready / timezone invalid）及「打开日报」动作逐值同值。产品副本待文案表 owner 按 S9 清理；
  到期条件：S9 删产品副本后只保留能力包一份（或在此之前补产品侧逐值比对守卫）。
- 生成物 `capabilities/generated/capabilityRegistry.ts` / `capabilitySettingsLoaders.ts` 由注册表主人统一重生成提交，本线 manifest 未再改。
- **§4.1.19 ① 读口拆分（briefing 侧）**：产品 `public-query/publicQueryService.ts` 里已没有归 briefing 的查询；唯一相关的
  `queryMacroHistoryAsOf` / `setMacroHistoryAsOfQuery` 的实现 helper `createMacroHistoryAsOfQuery` 与
  `MacroHistoryAsOf*` 类型早在能力公开入口导出（`read/macroHistoryAsOf.ts`），该读口方法按「宏观/政策 →
  macro-research」归 macro-research 的 `macroReadPort`。briefing 不重复声明第二个读口，产品侧删该方法随 public-query 收口。
  同一轮把纯形状 `MarketAnalysisSourceAccess`（每个源的分析访问行）补进本包分析契约，供各能力的来源访问行引用。
- **runtime.configure 自建自注册（2026-12-22，§4.1.20.6）**：`configureBriefingRuntime(ports)` 已按统一 `CapabilityRuntimePorts`
  在能力内建全部日报服务并自注册 IPC/作业（见上）；`briefingReadPorts` 提供 `queryMacroHistoryAsOf` 与
  `installBriefBackfill`（market-watch 经 `ports.readPorts.get('briefing')` 取）。**旧路径收口核对（2026-12-22）**：briefing 已进 `platformCapabilities`；产品 `bootstrap.ts` 的 `registerDailyBriefingIpc` 调用已删，`intelligenceModule.ts` 原约 240 行日报装配已删。
  能力包的 `ipc/registerDailyBriefingIpc.ts`、`ipc/registerDailyBriefingPeriodIpc.ts`、`contracts/briefingIpcMethods.ts` 与两套 IPC 用例是**统一路径**的注册实现与守卫（`configureBriefingRuntime` 调 `registerDailyBriefingIpc`、经 `ports.ipc.register` 注册），不是旧路径，保留。
  产品侧只剩两处待殿开发摘掉：① `service/bootstrap.ts:26` 的 `installBriefMarketBackfill` import 与 `:260` 的 `wireCrossAsset({ … installBriefBackfill: installBriefMarketBackfill … })`——待 market-watch 切 `platformCapabilities` 后删（market-watch 统一入口已从 `ports.readPorts.get('briefing').installBriefBackfill` 取）；② `service/intelligence/intelligenceModule.ts` 的只读 `dailyBriefingAiSettings` 残留（import 44-48 行、type 151 行、创建 296-302 行、module 字段 358 行）——全仓已无消费者，可删。
  尚未进统一读口、当前按「缺读口＝显式缺口」处理的字段：event-watch 的 `queryMacroEconomicCalendarMonth`/
  `queryMarketCalendarFreshness`/`readUsEquityTradingDayClosures`/`calendarCommands.refreshNow`（现有读口只有月读）；
  macro-research 的同步 `policyPathQuery`（现有只有异步 `queryPolicyPath`）；AR 仓库扩展面上的 `workLogWrites` 与
  `listTimeline`/`listPredictions`（`ports.analysisRepository` 基础类型未声明，运行期由产品仓库对象提供，缺则记一条警告不丢装配）。
  data-sources 的源档案/凭据/运行时状态在能力内按 `dataDir` 同文件自建读取。
- 生成物已由注册表主人重生成：`capabilityRegistry.ts`（briefing version 7）、`capabilityReadPorts.ts`（briefing 读口）、
  `capabilityAssembly.ts`（briefing `reads` 与 16 条 `ipcChannels`）。

维护者：殿开发；归属口径：观潮项目总架构师。
