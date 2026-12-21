import { capabilityTools } from '@capabilities/generated/capabilityTools'
import { buildCapabilityAgentToolCapabilities } from '@platform/ai/product-tools/capabilityToolCapabilities'
import type { CapabilityDomain, IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'
import { rosterCapabilities } from '@platform/ai/product-tools/rosterCapability'

/**
 * 能力工具（方案 A）在产品侧的统一目录视图：只读元数据来自生成物，不另写一份。
 *
 * 过渡桥（§4.1.4.1）：`get_macro_market_snapshot` / `get_macro_rates_snapshot` /
 * `get_policy_path` / `get_square_hot_topics` 已从产品 `capabilityCatalog` 删掉，但名册与
 * 能力说明仍要把它们当工具列出。等平台直接按能力工具生成清单后，这个桥随旧目录删。
 */
export type CapabilityAgentToolId = (typeof capabilityTools)[number]['toolName']
const platformRosterCapabilities: readonly IntelligenceAgentCapability[] = rosterCapabilities.map((capability) => ({
  ...capability,
  handlerId: `market-intelligence.${capability.handlerId}`
}))
export type AllIntelligenceCapabilityId =
  | (typeof platformRosterCapabilities)[number]['id']
  | CapabilityAgentToolId

/**
 * Capability tools carry no product-facing discovery domain in their platform metadata.
 * Keep the one non-query grouping here while the product's discovery view is still
 * served from the legacy catalog.
 */
const capabilityToolDomains: Readonly<Record<string, CapabilityDomain>> = {
  configure_intelligence_source: 'source-config',
  operate_intelligence_source: 'operations',
  configure_translation: 'translation',
  request_source_credential: 'source-config',
  get_dashboard_feed_status: 'operations',
  get_operations_health: 'operations',
  describe_intelligence_capabilities: 'operations',
  list_intelligence_sources: 'source-config',
  get_source_detail: 'source-config',
  get_translation_status: 'translation'
}

export const capabilityAgentToolCapabilities: readonly IntelligenceAgentCapability[] =
  buildCapabilityAgentToolCapabilities({
    productId: 'market-intelligence',
    tools: capabilityTools,
    domainOf: toolName => capabilityToolDomains[toolName]
  })

export const allIntelligenceAgentCapabilities: readonly IntelligenceAgentCapability[] = [
  ...platformRosterCapabilities,
  ...capabilityAgentToolCapabilities
]
