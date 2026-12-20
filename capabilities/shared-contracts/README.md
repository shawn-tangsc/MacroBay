# shared-contracts（跨能力共享契约）

只放**纯形状与纯函数**：类型、闭集字符串、策略常量、判定函数。不是能力包：没有 manifest（构建期注册表扫描按
无 manifest 跳过），不占十二格，没有运行时入口之外的服务。跨根引用只经 `index.ts`，包内文件按相对路径引用。
公开入口：`capabilities/shared-contracts/index.ts`（同时是 `@capabilities/shared-contracts` 别名）。

## 管什么 / 不管什么

- **管**：多个能力包/产品共同依赖、但又不属于任何单一能力的产品口径的**形状与纯判据**——信号读写与原因域、
  分析会话档位参数化形状、事件板类型、场次闭集与触发键、格读数决策、多轮分析的六段闭集、显著变化的身份键/窗口。
- **不管**：
  - 服务类形状：Store、带方法的读写口、带副作用的 view（账本行、运行状态、IPC 客户端）；
  - 任何 `node:` / SQLite / IPC / React / antd 依赖；
  - 产品概念：产品 id、产品名、菜单与路由；
  - 单个能力的专属口径（例如模块闭集、看板板位映射、信号触发规则、分析 prompt 与展示句）——这些留在各自能力包或产品。

## 目录与关键文件

| 文件 | 内容 | 关键导出 |
|---|---|---|
| `index.ts` | 公开入口，只做转出与少量类型导出；包内文件互相用相对路径 | 全部共享类型/函数/常量（下面各文件） |
| `moduleSignal.ts` | 模块信号的纯形状与纯函数：契约版本、severity/readiness 闭集、规范 UTC 毫秒串与 rule id 校验、去重桶/触发键、时间与覆盖数校验、上限常量 | `moduleSignalContract`、`ModuleSignal`、`SignalWindow`、`signalWindow` 等 |
| `moduleSignalRead.ts` | 一次信号读的两种结果（信号成功 / 读失败），失败码闭集让「读失败」不冒充「没有信号」：`query-failed`、`invalid-as-of`、`contract-invalid` | `SignalWithWindow`、`ModuleSignalReadFailureCode` 等 |
| `moduleSignalQuery.ts` | 看板读口与「按规则窗口配对」的共享形状；不含任何规则口径（原在产品 `signals/moduleSignalQuery.ts` 上移，产品侧再导出） | `ModuleSignalQuery`、窗口配对相关类型/函数 |
| `signalAnalysisBadge.ts` | 「这条信号的分析到哪一步」的最小视图与判别式原因域映射：只带状态与原因码，不含服务型字段；原因码不上屏，由渲染层查表（句子由消费侧/能力自己的 i18n 提供） | `SignalAnalysisBadge`、`SignalAnalysisReasonDomain`、`signalAnalysisBadgePolicy`、`toSignalAnalysisBadge`、`SIGNAL_ANALYSIS_STOP_REASONS`、`SIGNAL_ANALYSIS_UNRECORDED_REASON` |
| `signalAnalysisView.ts` | 牌子上展示的分析状态字段：读者关掉自动分析（读设置）与账本分析状态分开；只取该 `changeHash` 最新一行，不回退 | `SignalAnalysisStateView` 等 |
| `cellReadDecision.ts` | 一格读数为什么读/不读的判别式联合：`read`、`not-enabled`、`source-disabled`、`source-unknown`；不压成布尔 | `CellReadDecision` |
| `analysisSessionProfile.ts` | 多轮问答按档位参数化的共享形状：问题、每问读数白名单、四段归属、档位配置；各能力只放自己的配置不复制形状 | `SessionOpenQuestionId`、`SessionOpenQuestion`、`SessionOpenQuestionSet`、`AnalysisSessionProfile` 等 |
| `dragonSections.ts` | 结构化记录的六段闭集（`surprise`/`structure`/`marginal`/`pricing`/`transmission`/`invalidation`）；顺序由角色配置给，不写进殿 | `dragonSectionKeys`、`DragonSectionKey` |
| `sessionSlots.ts` | 三个开盘场次的闭集与触发键形状 `schedule.<slot>.open`；几点开/覆盖窗/补跑属于定时盘口能力自己的节奏 | `analysisSessionSlots`、`AnalysisSessionSlot`、`triggerKeyForSlot`、`slotForTriggerKey` |
| `eventGroup.ts` | 事件板类型闭集（分析事件分组与模块板位共用） | `EventGroupType` |
| `significanceChange.ts` | 显著变化比对的纯身份件：身份键拼装、首次见到高影响发布的窗口；`diffSignificance` 等分析口径仍留产品 | `PreviousFactKey`、`firstSeenReleaseWindowMs`、`semanticKeyOf` |
| `crossAssetContract.ts` | 跨资产窗口/资产/宏观代理闭集、IPC 方法名与网格步长唯一推导（market-watch 契约与渲染、event-watch 日历卡片反应共用） | `crossAssetContractPolicy`、`crossAssetMethods`、`crossAssetCurveStrideMs`、`CrossAssetRange`/`CrossAssetId`/`CrossAssetMacroProxyId` |
| `crossAssetEventLine.ts` | 图上一条事件线的纯形状（market-watch 画线、event-watch 日历页选记录对象共用；不含合并/去重/绘制口径） | `CrossAssetEventLineSource`、`CrossAssetEventLineEvent`、`CrossAssetEventLine` |
| `notionalFormat.ts` | 看板金额统一格式化（derivatives 与 event-watch 共用，避免 event-watch 引 derivatives） | `formatDashboardNotional` |
| `analysisDomainObservation.ts` | 公共只读语义：查询状态闭集、分析域闭集、单域观测与合并/兜底（briefing 契约与各能力/产品域投影共用） | `MARKET_ANALYSIS_QUERY_STATES`、`MarketAnalysisQueryState`、`AnalysisDomain`、`MarketAnalysisDomainObservation`、`observation`、`mergeDomainObservation`、`safeProject` |
| `analysisFact.ts` | 不绑定产品域的分析事实构造器（domain 参数化，全仓唯一实现） | `fact` |
| `safeQuery.ts` | 只读查询的安全包装：读失败收敛为 `undefined` | `safeQuery` |
| `asOfVisibility.ts` | 公共只读「截至」语义：可见性判据、时间窗归一化与上限裁剪；ISO 时刻判据转出平台 `isoTimeOrder`，caveat 词表由调用方注入（不内置能力词表） | `compareIsoTime`、`isVisibleAsOf`、`isValidIsoTime`、`normalizeTimeWindow`、`normalizeMaxItems`、`isWithinEventTimeWindow`、`VISIBLE_AT`、`TimeBoundQueryInput`、`TimeWindowCaveatCodes`、`NormalizedTimeWindow` |
| `evidenceSnapshotBuilder.ts` | 公共只读「证据组装」：按 `asOf` 可见性组装证据引用与摘录；读口契约版本号与摘录哈希由调用方注入（不引 `node:crypto`，保持渲染层可引） | `buildEvidenceRef`、`buildEvidenceExcerpt`、`EvidenceRefInput`、`EvidenceExcerptInput` |
| `analysisSessionProfile.test.ts` | 档位形状守卫 | — |
| `signalAnalysisBadge.test.ts` | 徽章状态/原因域与闭集守卫 | — |

