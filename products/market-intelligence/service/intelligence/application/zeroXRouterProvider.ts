import { providerSourceItems } from '@capabilities/generated/sourceRegistry'
import { providerSites } from '@capabilities/data-sources/browser'
import type {ProviderDefinition } from '@capabilities/data-sources'

/**
 * 0xRouter 的站点 + 源项视图：站点在 `providerSites`，源项在生成物 `capabilities/generated/sourceRegistry`。
 */
export const zeroXRouterProvider: ProviderDefinition = {
  ...providerSites.find((site) => site.providerId === '0xrouter')!,
  sources: [...(providerSourceItems['0xrouter'] ?? [])]
}

/**
 * 三路日历源的 id：从源项定义现算，不让人在 agent 分组里再抄一遍。
 */
export const zeroXRouterCalendarSourceIds: readonly string[] = zeroXRouterProvider.sources
  .filter((source) => source.purposes?.includes('calendar') === true)
  .map((source) => source.sourceId)
