# platform/ai/analysis-run

分析运行的通用机制（无领域规则），A0 起从产品下移：

- `contracts/`：通用运行信封、证据/输出形状、失败原因、段落键表、摘要信封键与 `AnalysisCapabilityHooks`（能力钩子契约）。
- `run/`：运行生命周期、认领、活动/诊断、模型解析与闸门、失败明细、退避与重试、终止与通知钩子、`AnalysisHookRegistry`。
- `freeze/`：as-of、规范化哈希、冻结校验与原因码。
- `retention/`：分析结论、调用记录、触发台账、预测账本的保留期策略与截止时刻（纯常量与纯函数；各存储的清理实现由能力/产品装配调用，不在此处）。

## 边界

- 本目录**不 import** `@capabilities/**`、`@products/**` 或产品/能力代码；`run/lifecycle.ts` 与 `run/claim.ts` 只接收注入的钩子/回调。
- 能力专属字段（如 `fearGreedWork`、`dragonWork`、`newsInterpretation`、`fundsStory`、`sessionPlan`、`sessionTrace`）不进平台契约——由能力扩展字段或不透明 payload 承载。
- 能力分析通过 `AnalysisCapabilityHooks` 注册；平台注册表不内置能力清单，同一 trigger 命中多个定义即 fail-closed。

## 过渡态（到期 A9）

A0-3 已让产品适配器（`products/market-intelligence/service/intelligence/analysis/analysisOrchestrator.ts`）改为向 `createAnalysisRunEngine` 注入 `AnalysisRunDriver` 领域回调（运行生命周期/认领/车道/失败收尾/持久化壳都在平台），并由产品装配把当前 `market`/`news` 适配 hooks 真实注册进 `AnalysisHookRegistry`；产品侧只剩领域回调。该适配器**是过渡态**，必须在 **A9 收口前删干净**，产品最终只留展示/读投影与公共入口挂载（§4.1 最终守卫：产品 `service/intelligence/analysis/` 不存在、`service/**` 不出现 `analysisOrchestrator`/`analysisRun*`/`*Trigger*.ts`）。到期断言：`boundary.test.ts` 断言产品适配器仍走平台引擎并注册 hooks；A9 删除整个产品 `analysis/` 目录后此断言随之失效、由最终守卫改为 0。

## 能力钩子交付契约（第 2 类）

- **能力侧文件**：`capabilities/<name>/analysis/hooks.ts` 导出 `readonly AnalysisCapabilityHookContribution[]`（建议命名 `<camel>AnalysisHookContributions`）。每条贡献的身份是 `{ capabilityId, analysisKind, analysisId }`，槽位在 `slots` 里按 `AnalysisCapabilityHookSlots` 填写。
- **公开声明**：能力在 `capability.manifest.ts` 写 `analysis: { hooks: { module: './analysis/hooks.ts', export: '<导出名>' } }`，并在包公开入口 `index.ts` 转出该数组。生成器校验模块存在并生成 `capabilities/generated/capabilityAnalysisHooks.ts`（`capabilityAnalysisHookContributions`）。
- **平台不 import 能力/产品**：`AnalysisHookRegistry` 只接收完整 `AnalysisCapabilityHooks`。产品装配读生成物，用 `mergeAnalysisHookSlots(base, contribution)` 把同身份的槽位并入对应基础钩子后再 `register`；身份不一致直接拒绝。平台注册表不内置能力清单，也不读生成物。
- **第一批槽位**：`triggerKeys` / `readableNames` / `caveats` / `profiles` / `dialogue` / `agentRole`（exemplar：`capabilities/market-watch/analysis/hooks.ts`）；`contentChecks` / `selfReview` / `decideRun` / `contextMetrics` 随后按能力批次接；`buildPrompt` / `buildSnapshot` / `validateOutput` 仍是能力必须补齐的基础钩子。
- **槽位消费**：触发来源由 `registry.triggerOriginOf(input)` 按 `triggerKeys` 最长前缀解析（自定义 `triggerOrigin` 优先，冲突 fail-closed）；其余槽位由运行器/读侧在调用基础钩子时从合并后的钩子读取。

**到期项（2026-12-20 记录）**：能力 `readableNames` 当前尚未覆盖 `rule` / `value` 类目，`analysisConclusionPushTriggerCopy` 的产品绑定壳暂由产品表补规则名与值名（申猴 `8399c47a5` 记录）；后续各能力把 `rule` / `value` 词条补进各自 `hooks.readableNames` 后，删除产品临时表并加守卫。`AnalysisSelfReviewContext.invokeText` 已加入平台契约可选字段（寅虎 `2d93fdaf8` 已按本地交集使用，后续可直接读平台字段）。

### 第 3 批：基础钩子由能力提供

能力在同一个 `AnalysisCapabilityHookContribution` 里增加可选 `base`（类型 `AnalysisCapabilityHookBase`），提供：

