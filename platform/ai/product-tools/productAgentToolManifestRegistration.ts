import type { ProductManifest } from '../../product-manifest'
import type { ProductAgentToolRegistry } from './ProductAgentToolRegistry'

/**
 * 把产品清单里声明的工具元数据登记进产品工具注册表。
 *
 * 这是产品工具注册表的唯一清单入口：旁路 MCP 的工具目录与旧运行时的工具绑定都读同一张表，
 * 所以登记只在这里做一次；调用方不直接逐条改注册表。
 */
export function registerProductAgentToolManifestMetadata(
  registry: ProductAgentToolRegistry,
  manifests: readonly ProductManifest[]
): void {
  for (const manifest of manifests) {
    for (const registration of manifest.productAgentTools ?? []) {
      registry.registerToolMetadata({
        ...registration,
        productId: registration.productId || manifest.id
      })
    }
  }
}
