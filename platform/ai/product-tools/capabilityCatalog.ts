import { capabilityTools } from '@capabilities/generated/capabilityTools'
import type { CapabilityDomain, IntelligenceAgentCapability } from './capabilityTypes'
import { buildCapabilityAgentToolCapabilities, type GeneratedCapabilityToolForCatalog } from './capabilityToolCapabilities'
import { rosterCapabilities } from './rosterCapability'

/** `describe_intelligence_capabilities` 里域分组的固定顺序。 */
export const CAPABILITY_DISCOVERY_DOMAIN_ORDER: readonly CapabilityDomain[] = Object.freeze([
  'query',
  'source-config',
  'calendar',
  'translation',
  'cross-asset',
  'operations'
])

/**
 * 平台能力目录：从生成的 `capabilityTools` 与平台名册工具直接构建，展示域取各工具声明里的
 * `discoveryDomain`（缺省 `query`）。产品不再维护工具名 → 域的映射表。
 */
export function buildPlatformCapabilityCatalog(input: Readonly<{
  productId: string
  tools?: readonly GeneratedCapabilityToolForCatalog[]
}>): readonly IntelligenceAgentCapability[] {
  const platformRosterCapabilities: readonly IntelligenceAgentCapability[] = rosterCapabilities.map((capability) => ({
    ...capability,
    handlerId: `${input.productId}.${capability.handlerId}`
  }))
  return [
    ...platformRosterCapabilities,
    ...buildCapabilityAgentToolCapabilities({
      productId: input.productId,
      tools: input.tools ?? capabilityTools
    })
  ]
}
