# data-sources（数据源站点底座）

**不是十二能力包之一**，但自 2026-12-21（§4.1.20.1）起有一份 `kind: 'common'` 的
`capability.manifest.ts`：不占十二格、没有 lead 智能体、不进能力注册表/殿/设置模块；
它只声明静态作业、通知事件与 `runtime.configure`（`configureDataSourcesRuntime(ports)`），
供平台自动装配读取。能力与产品仍只经本目录公开入口调用。

## 管什么 / 不管什么

- **管站点级**（同一个网站 / 供应商，如 Binance、FRED、0xRouter、Narwhal、[secret]、BEA、Fed、Alternative.me、
  Deribit）：
  - 站点登记与目录（`providerSites`、`providerLinks`、`providerRegistryTypes`）；
  - 凭据引用、校验、连接测试与凭据探测失败码；
  - 按源共享的限速/并发/退避（`sourceRequestGovernance`）、源级健康、新鲜度与停止采集原因；
  - 源 profile（采集预设等）、runtime config、采集运行记录（`syncRun*`）、原始报文与内容寻址存储、保留期；
  - 「设置 → 数据源」的**站点级**配置页：来源树、站点详情、启用/停用、测试连接、健康、运行日志。
- **不管源项级**：某个站点上的某一个接口 / 数据系列（日历 feed、宏观序列、ETF 净流、新闻源项、市场行情源项等）
  的内容口径、解析器归属、选择与频率配置，归服务它的**能力包**，由能力包 manifest 的 `sources` 声明；
  同一 `(source, endpoint)` 只有一个 owner。源项配置界面在这些能力包顶层 `settings/`，设置抽屉壳在
  `capabilities/settings-hub/`；本目录不保留它们的实现副本。

## 公开入口

| 入口 | 给谁 | 规矩 |
|---|---|---|
| `index.ts`（运行时） | 主进程、服务、其他能力、产品 | 只导出 `.ts` 契约/服务/存储/纯函数；**不得静态导出 `.tsx` / CSS / `./ui/*`**（G12） |
| `@capabilities/data-sources/ui`（`ui/index.ts`） | **只有渲染层** | 站点配置页组件与共享展示件；主进程不得 import（G12）；不得反向 import 能力包（G11） |
| `browser.ts`（`@capabilities/data-sources/browser`） | 渲染层/主进程共用的纯值面 | 浏览器安全的纯函数、常量、纯数据表；与运行时同一实现、不含 node-only 模块 |

- **G13**：渲染层对 `@capabilities/data-sources` 的非 type value import 即红（必须走 `ui` 或 `browser`，或 `import type`）。
- **G3**：跨根只经 `index.ts`（`ui/`/`browser.ts` 是本包显式允许的另外两个入口）；能力包用 data-sources 只能
  从这些公开入口取，不深引内部文件。

### 运行时配置入口（`configureDataSourcesRuntime`）

`index.ts` 导出 `configureDataSourcesRuntime(ports)`（manifest `runtime.configure` 指向）；平台自动装配启动时
调一次，接住原产品薄装配的七件事：注入生成的源注册表数据（`configureSourceRegistry`）、装配站点/源项注册表
（`createConfiguredProviderRegistry`）、构造目录/来源读口（`createSourceRegistryReaders`）、构造投影输入
（`buildSourceProjectionInput`，日历官方 feeds 端口可选注入）、注册通用服务默认读口（`configureSourceServices`）、
执行注入的端口绑定（原 `dataSourcePortBindings` 的解析器/配置解析器）、保存源→作业归属表
（原 `sourceJobRegistration`）并提供 `sourceJobIds`/`projectJobRegistration`。

- 产品 id、生成的源注册表数据、日历官方 feeds 端口、端口绑定与作业归属表都由 `ports` 显式传入；
  本包不写死产品 id、不 import 产品、不 import 生成物，也不反向 import 其他能力包（G11）。
