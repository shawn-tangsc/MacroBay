/**
 * 源 → 主代理人（只用于采集流水里取角色名）。
 *
 * 角色归属是源的数据，跟着源登记走；能力层不认识角色显示名——姓名的中英文由装配方
 * 经 `roleNameOf` 注入，本模块只给出 actor key 与源展示名。
 */
import type { HallStreamLanguage } from '@platform/agent-hall'

import { getIntelligenceSourceDefinition } from './sourceRegistry'
import type { SourceCollectionStreamLineDeps } from './sourceCollectionStreamLine'

/**
 * 源 → 该能力主代理人（只用来取角色名）。
 * 角色归属是源的数据，跟着源与角色登记走，不放进流水机制。
 */
const ACTOR_BY_SOURCE_ID: Readonly<Record<string, string>> = Object.freeze({
  'alternative-fear-greed': 'zodiac-tiger',
  'deribit-options': 'zodiac-tiger',
  'binance-spot-market': 'zodiac-rat',
  'coingecko-market': 'zodiac-rat',
  'realmarketapi-market': 'zodiac-rat',
  'twelve-data-market': 'zodiac-rat',
  'binance-xau-futures': 'zodiac-rat',
  'binance-xau-spot': 'zodiac-rat',
  '0xrouter-aggregate-provider': 'zodiac-rat',
  'defillama-stablecoins': 'zodiac-goat',
  'defillama-tvl': 'zodiac-goat',
  'cryptoetf-etf-flows': 'zodiac-goat',
  'binance-futures-positioning': 'zodiac-dog',
  'binance-futures-long-short-ratio': 'zodiac-dog',
  '0xrouter-futures-long-short-ratio': 'zodiac-dog',
  '0xrouter-futures-liquidation-flow': 'zodiac-dog',
  '0xrouter-futures-positioning-flows': 'zodiac-dog',
  '0xrouter-futures-liquidation-map': 'zodiac-dog',
  '0xrouter-hyperliquid-whales': 'zodiac-dog',
  'sec-rss': 'zodiac-monkey',
  'cftc-rss': 'zodiac-monkey',
  'federal-reserve-rss': 'zodiac-monkey',
  'fred': 'zodiac-dragon',
  'fred-rates-liquidity': 'zodiac-dragon',
  'treasury-fiscal-data': 'zodiac-dragon',
  'bea-economic-series': 'zodiac-dragon',
  'bls-economic-series': 'zodiac-dragon',
  'policy-path-market': 'zodiac-dragon',
  'coinmarketcal': 'zodiac-ox'
})

const ACTOR_BY_SOURCE_GROUP: Readonly<Record<string, string>> = Object.freeze({
  'exchange-announcement': 'zodiac-monkey',
  'exchange-status': 'zodiac-ox',
  'official-source': 'zodiac-monkey',
  'mainstream-news': 'zodiac-monkey',
  'macro-regulation': 'zodiac-dragon',
  'aggregate-data-provider': 'zodiac-rat'
})

export function sourceCollectionActorOf(sourceId: string): string | undefined {
  if (sourceId.startsWith('macro-calendar-')) return 'zodiac-ox'
  const definition = getIntelligenceSourceDefinition(sourceId)
  if (definition === undefined) return undefined
  const declared = ACTOR_BY_SOURCE_ID[sourceId]
  if (declared !== undefined) return declared
  return ACTOR_BY_SOURCE_GROUP[definition.sourceGroup]
}

export function sourceCollectionNameOf(sourceId: string, language: HallStreamLanguage): string {
  const definition = getIntelligenceSourceDefinition(sourceId)
  if (definition === undefined) return sourceId
  return language === 'en-US' ? definition.displayName : definition.displayNameZh ?? definition.displayName
}

/**
 * 采集流水的绑定：源 → actor key 与源名在本模块，actor key → 显示名由装配方注入。
 * 缺省（未注入 roleNameOf）时退化为「没有主代理人」——不写流水行，不拿内部 id 冒充角色名。
 */
export function createSourceCollectionStreamLineDeps(input: Readonly<{
  roleNameOf: (actorKey: string, language: HallStreamLanguage) => string | undefined
}>): SourceCollectionStreamLineDeps {
  return {
    actorNameOf: (sourceId, language) => {
      const actorKey = sourceCollectionActorOf(sourceId)
      if (actorKey === undefined) return undefined
      return input.roleNameOf(actorKey, language) ?? ''
    },
    actorKeyOf: (sourceId) => sourceCollectionActorOf(sourceId),
    sourceNameOf: (sourceId, language) => sourceCollectionNameOf(sourceId, language)
  }
}

/** 未注入角色名时的流水依赖：所有源都不写流水行（actorNameOf 恒为 undefined）。 */
export const NO_SOURCE_COLLECTION_STREAM_LINE_DEPS: SourceCollectionStreamLineDeps = Object.freeze({
  actorNameOf: () => undefined,
  actorKeyOf: () => undefined,
  sourceNameOf: (sourceId, language) => sourceCollectionNameOf(sourceId, language)
})
