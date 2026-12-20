import type { McpServerTool, McpToolCallResult } from '@platform/mcp/server'

import type { IntelligenceAgentCapability } from './capabilityTypes'

/**
 * 把产品的**只读能力**映射成 MCP 工具（给旁路里的 Chief 用）。
 *
 * 三条硬约束（对应架构师那份契约）：
 * 1. **一个能力一个工具**，工具名就是能力 id（业务名，不是内部缩写）。
 * 2. **只读**：`kind !== 'read'` 的一律不映射——写能力（改配置、触发采集、要凭据）不进这一层。
 *    chief 是分析角色，不是操作员。
 * 3. **数据只走现有出口**：这里不重算、不拼 SQL、不读原始表，`call` 就是把参数交给产品自己的
 *    handler（`handlerFor`）。工具层和看板拿到的是同一份数，否则没人能判哪个对。
 *
 * fail-closed：handler 抛错不在这里吞——让它冒到 MCP 服务端，由服务端统一变成
 * `isError: true` + 原因码。这样「读不到」永远不会被画成「没有数据」。
 */
export function toMcpReadTools(input: {
  capabilities: readonly IntelligenceAgentCapability[]
  /** 能力 id → 调用它的现有出口。缺一个就该能力不出现，而不是给个空壳。 */
  handlerFor: (capability: IntelligenceAgentCapability) => ((args: unknown) => Promise<unknown>) | undefined
}): McpServerTool[] {
  const tools: McpServerTool[] = []
  for (const capability of input.capabilities) {
    if (capability.kind !== 'read') continue
    const handler = input.handlerFor(capability)
    if (handler === undefined) continue
    tools.push({
      name: capability.id,
      description: capability.description,
      inputSchema: capability.inputSchema,
      call: async (args: unknown): Promise<McpToolCallResult> => {
        const result = await handler(args)
        const structured = result !== null && typeof result === 'object' && !Array.isArray(result)
          ? (result as Record<string, unknown>)
          : undefined
        return {
          content: [{ type: 'text', text: JSON.stringify(result ?? null) }],
          ...(structured === undefined ? {} : { structuredContent: structured })
        }
      }
    })
  }
  return tools
}
