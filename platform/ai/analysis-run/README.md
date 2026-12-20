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
