import { capabilityTools } from '@capabilities/generated/capabilityTools'

import { intelligenceAgentCapabilities } from './capabilityCatalog'
import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'

/**
 * 能力工具（方案 A）在产品侧的统一目录视图：只读元数据来自生成物，不另写一份。
 *
 * 过渡桥（§4.1.4.1）：`get_macro_market_snapshot` / `get_macro_rates_snapshot` /
 * `get_policy_path` / `get_square_hot_topics` 已从产品 `capabilityCatalog` 删掉，但名册与
 * 能力说明仍要把它们当工具列出。等平台直接按能力工具生成清单后，这个桥随旧目录删。
 */
export type CapabilityAgentToolId = (typeof capabilityTools)[number]['toolName']
export type AllIntelligenceCapabilityId =
  | (typeof intelligenceAgentCapabilities)[number]['id']
  | CapabilityAgentToolId

/**
 * Capability tools carry no product-facing discovery domain in their platform metadata.
 * Keep the one non-query grouping here while the product's discovery view is still
 * served from the legacy catalog.
 */
const capabilityToolDomains: Readonly<Record<string, IntelligenceAgentCapability['domain']>> = {
  get_dashboard_feed_status: 'operations'
}

export const capabilityAgentToolCapabilities: readonly IntelligenceAgentCapability[] = capabilityTools.map((tool) => ({
  id: tool.toolName,
  domain: capabilityToolDomains[tool.toolName] ?? 'query',
  kind: tool.metadata.readOnly ? 'read' : 'write',
  title: tool.metadata.title ?? { 'zh-CN': tool.toolName, 'en-US': tool.toolName },
  description: tool.metadata.description,
  inputSchema: tool.metadata.inputSchema,
  outputSchema: tool.metadata.outputSchema,
  handlerId: `market-intelligence.${tool.metadata.handlerKey ?? tool.toolName}`,
  timeoutMs: tool.metadata.timeoutMs ?? 5_000,
  maxOutputBytes: tool.metadata.maxOutputBytes ?? 64 * 1024
}))

export const allIntelligenceAgentCapabilities: readonly IntelligenceAgentCapability[] = [
  ...intelligenceAgentCapabilities,
  ...capabilityAgentToolCapabilities
]
