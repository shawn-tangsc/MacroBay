import { describe, expect, it } from 'vitest'

import type { IntelligenceAgentCapability } from './capabilityTypes'
import { toMcpReadTools } from './mcpReadTools'

describe('只读能力才进 MCP 工具表', () => {
  const capability = (id: string, kind: IntelligenceAgentCapability['kind']): IntelligenceAgentCapability => ({
    id,
    domain: 'operations',
    kind,
    title: { 'zh-CN': id, 'en-US': id },
    description: id,
    inputSchema: { type: 'object', properties: {} },
    outputSchema: { type: 'object' },
    handlerId: `handler-${id}`,
    timeoutMs: 1000,
    maxOutputBytes: 4096
  })

  it('写能力不映射；没有 handler 的能力不出现（不给空壳）', () => {
    const tools = toMcpReadTools({
      capabilities: [
        capability('get_ok', 'read'),
        capability('configure_source', 'write'),
        capability('get_no_handler', 'read')
      ],
      handlerFor: (item) => (item.id === 'get_no_handler' ? undefined : async () => ({ state: 'ok' }))
    })
    expect(tools.map((tool) => tool.name)).toEqual(['get_ok'])
  })

  it('调用把参数原样交给 handler，结果同时给 text 与 structuredContent', async () => {
    const seen: unknown[] = []
    const tools = toMcpReadTools({
      capabilities: [capability('get_ok', 'read')],
      handlerFor: () => async (args) => {
        seen.push(args)
        return { state: 'available', asOf: '2026-12-04T00:00:00.000Z' }
      }
    })
    const result = await tools[0]!.call({ asOf: '2026-12-04T00:00:00.000Z' })
    expect(seen).toEqual([{ asOf: '2026-12-04T00:00:00.000Z' }])
    expect(result.structuredContent).toEqual({ state: 'available', asOf: '2026-12-04T00:00:00.000Z' })
    expect(result.content[0]?.type).toBe('text')
  })
})
