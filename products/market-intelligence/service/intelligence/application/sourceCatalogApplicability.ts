import {
  attachSourceApplicability as attachSourceApplicabilityBase,
  listCatalogApplicabilitySeeds as listCatalogApplicabilitySeedsBase,
  resolveSourceApplicability as resolveSourceApplicabilityBase
} from '@capabilities/data-sources/browser'
import type {
  IntelligenceApplicabilityMode,
  IntelligenceFocusMarket,
  IntelligenceSourceApplicability,
  IntelligenceSourceCatalogEntry,
  IntelligenceSourceDefinition,
  IntelligenceSourceKind
} from '@capabilities/data-sources'

/**
 * 产品侧源项适用性种子表（53 条，等架构师裁定按 owner 拆回各能力后删）。
 * 机制已迁 `@capabilities/data-sources`，这里只绑定这张数据表并保留旧导出签名。
 */
type ApplicabilitySeed = IntelligenceSourceApplicability

export const APPLICABILITY_BY_SOURCE_ID: Readonly<Record<string, ApplicabilitySeed>> = Object.freeze({
  'federal-reserve-rss': {
    sourceKind: 'official-macro',
    applicabilityMode: 'global',
    focusMarkets: ['global-macro']
  },
  'bea-economic-series': {
    sourceKind: 'official-macro',
    applicabilityMode: 'global',
    focusMarkets: ['global-macro']
  },
  'bls-economic-series': {
    sourceKind: 'official-macro',
    applicabilityMode: 'global',
    focusMarkets: ['global-macro']
  },
  'fred-rates-liquidity': {
    sourceKind: 'official-macro',
    applicabilityMode: 'global',
    focusMarkets: ['global-macro']
  },
  fred: {
    sourceKind: 'official-macro',
    applicabilityMode: 'global',
    focusMarkets: ['global-macro']
  },
  'treasury-fiscal-data': {
    sourceKind: 'official-macro',
    applicabilityMode: 'global',
    focusMarkets: ['global-macro']
  },
  'sec-rss': {
    sourceKind: 'official-regulator',
    applicabilityMode: 'dynamic-detected',
    focusMarkets: ['digital-assets', 'us-equities'],
    dynamicClassification: true
  },
  'cftc-rss': {
    sourceKind: 'official-regulator',
    applicabilityMode: 'dynamic-detected',
    focusMarkets: ['digital-assets', 'china-futures', 'commodities'],
    dynamicClassification: true
  },
  'alternative-fear-greed': {
    sourceKind: 'metric-aggregator',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  'deribit-options': {
    sourceKind: 'data-aggregator',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  'coindesk-rss': {
    sourceKind: 'market-media',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  cryptopanic: {
    sourceKind: 'market-media',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  coinmarketcal: {
    sourceKind: 'market-media',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  'coingecko-market': {
    sourceKind: 'data-aggregator',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  'binance-announcements': {
    sourceKind: 'exchange-announcement',
    applicabilityMode: 'venue',
    focusMarkets: ['digital-assets'],
    venueScopes: ['binance']
  },
  'binance-api-updates': {
    sourceKind: 'exchange-announcement',
    applicabilityMode: 'venue',
    focusMarkets: ['digital-assets'],
    venueScopes: ['binance']
  },
  'binance-spot-market': {
    sourceKind: 'metric-aggregator',
    applicabilityMode: 'instrument',
    focusMarkets: ['digital-assets'],
    venueScopes: ['binance'],
    instrumentScopes: ['ETHUSDT', 'BTCUSDT']
  },
  'binance-futures-positioning': {
    sourceKind: 'metric-aggregator',
    applicabilityMode: 'instrument',
    focusMarkets: ['digital-assets'],
    venueScopes: ['binance'],
    instrumentScopes: ['ETHUSDT', 'BTCUSDT']
  },
  'defillama-stablecoins': {
    sourceKind: 'data-aggregator',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  'defillama-tvl': {
    sourceKind: 'data-aggregator',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  'cryptoetf-etf-flows': {
    sourceKind: 'data-aggregator',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  '0xrouter-aggregate-provider': {
    sourceKind: 'data-aggregator',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  'okx-latest-announcements': {
    sourceKind: 'exchange-announcement',
    applicabilityMode: 'venue',
    focusMarkets: ['digital-assets'],
    venueScopes: ['okx']
  },
  'okx-api-announcements': {
    sourceKind: 'exchange-announcement',
    applicabilityMode: 'venue',
    focusMarkets: ['digital-assets'],
    venueScopes: ['okx']
  },
  'ethereum-foundation-blog': {
    sourceKind: 'project-official',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  'github-releases': {
    sourceKind: 'project-official',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  },
  'kraken-system-status': {
    sourceKind: 'exchange-announcement',
    applicabilityMode: 'venue',
    focusMarkets: ['digital-assets'],
    venueScopes: ['kraken']
  },
  'coinbase-status': {
    sourceKind: 'exchange-announcement',
    applicabilityMode: 'venue',
    focusMarkets: ['digital-assets'],
    venueScopes: ['coinbase']
  },
  'kraken-status': {
    sourceKind: 'exchange-announcement',
    applicabilityMode: 'venue',
    focusMarkets: ['digital-assets'],
    venueScopes: ['kraken']
  },
  'solana-status': {
    sourceKind: 'project-official',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  }
})

export function resolveSourceApplicability(
  sourceId: string,
  overrides?: Partial<IntelligenceSourceApplicability>
): IntelligenceSourceApplicability {
  return resolveSourceApplicabilityBase(sourceId, overrides, APPLICABILITY_BY_SOURCE_ID)
}

export function attachSourceApplicability(
  definition: IntelligenceSourceCatalogEntry
): IntelligenceSourceDefinition {
  return attachSourceApplicabilityBase(definition, APPLICABILITY_BY_SOURCE_ID)
}

export function listCatalogApplicabilitySeeds(): Array<{
  sourceId: string
  applicability: IntelligenceSourceApplicability
}> {
  return listCatalogApplicabilitySeedsBase(APPLICABILITY_BY_SOURCE_ID)
}

export type { IntelligenceSourceKind, IntelligenceApplicabilityMode, IntelligenceFocusMarket }
