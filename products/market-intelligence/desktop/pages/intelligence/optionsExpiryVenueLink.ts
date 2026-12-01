import { providerDefinitions } from '../../../service/intelligence/application/providerDefinitions'

/**
 * 期权到期详情里那两个外链（Chief 2026-11-26，用户「详情里要有能直接打开过去的链接」）。
 *
 * 三条规矩写在这一处，两个落点（月档事件详情、日/周档位详情）不许各拼一遍：
 *
 * 1. **路径只有 `/options/<CUR>`**。Deribit 没有稳定的「按到期日筛选」的地址——`?expiry=` 一类
 *    是我们自己拼出来的，源那边并不保证，所以**不编单次到期的直链**，落的就是这个币种的全部合约页。
 * 2. **基址取来源定义表里 Deribit 的 `website`**（`providerDefinitions`），不在这里再写一份
 *    `https://…`：换域名时改一处，所有落点跟着变。
 * 3. **币种落在闭集**（`BTC` / `ETH`）：别的值进不来，也就不会有拼错的地址。
 *
 * 读不到基址时返回 `undefined`——不画一条点了没用的链接（「没有」与「拿不到」不许混）。
 */
export const optionsExpiryVenueCurrencies = Object.freeze(['BTC', 'ETH'] as const)
export type OptionsExpiryVenueCurrency = (typeof optionsExpiryVenueCurrencies)[number]

export function deribitOptionsUrl(currency: OptionsExpiryVenueCurrency): string | undefined {
  const website = providerDefinitions.find((provider) => provider.providerId === 'deribit')?.website
  if (website === undefined || website === '') return undefined
  return `${website.replace(/\/+$/u, '')}/options/${currency}`
}