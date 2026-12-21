import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'
import { rosterCapabilities } from '@platform/ai/product-tools/rosterCapability'

/**
 * 产品旧目录仅剩尚未迁入能力 manifest 的一个工具：`get_agent_roster`（平台名册工具）。
 * 其余工具均已由能力 manifest 的 `entrypoints[].tool` 声明并经生成物 `capabilityTools`
 * 注册；本目录只保留到名册工具有声明为止。
 */
export const intelligenceAgentCapabilities = [
  ...rosterCapabilities.map((capability) => ({
    ...capability,
    handlerId: `market-intelligence.${capability.handlerId}`
  }))
] as const satisfies readonly IntelligenceAgentCapability[]
export type CapabilityId = (typeof intelligenceAgentCapabilities)[number]['id']
