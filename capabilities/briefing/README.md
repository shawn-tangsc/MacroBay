# briefing（卯兔 · 日报社）

每日简报（日报）能力的归宿：日报的版次内容、AI 开关与设置、六行读数与结论的组织、生成与发布链路，
以及卯兔（`zodiac-rabbit`）的角色声明与技能。

## 管什么 / 不管什么

- **管**：日报域本体与它的契约/形状——日报 AI 设置（编辑开关、联网搜索授权、默认值与补丁归一化）、
  生成策略与期次契约、版次文档/读法/格式化/汇总、期次与设置持久化、日报设置屏（期次增删改 / 生成设置 / AI 设置）、
  日报生成与发布链路、jobs/记录、完整日报页面与文案、卯兔角色与技能。
- **不管**：源站目录、凭据、限额、源健康（`capabilities/data-sources`）；模型运行时、定时调度与通知
  基础设施（`platform`）；产品分析编排（分析结论/快照/推送判定留在产品，由产品经公开入口引用本包）；
  产品页面挂载/导航/菜单/路由与启用清单；产品文案总表；角色名册与 IPC/装配接线（C3/后续收口仍留产品）。

## 公开入口

| 入口 | 用途 | 规矩 |
|---|---|---|
| `index.ts` | 运行时（主进程/服务、其它能力、产品服务侧） | 导出契约、纯函数、能力声明与已搬 service 模块。**不导出 `.tsx`/CSS**，也不导出 `settings/`。 |
| `browser.ts` | 浏览器安全纯值入口（渲染层与主进程共用） | 只转出纯契约/纯函数/设置形状/两语文案；传递闭包无 `node:*`、react/antd、不引自己的 `index.ts`。产品旧契约转发壳指向这里。 |
| `ui/index.ts`（`@capabilities/briefing/ui`） | 渲染层组件 | 唯一组件入口；只转出 UI/设置组件与配套 hook，不导出到运行时入口。 |
| `capability.manifest.ts` | 构建期扫描的唯一声明 | 纯数据：id、版本、名称、agents、settings；不 import 实现、不读环境。 |

## 目录与关键文件

### 根文件

- `index.ts`：运行时公开入口。转出 `schema/`、`contracts/`、已搬 `service/`、`browser` 契约与包声明；
  不带 `.tsx`/CSS/settings；`dailyBriefing/browser` 入口由 G3 允许清单放行。
- `browser.ts`：纯值公开入口。转出全部日报纯契约、`schema/dailyBriefingAiSettings.ts` 的纯函数与后续迁入的纯文案；
  产品旧契约转发壳（`products/market-intelligence/contracts/dailyBriefing*` 等）指到这里，避免渲染层经壳拖入 node。
- `capability.manifest.ts`：`id: briefing`、`name: 日报社 / Daily briefing`、`dependsOn: []`、
  `agents`（卯兔 lead）、`settings: [{ id: 'daily-briefing', title: '日报设置', component: './settings/DailyBriefingSettingsPanel.tsx' }]`（无 `sources`；
  后续按层补 entrypoints / cards / surfaces / texts）。
- `README.md`：本文件。

### `agents/`

- `roles.ts`：卯兔（`zodiac-rabbit`）的身份行与 `briefingAgentDeclarations`，以及 `BRIEFING_RABBIT_AGENT_ID`。
  双轨期产品 `contracts/agentRoles.ts` 仍是运行时名册真源；漂移由产品 `briefingPackageManifest.test.ts` 逐项钉住，C3 后切注册表。

### `schema/`

- `dailyBriefingAiSettings.ts`：日报 AI 编辑开关/联网搜索授权/默认值与补丁归一化（`DailyBriefingAiSettings`、
  `DailyBriefingAiSettingsPatch`、`dailyBriefingAiSettingsPolicy`、`createDefaultDailyBriefingAiSettings`、
  `normalizeDailyBriefingAiSettings`、`applyDailyBriefingAiSettingsPatch`）。

