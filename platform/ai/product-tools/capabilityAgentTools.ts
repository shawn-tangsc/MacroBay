import type { ProductManifest } from '../../product-manifest'
import type { CapabilityToolDeclaration } from '../../capability-registry/types'
import type { ProductAgentToolHandler } from './productAgentToolBootstrapContracts'
import { ProductAgentToolError } from './productAgentToolErrors'
import type { ProductAgentToolRegistry } from './ProductAgentToolRegistry'

/** 生成物 `capabilityTools.ts` 的每条形状（结构类型，平台不 import 生成物文件）。 */
export type CapabilityAgentToolRegistration = Readonly<{
  capabilityId: string
  /** 通用能力的工具（如 data-sources）：不依赖产品启用列表，每个产品都注册。 */
  common?: boolean
  toolName: string
  metadata: CapabilityToolDeclaration
  loadHandler: () => Promise<ProductAgentToolHandler>
}>

/**
 * 方案 A：能力声明工具，平台按启用能力登记到产品工具注册表（§4.1.4.1）。
 *
 * productId 由产品 manifest 补，能力声明不写产品 id；未启用能力不注册；handler 懒加载并缓存，
 * 加载失败/导出缺失抛具名 `ProductAgentToolError('missing-handler')`，不静默、不伪造。
 */
export function registerCapabilityAgentTools(
  registry: ProductAgentToolRegistry,
  capabilityTools: readonly CapabilityAgentToolRegistration[],
  productManifests: readonly ProductManifest[]
): void {
  const byCapability = new Map<string, CapabilityAgentToolRegistration[]>()
  for (const tool of capabilityTools) {
    const rows = byCapability.get(tool.capabilityId) ?? []
    rows.push(tool)
    byCapability.set(tool.capabilityId, rows)
  }

  for (const manifest of productManifests) {
    const seenToolNames = new Set<string>()
    const selectedTools = [
      ...(manifest.capabilities ?? []).flatMap((capabilityId) => byCapability.get(capabilityId) ?? []),
      ...capabilityTools.filter((tool) => tool.common === true)
    ]
    for (const tool of selectedTools) {
        if (seenToolNames.has(tool.toolName)) {
          throw new Error(`capability tool "${tool.toolName}" is duplicated among capabilities enabled by product "${manifest.id}"`)
        }
        seenToolNames.add(tool.toolName)
        const handlerId = `${manifest.id}.${tool.metadata.handlerKey ?? tool.toolName}`
        const { handlerKey: _handlerKey, ...metadata } = tool.metadata
        registry.registerToolMetadata({
          ...metadata,
          productId: manifest.id,
          toolName: tool.toolName,
          handlerId
        })
        let loaded: ProductAgentToolHandler | undefined
        registry.registerHandler({
          productId: manifest.id,
          handlerId,
          handle: async (input, context) => {
            if (loaded === undefined) {
              try {
                const candidate = await tool.loadHandler()
                if (typeof candidate !== 'function') {
                  throw new ProductAgentToolError('missing-handler', `capability tool "${tool.toolName}" handler export is missing`)
                }
                loaded = candidate
              } catch (error) {
                if (error instanceof ProductAgentToolError) throw error
                throw new ProductAgentToolError(
                  'missing-handler',
                  `capability tool "${tool.toolName}" handler failed to load: ${error instanceof Error ? error.message : String(error)}`
                )
              }
            }
            return loaded(input, context)
          }
        })
      }
    }
  }