- `dataSourcesRuntime()` 取当前运行时；未配置时抛 `data-sources: runtime-not-configured`；
  `configureDataSourcesRuntime(undefined)` 只供用例清理。

## 目录与关键文件

```text
capabilities/data-sources/
├── index.ts                  # 运行时公开入口（契约/服务/存储/纯函数）
├── browser.ts                # 浏览器安全纯值入口
├── contracts/                # 公共端口与运行记录形状
├── schema/                   # 源/记录/层/翻译/安全视图等类型与闭集
├── adapters/                 # 通用采集器与 parser 注册表、fixtures
├── application/              # 站点级服务与纯逻辑；configView/ 为配置页展示纯件
├── audit/                    # 同步审计存储/录制与运行日志投影
├── ipc/                      # 运行日志 IPC 注册
├── storage/                  # 内容寻址报文存储
├── store/                    # 凭据/运行态/翻译/原始记录落盘实现
├── retention/                # 保留期策略与目标
└── ui/                       # 站点级配置页 UI + 供能力 settings 复用的通用展示件
```

### `index.ts` 与 `browser.ts`

- `index.ts` 按职责分组转出（不写成第二实现）：
  - 站点/提供方目录与政策：`providerSites`、`providerLinks`、`providerRegistryTypes`、`narwhalSourcePolicy`、
    `zeroXRouterSourcePolicy`、`sourceRetirementPolicy`、`sourceRegistryConsistency`、`sourceRegistryPorts`；
  - 源 profile / runtime config / 校验：`sourceProfileStore`、`sourceProfileGuards`、`defaultSourceProfiles`、
    `sourceRuntimeConfig`、`sourceConfigParserRegistry`、`sourceCapabilities`、`runtimeFingerprint`、
    `sourceStartupRecoveryPolicies`、`keylessSourceDefaultsMigration`、`sourceRequestGovernance`、
    `zeroXRouterConnectionProbe`；
  - 采集与适配：`sourceCollectionRun`、`rssPollerAdapter`、`htmlPagePollerAdapter`、`restApiPollerAdapter`、
    `statuspagePollerAdapter`、`metricRestApiAdapter`、`metricSourceParserRegistry`、`resolveMetricFetchTargets`、
    `intelligenceHttpClient` / `intelligenceHttpFetch`、`binanceAnnouncementsParser`、`okxAnnouncementsParser`、
    `githubReleasesParser`、`extractBaseAsset`；
  - 记录/归档/翻译/状态：`rawRecordStore`、`rawRecordStorage`、`rawRecordPayloadExternalization`、
    `intelligenceArchiveService`、`intelligenceCredentialStore`、`intelligenceRuntimeState*`、
    `intelligenceTranslation*`（缓存/模型/提示词/失败归并/服务）、`contentAddressedPayloads`、
    `barRetentionPolicy`/`rawRecordRetentionPolicy`、`eventTypeNormalizer`、`publishedAtNormalizer`、
    `normalizeRecordParsing`、`revisionResolver`、`sourceStaleness`、`cellEnabledStore`；
  - 同步审计与运行日志：`createSyncAuditStore`/`withSyncAudit`/`projectSyncRun*`/`registerSyncRunIpc`；
  - 配置/投影纯件：`sourceProjection`、`pipelineHealth`、`sourceViewTypes`、`sourceProjectionInput`、
    `configView/*`（`connectionFailureSentence`、`intelligenceCredentialResultPolicy`、`providerDetailContract`、
    `providerSwitchBlock`、`sourceHealthTone`、`staleReasonLines`、`sourceCadence`、`collectionPolicyLabels`）；
  - 类型/契约：`contracts/syncRunRecords`、`contracts/sourcesUiPorts`、`contracts/intelligenceTranslationFailure`、
    `schema/*`（源、层、记录、指标事件、翻译、源安全视图、凭据探测码）。
