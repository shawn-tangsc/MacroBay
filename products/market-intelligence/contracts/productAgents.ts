import type { ProductAgentRegistration } from '../../../platform/product-manifest'

/**
 * 本产品的**产品级（非能力包）**智能体声明（清单里的 `agents`）。
 *
 * C3b-2（架构师 §11.2.4）：`macro-event-analyst`、`news-sentiment-analyst`、`daily-brief-editor`、
 * `calendar-evidence-scout` 四条退役/残留声明撤掉；十二生肖等 22 个能力包 agent 只住能力注册表
 * （`capabilities/generated/capabilityRegistry`），由 `product.manifest.ts` 的 `capabilities`
 * 声明启用、平台 `productKnownAgents` 合成统一名册，不在产品 manifest 存副本。
 *
 * 这里只留唯一在用的产品级 agent：`crypto-market-analyst`（频道默认助手、分析工作区固定 id、
 * workflow `market-analysis-auto-run-v1` 的执行者）。
 */
export const marketIntelligenceAgents: readonly ProductAgentRegistration[] = [
  {
    id: 'crypto-market-analyst',
    title: '数字货币市场解读员',
    description: '基于可追溯市场证据生成条件式分析。',
    // 频道的默认助手（用户 2026-12-04 定）：频道设置里不再可选，消息交给它作答。
    // 这里是**唯一**来源；设置页与服务端都经 `resolveDefaultAgentId` 读它，不各抄一份。
    isDefault: true,
    skillIds: ['market-analysis-skill-v1', 'intelligence-ops-skill-v1'],
    toolIds: ['get_market_analysis_context', 'get_macro_market_snapshot', 'get_macro_rates_snapshot', 'get_policy_path', 'explain_figure'],
    workflowIds: ['market-analysis-auto-run-v1']
  }
]