### `contracts/`

日报域纯契约（全部无 node、无产品 import；产品同名旧路径为转发壳，C8/C9 删壳）：

- 根：`dailyBriefing.ts`（日报文档、读数行、列表/历史/尝试/运行结果等形状与 re-export）、
  `dailyBriefingPolicy.ts`（冻结策略数字/生成策略/生成时刻表/窗口/`DEFAULT_PERIOD_ID`）、
  `dailyBriefingLocale.ts`（`zh-CN`/`en-US` 闭集与守卫）、`dailyBriefingPeriod.ts`（期次、草稿、唯一性与默认期次）、
  `dailyBriefingDataGroups.ts`、`dailyBriefingFormat.ts`、`dailyBriefingGenerationWindow.ts`、
  `dailyBriefingMacroValueText.ts`、`dailyBriefingMarkdown.ts`、`dailyBriefingRowFigures.ts`、`dailyBriefingSession.ts`、
  `marketPulse.ts`（六行读数拼装策略/行模型）、`marketAnalysisReadableText.ts`（标识符读法/格式化）、
  `factSources.ts`（事实来源解析）、`latestPublishedAnalysis.ts`（最近已发布条目选择）、`moduleSignal.ts`（模块信号 id/策略）。
- `dailyBriefing/`：`readings.ts`（读法词表/文档 schema 与 policy 版本闭集）、`conclusion.ts`（结论/证据/反证/情景/生成阶段）、
  `guards.ts`（IPC 形状守卫与文档预算守卫）、`completeness.ts`（完整性/缺口措辞形状）、`periodId.ts`（期号唯一生成处）、
  `policies.ts`（转发 `../dailyBriefingPolicy`）。
- `analysis/`：从产品 `contracts/` 随依赖搬入的分析/工作记录纯形状：`marketAnalysisContracts.ts`（含正文/预测/方向/证据/运行/工作记录等类型与守卫）、
  `analysisKinds.ts`、`analystSharedWriting.ts`、`marketAnalysisWorkRecord.ts`、`marketAnalysisEvidenceContracts.ts`、
  `marketAnalysisRunContracts.ts`、`marketAnalysisCaveats.ts`、`marketAnalysisDragonWork.ts`、`newsInterpretationContracts.ts`、
  `newsAudience.ts`。产品旧路径均为转发壳指 `browser`。
- `analysisDirection.ts`：日报只需要的结论方向五值联合（与产品分析契约逐值一致，避免能力包 import 产品）。

### `i18n/`

- `briefingSettingsText.ts`：日报设置面自己的两语文案（期次/生成/AI/联网搜索/设置区块）与 `resolveBriefingSettingsText` 解析器、
  `briefingGenerationGridHint`；键空间 `briefingSettings.*`，未知键回空串。产品 `productText` 中的同句副本按 S9 由文案表 owner 清理。
- 后续层：整页日报文案（`dailyBriefingText`）、通知文案/事件身份迁入后在本目录续写。

### `settings/`

日报设置面（S8 已落；组件只经 `@capabilities/briefing/ui` 取，不进根 `index.ts`）：

- `DailyBriefingSettingsPanel.tsx`：日报设置屏本体（期次列表/增删改、生成设置、AI 编辑开关、补查/联网搜索、
  排期注册状态三态；`onState` 向宿主上报脏/保存/失败）。
- `BriefingPeriodDialog.tsx` / `BriefingPeriodList.tsx`：期次新增/编辑弹框、期次行列表与空/错/加载四态。
- `useDailyBriefingAiSettings.ts`：AI 开关读写与脏判据；`useBriefingSettingsFacts.ts`：页面侧读设置事实（webSearch、语言回退、重载计数）。
- `dailyBriefingSettingsClient.ts`：设置/期次读写客户端（`invokeRegisteredMethod` 查生成路由，不写产品 id）；
  `briefingSettingsScreen.css`：本屏样式（行骨架在屏根作用域内自足）。