- `browser.ts`：只转出纯值/纯函数，供渲染层 value import；当前含 `syncRunRecords`、`sourceProjection` 的视图与
  健康判定、`configView/*` 的纯件、`providerSites`、`providerLinks`、`narwhalSourcePolicy`、`zeroXRouterSourcePolicy`。
  往这里加东西前先确认传递闭包没有 `node:*`/React/antd（守卫检查）。

### `contracts/`

- `sourcesUiPorts.ts`：数据源配置界面的注入端口类型。
  - `SourcesUiSiteRuntime`（S9 后产品挂载面使用的**站点级**端口）：`resolveText`、`clients`
    （`intelligenceSources`、`syncRun`）、`sourceControl`、`calendar.feedOf`、`market.dashboardTabModules`、
    `sourceRows`、`navigation`、`components.sourceRowAction?`。
  - `SourcesUiRuntime`（完整端口，仅给能力包 `settings/` 复用共享展示件）：在站点端口基础上带源项级
    `clients`（含 `coreIndicatorSourcePrefs`、`macroEconomicCalendar`）、完整 `calendar`（指标分组/目录/偏好键/
    代理映射）、`market`（`collectJobPrefix`、`modulesForBusiness`、`sourceCountForBusiness`、`cellIdOf`、
    `cellEnabledOrDefault`、`officialCoverage`）与 `components.ProcessingEntryRow`。
  - 各组件/端口形状（`IntelligenceSourcesClientPort`、`CoreIndicatorSourcePrefsClientPort`、
    `MacroEconomicCalendarUiClientPort`、`SyncRunClientPort`、`SourceControlPort`、`SourceCadenceReadout` 等）。
- `syncRunRecords.ts`：运行日志记录/查询/汇总/窗口/上限的形状与纯函数（`SYNC_RUN_*` 常量）。
- `intelligenceTranslationFailure.ts`：翻译失败码闭集、批量失败归并/原因分布/自动关闭判定。

### `schema/`

- `intelligenceSource.ts`、`intelligenceLayer.ts`：源与采集层/来源范围的登记形状；
- `intelligenceRecord.ts`、`intelligenceMetricEvent.ts`、`intelligenceTranslation.ts`：原始记录、指标事件、翻译记录
  与安全视图形状/闭集；
- `intelligenceSourcesContracts.ts`：设置视图/详情/安全化视图/连接测试/保存结果/IPC 方法等对外契约与纯函数；
- `credentialProbeFailureCode.ts`：凭据探测失败码闭集；
- `intelligenceRelevanceScope.ts`：相关性范围闭集/形状。

### `adapters/`

- 通用采集器：`rssPoller.ts`、`htmlPagePoller.ts`、`restApiPoller.ts`、`statuspagePoller.ts`、
  `metricRestApiAdapter.ts`、`sourceAdapter.ts`；
- parser 注册与纯工具：`metricSourceParserRegistry.ts`（能力/产品注册 parser）、`resolveMetricFetchTargets.ts`
  （注册解析器/取数目标）、`metricParsers/extractBaseAsset.ts`（基础资产提取，持仓/行情共用）、
  `binanceAnnouncementsParser.ts`、`okxAnnouncementsParser.ts`、`githubReleasesParser.ts`；
- HTTP/取文：`intelligenceHttpClient.ts`、`intelligenceHttpFetch.ts`（走平台网络策略/代理，不在能力层直连外网）；
- `fixtures/`：对应 parser 的静态夹具，测试/回放共用；不得放进运行时必需数据。

### `application/`

站点级服务与纯逻辑（`configView/` 另述）：

- 源登记/投影/一致性：`providerSites.ts`、`providerLinks.ts`、`providerRegistryTypes.ts`、
  `sourceRegistryPorts.ts`、`sourceRegistryConsistency.ts`、`sourceProjection.ts`、`sourceProjectionInput.ts`、
  `sourceViewTypes.ts`、`pipelineHealth.ts`、`sourceDisplayNames.ts`、`sourceRetirementPolicy.ts`、
  `v2RequiredSources.ts`、`monitoringScope.ts`、`clusterKeys.ts`；
