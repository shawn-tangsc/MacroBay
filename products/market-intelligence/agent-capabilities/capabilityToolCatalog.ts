import { buildPlatformCapabilityCatalog } from '@platform/ai/product-tools/capabilityCatalog'
import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'

/**
 * 过渡：能力目录改由平台从生成的 `capabilityTools` 构建（展示域在工具声明的 `discoveryDomain`），
 * 本文件只保留旧导出名给尚未迁移的调用方；随 `handlerRegistry` 一起删除。
 */
export const allIntelligenceAgentCapabilities: readonly IntelligenceAgentCapability[] =
  buildPlatformCapabilityCatalog({ productId: 'market-intelligence' })