- 就近用例：`DailyBriefingSettingsPanel.test.tsx`、`BriefingPeriodDialog.test.tsx`、`dailyBriefingSettingsClient.test.ts`。
- 旧设置抽屉入口**不切不删**：产品 `DashboardSettingsDrawer` 仍挂本屏（经 `@capabilities/briefing/ui`），S10 切 settings-hub 后删旧抽屉。

### `service/`

已搬入的纯逻辑 + 存储/设置持久化闭包（当前 59 个文件；产品同名旧路径为转发壳，C8 删壳）：

- 存储/持久化：`dailyBriefingStorageMigration.ts`（表版本迁移/备份/重试）、`dailyBriefingPeriodStore.ts`（期次表读写/校验）、
  `dailyBriefingPeriodDataMigration.ts`、`dailyBriefingPeriodSettingsReader.ts`、`dailyBriefingPeriodsSource.ts`（期次配置源）、
  `dailyBriefSessionLinks.ts`（会话链接表）、`briefingPosterStore.ts` / `briefingPosterFiles.ts`（海报表与文件）、
  `dailyBriefingAiSettingsStore.ts` / `dailyBriefingAiSettingsService.ts`（AI 设置落盘与服务）、
  `dailyBriefingSettingsService.ts`（设置读写服务）、`dailyBriefingLanguageSettingsService.ts`（语言设置服务）。
- 设置/期次纯逻辑：`dailyBriefingGenerationSettings.ts`、`dailyBriefingLanguageSettings.ts`、`dailyBriefingLanguageIdentifiers.ts`、
  `dailyBriefingPeriodDeletion.ts`、`dailyBriefingPeriodValidation.ts`。
- 生成/校验/读法辅助：`dailyBriefingConclusionValidation.ts`、`dailyBriefingConclusionMerge.ts`、`dailyBriefingConclusionWording.ts`、
  `dailyBriefingValidationGuards.ts`、`dailyBriefingValidationProse.ts`、`dailyBriefingProseChecks.ts`、`dailyBriefingProseLanguage.ts`、
  `dailyBriefingNumericFacts.ts`、`dailyBriefingFactDisplay.ts`、`dailyBriefingTradingDayFacts.ts`、`dailyBriefingTradingDayClosures.ts`、
  `dailyBriefingDataSelection.ts`、`dailyBriefingEditionSet.ts`、`dailyBriefingEditionSlot.ts`、`dailyBriefingPriorConclusions.ts`、
  `dailyBriefingWindow.ts` / `readerTimeZone.ts`（读者时区窗口）、`dailyBriefingGenerationTrace.ts`、`dailyBriefingEditorialState.ts`、
  `dailyBriefingAttemptState.ts`、`dailyBriefingAutoRetry.ts`、`dailyBriefingCatchUp.ts`、`dailyBriefingCalendarWindow.ts`、
  `dailyBriefingRailDates.ts`、`dailyBriefingReadOnlyOpen.ts`、`dailyBriefingRunCoalescer.ts`、`dailyBriefingSafeRead.ts`、
  `dailyBriefingSeries.ts`、`dailyBriefingTextScanner.ts`、`briefingDisplayValue.ts`、`briefingFirstTierEvents.ts`、
  `briefingHistoryWindows.ts`、`briefingMacroReleaseLifecycle.ts`、`briefingRefusalReasons.ts`、`dailyBriefAgentAllowedTools.ts`、
  `dailyBriefCoreFactPolicy.ts`、`dailyBriefCrossAssetGap.ts`、`dailyBriefEditorSessionNaming.ts`、`dailyBriefGracePolicy.ts`、
  `dailyBriefMarketReading.ts`、`dailyBriefReadinessGate.ts`、`dailyBriefWebEvidence.ts`。