- profile/配置/运行时：`sourceProfileStore.ts`、`defaultSourceProfiles.ts`、`sourceProfileGuards.ts`、
  `sourceRuntimeConfig.ts`、`sourceConfigParserRegistry.ts`、`runtimeFingerprint.ts`、
  `keylessSourceDefaultsMigration.ts`、`sourceStartupRecoveryPolicies.ts`、`revisionResolver.ts`；
- 源开关回调链：`sourceToggleChain.ts` — `chainSourceToggle` 把同一 `sourceId` 的多条启用回调按
  登记顺序串起来（偏斜排期与日历开关缓存共用），避免后登记的覆盖先登记的；`index.ts` 导出；
- 请求治理/健康：`sourceRequestGovernance.ts`（按源限额/并发/退避共享）、`sourceStaleness.ts`、
  `sourceHealthThresholdDebt.ts`、`zeroXRouterConnectionProbe.ts`、`zeroXRouterHttpTransport.ts`、
  `narwhalSourcePolicy.ts`、`zeroXRouterSourcePolicy.ts`、`sourceCapabilities.ts`；
- 采集/记录/归档：`sourceCollectionRun.ts`、`rawRecordStore.ts`、`rawRecordPayloadLayout.ts`、
  `rawRecordPayloadExternalization.ts`、`intelligenceArchiveService.ts`、`intelligenceSourceCheckpoint.ts`、
  `intelligencePipelineFixtureRecords.ts`、`cellEnabledStore.ts`、`intelligenceCredentialValidation.ts`；
- 归一化/翻译：`eventTypeNormalizer.ts`、`publishedAtNormalizer.ts`、`normalizeRecordParsing.ts`、
  `intelligenceTranslationHelpers.ts`、`intelligenceTranslationCache.ts`、`intelligenceTranslationModel.ts`、
  `intelligenceTranslationOutcome.ts`、`intelligenceTranslationPrompt.ts`、`intelligenceTranslationQueue.ts`、
  `intelligenceTranslationService.ts`（翻译服务本体：设置/状态/条目翻译/展示解析/清理预览；产品 id、
  源语言读口与文本净化经 deps 注入，管线只需 `listItems` / `listClusters` / `listRevisions` 三读口）；
- `application/configView/`：配置页与 `browser.ts`/`ui/` 共用的纯展示件——`collectionPolicyLabels.ts`、
  `connectionFailureSentence.ts`、`intelligenceCredentialResultPolicy.ts`、`providerDetailContract.ts`、
  `providerSwitchBlock.ts`、`sourceCadence.ts`、`sourceHealthTone.ts`、`staleReasonLines.ts`。

### `storage/`、`store/`、`retention/`

- `storage/contentAddressedPayloads.ts`：原始报文内容寻址（hash、读/写校验、payload 目录解析，写入前验字节）；
- `store/`：落盘实现——`intelligenceCredentialStore.ts`（凭据 JSON/内存存储与默认 ref）、
  `rawRecordStorage.ts`（原始记录快照/JSON 存储）、`intelligenceRuntimeStateStorage.ts` 与
  `intelligenceRuntimeStateHistoryStorage.ts`（运行态及历史）、`intelligenceTranslationStorage.ts`（翻译存储）、
  `legacyTableRetirement.ts`（旧表退役与对账）；
- `retention/`：`barRetention.ts`（行情 bar 保留期与截止）、`rawRecordRetention.ts`（原始记录保留目标/日志）、
  `retainedStore.ts`（可保留存储形状）、`marketHistoryRetentionJob.ts`（市场历史保留期执行与唯一每日作业注册）。

### `audit/` 与 `ipc/`

