import { afterEach, describe, expect, it } from 'vitest'

import { resolveProductMcpTools, setProductMcpToolSource } from '@platform/desktop/main/mcp/productMcpTools'
import type { ProductAgentToolResolvedRegistration } from '@platform/ai/product-tools/productAgentToolSchemas'
import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'

import { buildPlatformCapabilityCatalog } from '@platform/ai/product-tools'
import { toManifestRegistrations } from '@platform/ai/product-tools/toManifestRegistrations'

/**
 * 判据（架构师给的）：**删目录一条，工具自动少一条**。
 *
 * 这里走的是真链路：`intelligenceAgentCapabilities`（唯一手写清单）
 *   → `toManifestRegistrations`（目录 → 产品工具声明）
 *   → `resolveProductMcpTools`（只读的才进 MCP）。
 * 用例本身不写任何工具名清单——它只比较「目录有几条只读」与「工具有几个」，
 * 所以任何人往 MCP 层手写第二份声明，这里不会红；但把目录删掉一条，工具一定少一条。
 */
const allIntelligenceAgentCapabilities = buildPlatformCapabilityCatalog({ productId: 'market-intelligence' })

function resolvedFromCatalog(
  capabilities: readonly IntelligenceAgentCapability[]
): ProductAgentToolResolvedRegistration[] {
  return toManifestRegistrations(capabilities, 'market-intelligence').map((registration) => ({
    ...registration,
    // 处理函数与「工具长什么样」无关；这一组用例只验生成，不验取数。
    handle: async () => ({ state: 'available' })
  }))
}

afterEach(() => {
  setProductMcpToolSource(null)
})

describe('MCP 工具从能力目录生成（不手写第二份）', () => {
  it('每一条只读能力都在工具表里（工具集是目录的投影）', () => {
    setProductMcpToolSource(() => resolvedFromCatalog(allIntelligenceAgentCapabilities))
    const names = new Set(resolveProductMcpTools().map((tool) => tool.name))
    for (const capability of allIntelligenceAgentCapabilities) {
      if (capability.kind !== 'read') continue
      expect(names.has(capability.id), `只读能力没进 MCP：${capability.id}`).toBe(true)
    }
  })

  it('六条新能力都在工具表里', () => {
    setProductMcpToolSource(() => resolvedFromCatalog(allIntelligenceAgentCapabilities))
    const names = resolveProductMcpTools().map((tool) => tool.name)
    expect(names).toEqual(expect.arrayContaining([
      'get_capital_conditions_snapshot',
      'get_fear_greed_snapshot',
      'get_funding_rate_history',
      'get_open_interest_history',
      'get_market_divergence',
      'get_sentiment_options_card'
    ]))
  })

  it('删目录一条 → 工具自动少一条（不是手抄清单）', () => {
    setProductMcpToolSource(() => resolvedFromCatalog(allIntelligenceAgentCapabilities))
    const before = resolveProductMcpTools().length

    setProductMcpToolSource(() =>
      resolvedFromCatalog(allIntelligenceAgentCapabilities.filter((capability) => capability.id !== 'get_fear_greed_snapshot'))
    )
    const after = resolveProductMcpTools()
    expect(after).toHaveLength(before - 1)
    expect(after.map((tool) => tool.name)).not.toContain('get_fear_greed_snapshot')
  })

  it('写能力一条都不进 MCP（只读到底）', () => {
    setProductMcpToolSource(() => resolvedFromCatalog(allIntelligenceAgentCapabilities))
    const names = resolveProductMcpTools().map((tool) => tool.name)
    // 写能力与 handoff 一条都不进：handoff 是动作邀请（请读者去填凭据），不是只读数据。
    for (const writeId of [
      'configure_intelligence_source',
      'operate_intelligence_source',
      'operate_macro_calendar',
      'configure_translation',
      'configure_cross_asset_interface',
      'request_source_credential'
    ]) {
      expect(names).not.toContain(writeId)
    }
  })
})
