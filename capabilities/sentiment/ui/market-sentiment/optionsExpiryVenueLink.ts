import { providerSites } from '@capabilities/data-sources/browser'

/**
 * 期权到期详情里那两条外链的同一份拼法（与产品 `optionsExpiryVenueLink` 同源：
 * 基址取站点登记表里的 Deribit `website`，路径只有 `/options/<CUR>`，币种闭集 BTC/ETH）。
 *
 * 读不到基址返回 undefined——不画一条点了没用的链接。
 */
export const optionsExpiryVenueCurrencies = Object.freeze(['BTC', 'ETH'] as const)
export type OptionsExpiryVenueCurrency = (typeof optionsExpiryVenueCurrencies)[number]

export function deribitOptionsUrl(currency: OptionsExpiryVenueCurrency): string | undefined {
  const website = providerSites.find((provider) => provider.providerId === 'deribit')?.website
  if (website === undefined || website === '') return undefined
  return `${website.replace(/\/+$/u, '')}/options/${currency}`
}