## 允许

- 纯类型与**判别式联合**（如 `SignalAnalysisBadge`：`reasonDomain` 与 `reason` 绑在同一支上，不许脱钩；
  `CellReadDecision` 按 `kind` 分开说话）；
- **闭集字符串**（枚举数据维度：失败码、原因域、状态词、场次、六段），值必须对应一张真实存在的表或一段真实判定；
- 纯函数与策略常量（`moduleSignalReadPolicy`、`isSignalWindow`、`signalAnalysisBadgePolicy`）；
- 契约版本与上限常量（`moduleSignalContract`）。

## 不允许

- 服务类形状：Store、带方法的读写口、带副作用的 view（账本行、运行状态、IPC 客户端）；
- 任何 `node:` / SQLite / IPC / React / antd 依赖；
- 产品概念：产品 id、产品名、菜单与路由；
- 把产品专属闭集/可视化句子/原因码文案搬进来（文案与查表留在产品/能力自己的 i18n）。

## 判据与守卫

- 删掉 `products/` 与 `apps/` 之后本目录仍能编译；`Store` 字样 0 命中；新增的原因域值必须写明它对应的表名，
  没有表就不加值。
- 能力层守卫：G1/G2/G3/G5 扫 `capabilities/**` 时同样覆盖本目录——不得 import 产品/壳/产品 id，不得直连网络；
  纯契约无 node/React/antd 依赖；跨根只经 `index.ts`。
- 新增共享形状前先问：它是否只被一个能力/产品使用？是就留在原处；只有两个及以上消费方确实共用同一份口径，
  才上移到本目录，并同步在消费方改 import、在 `index.ts` 转出。

## 已知的「一个域两张表」

`SignalAnalysisReasonDomain` 的 `decision-ledger` 对应**两张表、按顺序查**：

1. `pages.intelligence.portal.dashboard.signalAnalysis.boardReasons`（**只有两个**牌子常量：
   `signal-low-marker-only`、`signal-readiness-unavailable`——它们根本不写账本，账本表里也没有）；
2. `pages.intelligence.portal.analysisTimeline.triggerStatus.reasons`（账本判定原因）。

顺序是行为的一部分（先①后②），**不算第四域**；两表不许出现同名键（一个码一份文案，否则牌子先查会悄悄换句）。
其余两域各一张表：`analysis-run` → `pages.intelligence.portal.analysisTimeline.failureReasons`，
`analysis-stop` → `pages.intelligence.portal.dashboard.signalAnalysis.stoppedReasons`（四个码）。
新增域必须同时写清表名，没有表就不加值。

## 边界与到期条件

- 纯契约目录，没有运行时/外部服务生命周期；**到期条件**是某份形状被证明只服务单个能力或产品：届时随该消费方
  撤回其包内/产品内，不放这里做「以后再搬」的暂存区。
- 产品侧对某些上移文件的再导出（如信号读口/会话档位）是过渡转发：当所有消费方直接改引
  `@capabilities/shared-contracts` 后，产品侧转发壳即可删除；不得在这里保留产品口径副本。
- 维护者：殿开发（共享契约）；口径/边界归观潮项目总架构师，设计见
  `docs-private/02-architecture/capability-layer-design-2026-12-17.md`。
