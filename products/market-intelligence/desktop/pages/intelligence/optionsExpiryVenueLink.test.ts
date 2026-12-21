import { describe, expect, it } from 'vitest'

import { configuredProviderRegistry } from '@capabilities/data-sources/browser'
import { deribitOptionsUrl, optionsExpiryVenueCurrencies } from '@capabilities/event-watch/ui'

/**
 * 详情里那颗外链的地址**只有一处**（用户 2026-11-26：详情里要有能直接打开过去的链接）。
 *
 * 钉三件：
 * 1. 基址取自来源定义表里 Deribit 的 `website`——不在渲染层再写一份 `https://…`；
 * 2. 路径是 `/options/<CUR>`，**不编单次到期的直链**（Deribit 没有稳定的按到期筛选的地址，
 *    `?expiry=` 是拼出来的）：地址里不许出现查询串；
 * 3. 币种落在闭集 `BTC` / `ETH`。
 */
const providerDefinitions = configuredProviderRegistry().providerDefinitions
const deribitWebsite = providerDefinitions.find((provider) => provider.providerId === 'deribit')?.website

describe('the Deribit options address is built in one place', () => {
  it('takes the base address from the provider definition', () => {
    expect(deribitWebsite, 'Deribit 那份来源定义没有 website，基址就没有出处').toBe('https://www.deribit.com')
    expect(deribitOptionsUrl('BTC')).toBe(`${deribitWebsite}/options/BTC`)
    expect(deribitOptionsUrl('ETH')).toBe(`${deribitWebsite}/options/ETH`)
  })

  it('links the currency page, never a made-up per-expiry address', () => {
    for (const currency of optionsExpiryVenueCurrencies) {
      const url = deribitOptionsUrl(currency) ?? ''
      expect(url).toMatch(/^https:\/\/www\.deribit\.com\/options\/(BTC|ETH)$/u)
      // 不编「只看这一次到期」的直链：查询串一律不许出现。
      expect(url).not.toContain('?')
      expect(url).not.toContain('#')
    }
  })

  it('keeps the currency set closed', () => {
    expect([...optionsExpiryVenueCurrencies]).toEqual(['BTC', 'ETH'])
  })
})
