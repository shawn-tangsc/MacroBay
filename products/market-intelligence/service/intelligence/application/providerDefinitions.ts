import { providerSourceItems } from './providerSourceDefinitions'
import { providerSites } from '@capabilities/data-sources/browser'
import type {ProviderDefinition } from '@capabilities/data-sources'

/**
 * **来源定义表**：把「站点表」与「源项清单」拼回旧形状，行为与拆分前逐项相等（回归测试锁定）。
 *
 * 2026-12-18 拆分：站点级字段进 `providerSites.ts`，源项级进
 * `providerSourceDefinitions.ts`（下一批退回产品/能力包）。原文件里逐源的长注释留在
 * git 历史（拆分前提交）与 `docs-private` 的源清单里；数据本身零变化。
 */
export const providerDefinitions: readonly ProviderDefinition[] = providerSites.map((site) => ({
  ...site,
  sources: [...(providerSourceItems[site.providerId] ?? [])]
}))
