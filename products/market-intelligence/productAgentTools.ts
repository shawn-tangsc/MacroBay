import type { ProductAgentToolRegistration } from '@platform/product-manifest'

import { intelligenceAgentCapabilities } from './service/intelligence/agent-capabilities/capabilityCatalog'
import { toManifestRegistrations } from '@platform/ai/product-tools/toManifestRegistrations'

/**
 * 产品级旧工具清单（迁移期）。生成物把数组交给平台工具注册表注入；
 * 最终这些工具随能力迁移改走各能力 manifest 的 `entrypoints[].tool`。
 */
export const marketIntelligenceProductAgentTools: readonly ProductAgentToolRegistration[] =
  toManifestRegistrations(intelligenceAgentCapabilities, 'market-intelligence')
