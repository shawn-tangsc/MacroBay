import { providerSourceItems } from '@capabilities/generated/sourceRegistry'
import { providerSites } from '@capabilities/data-sources/browser'
import type {ProviderDefinition } from '@capabilities/data-sources'

/**
 * CryptoETF 的站点 + 源项视图：站点由 `providerSites`、源项由生成物 `capabilities/generated/sourceRegistry` 持有，
 * 这里保留旧导出（外部按 provider 读数，行为不变）。
 */
export const cryptoEtfProvider: ProviderDefinition = {
  ...providerSites.find((site) => site.providerId === 'cryptoetf')!,
  sources: [...(providerSourceItems['cryptoetf'] ?? [])]
}
