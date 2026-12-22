import { describe, expect, it } from 'vitest'

import { configureSourceRegistry, createConfiguredProviderRegistry } from '@capabilities/data-sources/browser'
import { providerSourceItems, sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'
import { marketCandlesProviders } from '@capabilities/market-watch'

configureSourceRegistry({ sourceCatalogEntries, providerSourceItems })
const allSources = () => createConfiguredProviderRegistry().allSources()

/**
 * 「可按需取区间历史」这条能力的登记对账。
 *
 * 两处各说一半：源表说**有没有这条能力**（设置页与来源页按它显示能力，不按实现猜），
 * `marketCandlesProviderPolicy` 说**能取哪些品种与粒度、额度多少**。
 * 本用例把两半钉在一起——声明了却没有实现（空声明）、实现了却没进源表（读者查不到的暗能力），
 * 两种都在这里红。
 */
describe('按需区间历史：源表声明与实现必须一一对应', () => {
  it('声明这条能力的源，恰好就是有一套取数实现的那些源', () => {
    const declared = allSources()
      .filter((source) => source.capabilities.onDemandHistory === true)
      .map((source) => source.adapterRef)
      .sort()
    expect(declared).toEqual(Object.keys(marketCandlesProviders).sort())
  })

  it('每个实现都带得起这条能力：区间闭集非空、两项额度都是正数、条款允许落库', () => {
    for (const provider of Object.values(marketCandlesProviders)) {
      expect(provider.intervals.length).toBeGreaterThan(0)
      expect(provider.limits.perMinute).toBeGreaterThan(0)
      expect(provider.limits.perDay).toBeGreaterThan(0)
      expect(provider.storagePermitted).toBe(true)
    }
  })
})