- **仍在产品侧（后续层搬入）**：生成服务与文档构建（`dailyBriefingService.ts`、`dailyBriefingServiceContracts.ts`、`dailyBriefingDocument*.ts`、
  `dailyBriefingPrompt.ts`、`dailyBriefingValidation.ts`、`dailyBriefAgentTurn/Runner/DshRunner.ts`、`dailyBriefingPublish*.ts`、`dailyBriefingRegenerate.ts`、
  `dailyBriefingReads/History/ListHistory/ProgressReader.ts`、`dailyBriefingStore.ts`、`dailyBriefingAttemptJournal.ts`、`dailyBriefingStoredAttempt.ts` 等）；
  源读数适配（`dailyBriefingSource.ts`、`dailyBriefingReadingSources.ts`、`dailyBriefingSourceIssues.ts`、`dailyBriefingCalendarCatchUp.ts`、
  `dailyBriefingMarketAsOf.ts`、`dailyBriefingRenderLocalize.ts`、`dailyBriefingMacroBackfill.ts`、`dailyBriefingMacroValueLookup.ts`、
  `dailyBriefingMacroWebSource.ts`、`dailyBriefingNewsFallback.ts`）；产品接线/依赖（`dailyBriefFactEnsure*.ts`、`dailyBriefCoreFactPatch.ts`、
  `briefingPosterRuntime.ts`、`dailyBriefingJobs.ts`、`briefingPorts.ts`）与 `public-query/dailyBriefBackfill.ts` 及其 ETF/稳定币/宏观历史读 helper；
  这些在第三/四层按层搬入，留产品的只有产品分析编排/聚合/产品路由/挂载接线（到期：C 阶段或设计指定层）。

### `skills/`

- `daily-briefing/SKILL.md`：卯兔（生成者）技能：事实包输入、六块写法指路 `analystSharedWriting`、缺口三态、不拿昨天顶今天。
  产品 `agentSkills` 已指 `@capabilities/briefing/skills/daily-briefing`，产品不再留副本。
- `daily-brief-editor/SKILL.md`：日报 AI 编辑技能（候选选择/why/补查规则）；产品 `agentSkills` 已指
  `@capabilities/briefing/skills/daily-brief-editor`，产品不再留副本。

### `ui/`

- `index.ts`：渲染层公开入口；当前转出 `DailyBriefingSettingsPanel` 与 `useBriefingSettingsFacts`。
  第五层整页日报 UI 移入后在此目录按子目录放页面/分享卡/海报窗/推送/hooks/CSS/读口客户端，并由 `ui/index.ts` 统一转出。
- 产品侧当前保留页面挂载与导航（`products/market-intelligence/desktop/pages/intelligence/index.tsx` 等），
  到期：第五层完成后产品只留启用、挂载、导航。

## 产品侧仍留与到期条件（当前层）

- 旧契约转发壳（`products/market-intelligence/contracts/dailyBriefing*`、`marketAnalysisContracts.ts`、`marketPulse.ts`、
  `factSources.ts`、`latestPublishedAnalysis.ts`、`moduleSignal.ts`、`analysis/*`）：指 `@capabilities/briefing/browser`，C8/C9 删壳。
- 产品 `contracts/agentRoles.ts`、`service/intelligence/store/workLog*`、`desktop/shared/i18n/productText.ts`、
  `product.manifest.ts`、`service/bootstrap.ts`、`service/intelligence/intelligenceModule*.ts`：共享 7 文件，仍由殿开发唯一写；
  其中对日报的引用（角色/文案/挂载/IPC 装配）在 C3/S9/S10 收口时处理，本包不改这些文件。
- 设置旧抽屉入口：S10 切换 settings-hub 后由产品删除旧抽屉/7 屏；本包 `settings/` 已就绪。
- 产品 `productText` 中日报设置同句副本：S9 由文案表 owner 删除（本包已有自己的 `i18n/briefingSettingsText.ts`）。
- 产品页面挂载、看板排序、IPC 注册与 bootstrap 接线：保留到整包 UI/后续 C 阶段；产品→能力引用方向合法。

维护者：殿开发；归属口径：观潮项目总架构师。
