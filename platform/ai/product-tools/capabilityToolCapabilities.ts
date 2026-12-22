import type { CapabilityToolDeclaration } from '../../capability-registry/types'
import type { CapabilityDomain, IntelligenceAgentCapability } from './capabilityTypes'

export type GeneratedCapabilityToolForCatalog = Readonly<{
  toolName: string
  metadata: CapabilityToolDeclaration
}>

/**
 * 把生成的能力工具元数据折成产品能力目录的条目形状。
 *
 * 产品只交 productId 与可选的展示分组覆盖；工具名、标题、schema、handlerKey 与默认超时/字节上限
 * 都从生成物/平台默认推导，不在产品再抄一份。
 */
export function buildCapabilityAgentToolCapabilities(input: Readonly<{
  productId: string
  tools: readonly GeneratedCapabilityToolForCatalog[]
  domainOf?: (toolName: string) => CapabilityDomain | undefined
}>): readonly IntelligenceAgentCapability[] {
  return input.tools.map((tool) => ({
    id: tool.toolName,
    domain: tool.metadata.discoveryDomain ?? input.domainOf?.(tool.toolName) ?? 'query',
    kind: tool.metadata.readOnly ? 'read' : 'write',
    title: tool.metadata.title ?? { 'zh-CN': tool.toolName, 'en-US': tool.toolName },
    description: tool.metadata.description,
    inputSchema: tool.metadata.inputSchema,
    outputSchema: tool.metadata.outputSchema,
    handlerId: `${input.productId}.${tool.metadata.handlerKey ?? tool.toolName}`,
    timeoutMs: tool.metadata.timeoutMs ?? 5_000,
    maxOutputBytes: tool.metadata.maxOutputBytes ?? 64 * 1024
  }))
}