- `audit/syncAuditStore.ts`：同步审计落盘（`sync-audit.sqlite`，30 天滚动剪枝，写入只留摘要不存正文/凭据）；
- `audit/syncAuditRecorder.ts`：IPC 接缝上的审计包装（`withSyncAudit`，按方法登记动作/目标/结果/耗时，写审计失败不阻断原动作）；
- `audit/syncRunProjection.ts`：平台作业运行记录与同步审计行的投影（任务名/来源/动作/结论/分析单元），任务名与来源标签的字典在同一份；
- `audit/syncRunAggregation.ts`：平台日汇总行 → 运行日志汇总结果的纯投影；
- `ipc/registerSyncRunIpc.ts`：运行日志与汇总两个 IPC 方法（`intelligence.syncRuns.list` / `.aggregates`），只读平台运行记录与审计存储。
- `ipc/registerIntelligenceTranslationIpc.ts`：翻译 6 个 IPC 方法（`DATA_SOURCES_IPC_METHODS.translation*`），
  `productId` 由产品装配传入，服务实例经注入的模块端口取得。

### `ui/`（站点页 + 通用展示件）

唯一渲染层入口 `ui/index.ts`，只转出组件/纯件/样式，不做注册：

- 站点配置页：
  - `SourcesSettingsPanel.tsx`：挂载在设置抽屉/设置页的两栏容器；`SourcesUiProvider` + 加载/错误/空/就绪四态；
    只接受站点级字段（`pane="sources"`），不再有业务设置分支；
  - `SourcesSettingsPane.tsx`：左来源树 + 右单源详情（`SettingsSourceTree` + `SourceConfigSurface`）；保存失败提示与
    重试；`sourceRowAction` 插槽可选；
  - `SettingsSourceTree.tsx` / `filter/*`：来源树、六项来源筛选（全部/日历/看板/舆情/待接入/进阶）与源筛选组件；
  - `ProviderDetail.tsx`、`ProviderSourceRow.tsx`、`SourceConfigSurface.tsx`、`SourceRows.tsx`：站点详情、启用开关、
    凭据展示/保存/测试连接/立即运行、健康与采集策略行；
  - `SyncRunSection.tsx`、`SyncRunAggregates.tsx`、`SyncRunAnalysisCell.tsx`、`syncRunRowText.ts`：运行日志查询/
    汇总/分析单元/文案；
  - `NetworkProxyBanner.tsx`、`NoticeBanner.tsx`、`useProxyConfigured.ts`：代理与提示条；
  - `SourcesUiContext.tsx`：`SourcesUiProvider`（接受站点或完整运行时）、`useSourcesSiteUi()`（站点组件）、
    `useSourcesUi()`（能力设置共享展示件）；
  - `useIntelligenceSourcesSettings.ts`、`sourceWrites.ts`、`intelligenceSourceProfileEditor.ts`、
    `intelligenceSourceDisplay.ts`、`useSourceCadence.ts`、`useSourceRowTests.ts`、`events/settingsRevision.ts`、
    `sourcesText.ts`、`browserSafe.ts`：设置读写 hook、写路径、测试连接、保存失败重试、域信号等纯件；
  - 样式：`intelligence-sources.css`、`sync-run-section.css`、`frequencyReadout.css`、`filter/sourceFilterList.css`。
- **供能力包 `settings/` 复用的通用展示件**（留在 `data-sources/ui` 是有意的）：`BusinessSettingsContent.tsx`
  （业务内容区，能力设置传入自己的 runtime/文案/开关回调）、`cellGroupsOf` / `providerGroupsOf` /
  `otherBusinessGroups`、`BusinessCardFrequencyRow.tsx`、`cellRow.tsx`、`FrequencyReadout.tsx`。
  S9 已删除旧业务整屏 `BusinessSettingsView`、`CoreIndicatorsSourcesView` 与 0 消费者的 `SourceSpecificSection`；
  `data-sources/ui/index.ts` 不再导出它们。能力包设置页的自身实现不在这里存放。

## 边界与规矩

