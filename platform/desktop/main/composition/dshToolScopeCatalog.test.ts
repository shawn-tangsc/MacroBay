import { describe, expect, it } from 'vitest'

import { capabilityTools } from '../../../../capabilities/generated/capabilityTools'
import { ProductAgentToolRegistry } from '../../../ai/product-tools/ProductAgentToolRegistry'
import { registerCapabilityAgentTools } from '../../../ai/product-tools/capabilityAgentTools'
import { registerPlatformAgentTools } from '../../../ai/product-tools/platformAgentTools'
import { setProductMcpToolSource } from '../mcp/productMcpTools'
import { TOOL_SCOPE_MCP_NAMES } from '../../../ai/agent/frameworks/dsh/dshToolScopeCatalog.ts'
import { createDshMcpToolsProvider } from './dshMcpToolsProvider'

/**
 * G3 的「MCP 目录新增工具未登记就红」：从真实装配路径取一份 tools/list 名单，
 * 与剪固定前缀的已知 MCP 全集逐名对照。只跑工具目录装配，不起服务、不调 handler。
 */
describe('剪固定前缀 G3：MCP 目录与白名单全集一致', () => {
  it('真实 MCP 目录（产品只读 + 平台动作）的 59 个名字与 TOOL_SCOPE_MCP_NAMES 一一对应', async () => {
    // 边界守卫：platform 不 import products/**；用能力目录实见的能力 id 拼一个等价 manifest 夹具。
    const capabilityIds = [...new Set(capabilityTools
      .filter((tool) => !('common' in tool) || tool.common !== true)
      .map((tool) => tool.capabilityId))]
    const productManifests = [{ id: 'tool-scope-catalog-fixture', capabilities: capabilityIds }] as never
    const registry = new ProductAgentToolRegistry()
    registerCapabilityAgentTools(registry, capabilityTools as never, productManifests as never)
    registerPlatformAgentTools(registry, productManifests as never, {
      getAppLanguage: async () => 'zh-CN'
    })
    setProductMcpToolSource(() => registry.listResolvedRegistrations())
    let names: string[] = []
    const provider = createDshMcpToolsProvider({
      log: () => undefined,
      line: () => undefined,
      startServer: async ({ tools }) => {
        names = tools().map((tool) => tool.name)
        return { url: 'http://127.0.0.1:1/', token: 'test' } as never
      },
      stopServer: async () => undefined
    })
    try {
      await provider.start()
    } finally {
      setProductMcpToolSource(null)
    }
    expect(names).toHaveLength(59)
    expect([...names].sort()).toEqual([...TOOL_SCOPE_MCP_NAMES].sort())
  })
})