- `matchTrigger(input)`：返回 `{ capabilityId, analysisKind, analysisId, profileId?, moduleId?, triggerEventKey? }`；不认领返回 `undefined`。
- `buildPrompt(input)`：返回 `AnalysisPromptSpec`（`promptVersion`、`outputSchemaVersion`、`sections`、可选 `systemRules` / `outputContract` / `readableNames` / `vocabulary`）。
- `buildSnapshot(input)`：经本能力公开读口组装并返回 `EvidenceSnapshot`；冻结、哈希、落库归平台。
- `validateOutput(input)`：返回 `AnalysisValidationVerdict`（结构/领域校验与证据引用规则）；不判发布闸门。
- 可选 `buildConclusion(input)`（`AnalysisConclusionHook`，含 `notification`、`triggerOriginCategory`）与 `buildWorkRecord(input)`（`AnalysisWorkRecordHook`），只产内容，发送/写库走平台公共 API。

装配规则：8 个能力的四方法交齐后，产品编排器用 `assembleAnalysisCapabilityHooks` 直接装配完整钩子；缺方法或同身份重复贡献 fail-closed，`triggerKeys` 等槽位随身份合并。能力测试与分步交付仍可使用 `selectAnalysisCapabilityHookBase` / `mergeAnalysisHookSlots`。所有 `base` 方法不得 import 产品代码（能力内只走本包与 `@platform` 公开入口）。

**当前过渡态（2026-12-20）**：产品 `analysisOrchestrator` 里的过渡基础钩子（产品兜底 `matchTrigger`/`buildPrompt`/`buildSnapshot`/`validateOutput`）与旧 canonical 身份表已删除，`AnalysisHookRegistry` 直接由 8 个能力的完整 `base` 装配（9 个贡献身份）；运行器尚未切到由 `base.buildPrompt`/`base.buildSnapshot`/`base.validateOutput` 驱动，运行期仍由产品 `AnalysisRunDriver` 执行。下一步按 §4.1.14：切运行器到能力 base 后删产品 `analysisModelPrompt`/`marketAnalysisLine`/`analysisLineRegistry` 兜底实现，最后 A9 删产品 `analysis/` 适配器。

### 能力运行时注入（`configure<Capability>Runtime`）

按 §4.1.14 裁定 C，`base.buildSnapshot(context)` 不经过平台端口或新的读口注册表：

- 能力只 import **本能力**与 `capability.manifest.ts.dependsOn` 中已声明依赖能力的公开入口（`index.ts` / `browser.ts`）；跨能力不得深引，依赖缺失由 `capabilityDependencyGuard` 判红。`shared-contracts` 是无依赖公共层，任何能力可引。`AnalysisRunContext` 保持 `run` / `now` / `timeZone` / `getLanguage` / `signal`，不新增领域读口字段。
- 每个能力在包公开入口导出唯一一个运行时注入缝：`configure<CapabilityCamel>Runtime(ports | undefined): void`（`ports` 由能力自己拥有，通常含 `now` / `idFactory` 与该能力 `buildSnapshot` 所需的读服务；`undefined` 只供用例清理）。不建立第二套端口注册表。
- **注入点**：产品/平台装配在启动时于运行时装配层调用每个能力的 `configure<Capability>Runtime` **一次**（当前市场线是 `registerMarketAnalysisRuntime` 创建运行时服务处，注入的读服务来自已装配的公共读口）；能力源码不得 import 产品，`buildSnapshot` 内不得读取产品服务或用户输入。
- 未配置时 `buildSnapshot` 必须抛具名错误 `analysis-read-runtime-unconfigured`，绝不返回空快照、空事实或默认值；不得把未配置静默降级成「确实没有」。
- 用例约定：测试在 `afterEach` 调用 `configure<Capability>Runtime(undefined)` 清理全局配置。
- 守卫/到期：`analysis-run/**` 不 import 能力/产品（已有边界夹具）；`capabilityDependencyGuard` 覆盖 `buildSnapshot` 的跨能力 import 与 `dependsOn`；产品装配中每个能力的 `configure<Capability>Runtime` 调用只出现一次（C3/C7 后运行时配置改由能力注册表/平台装配接管，到期断言为能力源码不 import 产品、产品只通过公开 `configure` 注入一次）。

**接线现状（2026-12-20 实测）**：产品装配经 `analysisCapabilityRuntimeWiring` 对已交 `buildSnapshot` 的 `market-open`、`market-watch`、`sentiment`、`funds-ledger`、`intelligence`、`macro-research`、`derivatives` 各调用一次其公开 `configure<Capability>Runtime`；`event-watch` 需要装配注入 `projectOtherDomains`（其余域的产品投影组合），尚未接入。运行期仍走产品 `AnalysisRunDriver`，`base` 尚未接管运行。
