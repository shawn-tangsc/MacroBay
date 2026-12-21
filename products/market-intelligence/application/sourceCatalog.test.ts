import { sourceServices } from '@capabilities/data-sources'
const { sourceDisplayNameFor } = sourceServices
import { describe, expect, it } from 'vitest'

import {isDefillamaStablecoinRetiredPath } from '@capabilities/data-sources'
import { getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import { macroMarketPolicy } from '@capabilities/market-watch'
import { realMarketApiPolicy } from '@capabilities/market-watch'
import {zeroXRouterSourcePolicy } from '@capabilities/data-sources'
import {V2_REQUIRED_LIVE_SOURCE_IDS } from '@capabilities/data-sources'

describe('sourceCatalog metadata', () => {
  it('lists required V2 live sources as visible and live', () => {
    for (const sourceId of V2_REQUIRED_LIVE_SOURCE_IDS) {
      const definition = getIntelligenceSourceDefinition(sourceId)
      expect(definition?.visibility).toBe('visible')
      expect(definition?.readiness ?? 'live').toBe('live')
    }
  })

  it('assigns layered metadata to macro and metric sources', () => {
    const fearGreed = getIntelligenceSourceDefinition('alternative-fear-greed')
    expect(fearGreed?.intelligenceLayer).toBe('industry')
    expect(fearGreed?.eventFamily).toBe('metric-event')
    expect(fearGreed?.reliabilityTier).toBe('aggregator')
    expect(fearGreed?.supportedImpactScopes).toContain('crypto-market')
  })

  it('keeps BLS fixture-ready and blocks production run now', () => {
    const bls = getIntelligenceSourceDefinition('bls-economic-series')
    expect(bls?.visibility).toBe('visible')
    expect(bls?.readiness).toBe('fixture-ready')
    expect(bls?.supportsRunNow).toBe(false)
    expect(bls?.authMode).toBe('optional-api-key')
    expect(bls?.adapterConfig.requestMode).toBe('bls-series')
    expect(bls?.adapterConfig.freshnessWindowMs).toBeGreaterThan(0)
    expect(Array.isArray(bls?.adapterConfig.series)).toBe(true)
  })

  it('treats fred-rates-liquidity as the canonical, configurable FRED macro source', () => {
    const fred = getIntelligenceSourceDefinition('fred-rates-liquidity')
    expect(fred?.visibility).toBe('visible')
    // Configurable: the reader enables it and pastes a key; the credential is what admits the job.
    expect(fred?.readiness).toBe('live')
    expect(fred?.authMode).toBe('api-key')
    expect(fred?.adapterConfig.requestMode).toBe('fred-series')
    expect((fred?.adapterConfig.series as Array<{ key: string }>)?.map((row) => row.key)).toContain('US_2Y_YIELD')
    expect((fred?.adapterConfig.series as Array<{ key: string }>)?.map((row) => row.key)).toContain('US_10Y_BREAKEVEN_INFLATION')
  })

  it('registers the Daily Treasury Statement as the keyless TGA source', () => {
    const treasury = getIntelligenceSourceDefinition('treasury-fiscal-data')
    expect(treasury?.visibility).toBe('visible')
    expect(treasury?.readiness).toBe('live')
    expect(treasury?.authMode).toBe('none')
    expect(treasury?.supportsRunNow).toBe(true)
    expect(treasury?.adapterConfig.requestMode).toBe('treasury-filtered')
    const endpoints = treasury?.adapterConfig.treasuryEndpoints as Array<{ key: string; path: string; unit?: string; filters: string[] }>
    expect(endpoints.map((row) => row.key)).toEqual(['US_TGA_BALANCE'])
    // 旧 `/accounting/od/*` 实测 404；只取收盘行，单位 USD（用户 2026-12-13 定）。
    expect(endpoints[0]?.path).toBe('v1/accounting/dts/operating_cash_balance')
    expect(endpoints[0]?.filters).toEqual(['account_type:eq:Treasury General Account (TGA) Closing Balance'])
    expect(endpoints[0]?.unit).toBe('usd')
  })

  it('hides legacy fred from runnable catalog paths', () => {
    const legacy = getIntelligenceSourceDefinition('fred')
    expect(legacy?.visibility).toBe('hidden')
    expect(legacy?.supportsRunNow).toBe(false)
  })

  it('lists planned macro sources without hiding them', () => {
    const bea = getIntelligenceSourceDefinition('bea-economic-series')
    expect(bea?.visibility).toBe('visible')
    expect(bea?.readiness).toBe('planned')
    expect(bea?.readinessNote).toBeTruthy()
  })

  it('registers 0xRouter as a default-disabled governed ETF current-state source without generic Run Now', () => {
    const source = getIntelligenceSourceDefinition('0xrouter-aggregate-provider')
    expect(source).toMatchObject({
      sourceId: '0xrouter-aggregate-provider', sourceGroup: 'aggregate-data-provider', authMode: 'api-key',
      supportsRunNow: false, readiness: 'live', defaultCollectionPreset: 'balanced',
      adapterConfig: { probeContract: 'account-balance-json-object' },
      requestGovernance: {
        providerId: '0xrouter', quotaScope: 'api-key',
        rollingWindow: { maxRequests: 10, windowMs: 60_000 },
        queue: { ordering: 'fifo', maxPending: 10, maxWaitMs: 60_000 }, settingVisibility: 'visible'
      }
    })
    expect(zeroXRouterSourcePolicy.connectionProbe).toMatchObject({
      method: 'GET', requestHeader: 'X-My-Token', contract: 'account-balance-json-object',
      url: 'https://0xrouter.app/account/balance'
    })
    expect(zeroXRouterSourcePolicy.etfData).toMatchObject({
      contract: 'cexdata-etf-net-assets-history',
      url: 'https://0xrouter.app/cexdata/etf/bitcoin/net-assets/history/'
    })
  })

  it('registers the real ICE dollar index as a product-owned credentialed source', () => {
    const dxy = getIntelligenceSourceDefinition('realmarketapi-market')
    expect(dxy).toMatchObject({
      sourceId: 'realmarketapi-market',
      sourceGroup: 'macro-regulation',
      adapterType: 'rest-api-poller',
      authMode: 'api-key',
      // The generic runtime must never collect it: the product's own five-minute job owns the cadence
      // and the monthly budget, exactly as it does for the basket that remains the fallback.
      supportsRunNow: false,
      collectionOwner: 'product',
      // `manual` is what makes `live` safe: the generic adapter runtime turns any other preset into a
      // schedule, and there is no `realmarketapi-dxy-v1` adapter for it to call.
      defaultCollectionPreset: 'manual',
      // Live, not planned: readiness is what lets this source's key be saved at all.
      readiness: 'live'
    })
    expect(dxy?.adapterConfig).toMatchObject({
      symbolCode: 'DXY', latestTimeFrame: 'M5', backfillTimeFrame: 'M15', backfillLimit: 100
    })
    expect(dxy?.adapterConfig.seriesId).toBe(realMarketApiPolicy.series.dollarIndex)
    expect(dxy?.adapterConfig.seriesId).toBe(macroMarketPolicy.series.dollarIndexReal)
  })

  it('ranks exchange-api reliability above page extraction', () => {
    const spot = getIntelligenceSourceDefinition('binance-spot-market')
    const announcements = getIntelligenceSourceDefinition('binance-announcements')
    expect(spot?.reliabilityTier).toBe('exchange-api')
    expect(announcements?.reliabilityTier).toBe('page-extract')
  })

  it('exposes metadata for every catalog source', () => {
    for (const source of listIntelligenceSourceDefinitions()) {
      expect(source.intelligenceLayer).toBeTruthy()
      expect(source.dataDomain).toBeTruthy()
      expect(source.reliabilityTier).toBeTruthy()
      expect(source.eventFamily).toBeTruthy()
      if (isDefillamaStablecoinRetiredPath(source.sourceId)) {
        expect(source.supportedImpactScopes).toEqual([])
      } else {
        expect(source.supportedImpactScopes?.length).toBeGreaterThan(0)
      }
      expect(source.sourceKind).toBeTruthy()
      expect(source.applicabilityMode).toBeTruthy()
      expect(source.focusMarkets.length).toBeGreaterThan(0)
    }
  })

  it('assigns explicit applicability to every visible source', () => {
    const seeds = new Set(
      listIntelligenceSourceDefinitions()
        .filter((source) => source.visibility !== 'hidden')
        .map((source) => source.sourceId)
    )
    expect(seeds.size).toBeGreaterThan(0)
    for (const sourceId of seeds) {
      const definition = getIntelligenceSourceDefinition(sourceId)
      expect(definition?.sourceKind).toBeTruthy()
      expect(definition?.applicabilityMode).toBeTruthy()
      expect(definition?.focusMarkets.length).toBeGreaterThan(0)
    }
  })
})


/**
 * 来源展示名跟语言走（2026-12-11）：中文界面读中文短名，缺就回落英文名，
 * **绝不回落成内部 id**——读者看到 `binance-square-news` 这种 slug 是不合法的。
 */
describe('来源展示名跟随语言', () => {
  it('中文界面用中文短名，英文界面用英文名', () => {
    expect(sourceDisplayNameFor('binance-square-news', 'zh-CN')).toBe('币安广场')
    expect(sourceDisplayNameFor('binance-square-news', 'en-US')).toBe('Binance Square news')
  })

  it('中英两侧都不能互串：英文界面不许读中文短名', () => {
    expect(sourceDisplayNameFor('binance-square-news', 'en-US')).toBe('Binance Square news')
    expect(sourceDisplayNameFor('okx-latest-announcements', 'zh-CN')).toBe('OKX 公告')
  })

  it('没有中文短名的源回落英文名，不回落成 id', () => {
    const withoutZh = listIntelligenceSourceDefinitions().find(
      (source) => (source.displayNameZh ?? '').length === 0 && source.visibility !== 'hidden'
    )
    expect(withoutZh).toBeDefined()
    expect(sourceDisplayNameFor(withoutZh!.sourceId, 'zh-CN')).toBe(withoutZh!.displayName)
    expect(sourceDisplayNameFor(withoutZh!.sourceId, 'zh-CN')).not.toBe(withoutZh!.sourceId)
  })

  it('未登记的源、空 id 都返回空（让模板自己不画那一行）', () => {
    expect(sourceDisplayNameFor(undefined, 'zh-CN')).toBeUndefined()
    expect(sourceDisplayNameFor('no-such-source', 'zh-CN')).toBeUndefined()
  })
})