- **G11**：本目录**不得 import 任何能力包**，也不得持有源项目录副本（日历 feed 清单、指标目录等只在拥有它的能力/
  产品侧）；方向只能反过来：能力包 → `@capabilities/data-sources`；产品 → 两者。
- **G2 / G3**：不 import 产品代码、不出现产品 id 与产品词；产品身份、文案与页面挂载位留产品。跨根只经公开入口。
- **G12 / G13**：主进程不得 import `ui/`（或任一能力 `ui/`）；渲染层非 type value import 必须走 `ui` 或 `browser`；
  `ui/index.ts` 与 `browser.ts` 的传递闭包不得含 `node:*`（浏览器安全）。
- **站点级配置只有一处**：填 key、启用开关、测试连接、按源限额、健康、保留期、来源树/站点详情都在 `ui/`；
  源项级配置（业务格/日历源项/舆情源项/核心指标/内容处理等）归各能力包 `settings/`，不在这里新开入口。
- 同一站点下多个接口**共用一份**限额/并发/退避状态——源框架治理按站点/源共享，不在各能力重造计数器。
- 「源就绪」与「能力启用」是两件事，不合并成一个开关；写失败不伪装成功，读不到不写成空或 0。
- 不新建本地定时器/队列：采集调度走平台 `@jobs`；parser/config/fetch 目标经注册端口注入；外部请求走平台网络层。

## 现状、在途与到期条件（2026-12-19）

- **已收口**：
  - G11-1/2/4 与 S1–S8 的能力 `settings/` 迁移已落；
  - S9：`SourcesSettingsPane` 业务分支删除；`BusinessSettingsView` / `CoreIndicatorsSourcesView` /
    `SourceSpecificSection` 退出 `data-sources/ui`；产品 `sourcesUiRuntime` 只保留站点级段；
    `dashboardSourceModules` 收成看板模块表；来源树/详情/运行日志仍只读站点级运行时；
  - 旧产品抽屉的「数据源」屏仍挂 `SourcesSettingsPanel`（`pane="sources"`）；旧「采集与数据」屏随
    S9 删除旧业务组件后在旧抽屉里暂为空壳（S10 切 settings-hub 时连同旧抽屉/`settingsDrawer` 声明一起删）。
- **仍在外面的过渡件**：
  - `SourcesUiRuntime` 的完整形态只服务能力设置复用共享展示件；产品挂载面只用 `SourcesUiSiteRuntime`，
    不得把 item 级端口再接回产品；
  - 当前目录仍保留若干采集/解析/翻译/归档实现（`adapters/*`、`application/intelligenceTranslation*`、
    `rawRecordStore` 等）供现有公开入口消费；若后续确认某份实现只属单个能力，随该能力批次搬出，并在同笔提交从
    `index.ts`/`browser.ts`/`ui/index.ts` 的导出与守卫白名单同步移除，不留第二份副本。
  - 翻译服务与翻译 IPC 实现已在本目录；产品旧路径 `application/intelligenceTranslationService.ts` 与
    `ipc/registerIntelligenceTranslationIpc.ts` 只留薄装配壳（注入产品 id、源目录语言读口、文本净化与模块实例），
    到期随 A9/B4 删壳、调用方直引 `@capabilities/data-sources`。
- **到期条件**：① S10 落 settings-hub 后，删除产品旧抽屉及本目录 `SourcesSettingsPane`/`SourcesSettingsPanel` 的
  兼容挂载参数（若不再使用）；② 能力 `settings/` 不再复用某个通用展示件时，从 `ui/index.ts` 与该文件一起删；
  ③ 完整 `SourcesUiRuntime` 若无消费者，收窄或删除，不再作为「产品端口」保留。
- 维护者：殿开发；归属口径：观潮项目总架构师。设计依据：`docs-private/02-architecture/capability-layer-design-2026-12-17.md`
  §3.4.4 与 §11.5 S9；通用能力层规则见 `capabilities/README.md`。
