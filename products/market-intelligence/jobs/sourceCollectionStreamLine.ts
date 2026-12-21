/**
 * 产品薄装配：定时采集 zsh 流水的写入机制已迁入 `@capabilities/data-sources`
 * （`sourceCollectionStreamLine`）。这里只注入「源 → 主代理人名字」与「源 → 展示名」——
 * 角色与源名都是产品/能力数据，不写进机制。
 */
import {
  beginSourceCollectionStreamLine as beginBase,
  type SourceCollectionStreamLine,
  type SourceCollectionStreamOutcome
} from '@capabilities/data-sources'
import type { HallStreamLanguage } from '@platform/agent-hall'

import type { ZodiacActorKey } from '../catalogs/zodiacActorKeys'
import { agentRoles } from '../catalogs/agentRoleCatalog'
import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'
import '../service/intelligence/application/sourceRegistryConfiguration.ts'

export type { SourceCollectionStreamLine, SourceCollectionStreamOutcome }

/**
 * 源 → 该能力主代理人（只用来取角色名）。
 * 角色归属是源的数据，跟着源与角色登记走，不放进流水机制。
 */
const ACTOR_BY_SOURCE_ID: Readonly<Record<string, ZodiacActorKey>> = Object.freeze({
  'alternative-fear-greed': 'zodiac-tiger',
  'deribit-options': 'zodiac-tiger',
  'binance-spot-market': 'zodiac-rat',
  'coingecko-market': 'zodiac-rat',
  'realmarketapi-market': 'zodiac-rat',
  'twelve-data-market': 'zodiac-rat',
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

const ACTOR_BY_SOURCE_GROUP: Readonly<Record<string, ZodiacActorKey>> = Object.freeze({
  'exchange-announcement': 'zodiac-monkey',
  'exchange-status': 'zodiac-ox',
  'official-source': 'zodiac-monkey',
  'mainstream-news': 'zodiac-monkey',
  'macro-regulation': 'zodiac-dragon',
  'aggregate-data-provider': 'zodiac-rat'
})

export function sourceCollectionActorOf(sourceId: string): ZodiacActorKey | undefined {
  if (sourceId.startsWith('macro-calendar-')) return 'zodiac-ox'
  const definition = getIntelligenceSourceDefinition(sourceId)
  if (definition === undefined) return undefined
  const declared = ACTOR_BY_SOURCE_ID[sourceId]
  if (declared !== undefined) return declared
  return ACTOR_BY_SOURCE_GROUP[definition.sourceGroup]
}

function actorNameOf(sourceId: string, language: HallStreamLanguage): string | undefined {
  const actorKey = sourceCollectionActorOf(sourceId)
  if (actorKey === undefined) return undefined
  const role = agentRoles.find((candidate) => candidate.agentId === actorKey)
  return role === undefined ? '' : language === 'en-US' ? role.en : role.zh
}

function sourceNameOf(sourceId: string, language: HallStreamLanguage): string {
  const definition = getIntelligenceSourceDefinition(sourceId)
  if (definition === undefined) return sourceId
  return language === 'en-US' ? definition.displayName : definition.displayNameZh ?? definition.displayName
}

/**
 * 采集一轮开始时调用，返回结算函数；终态只写**一行** zsh 流水（不写工作记录）。
 */
export function beginSourceCollectionStreamLine(input: Readonly<{ sourceId: string; sourceName?: string }>): SourceCollectionStreamLine {
  return beginBase(input, { actorNameOf, sourceNameOf })
}
