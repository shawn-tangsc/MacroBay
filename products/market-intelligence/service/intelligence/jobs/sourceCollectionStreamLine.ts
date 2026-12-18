import { appendHallLine, hallLineSegmentsWithDanger } from '@platform/agent-hall'

import type { ZodiacActorKey } from '../../../contracts/workLog'
import { agentRoles } from '../../../contracts/agentRoles'
import {getIntelligenceSourceDefinition } from '../application/sourceCatalog'
import type { SourceCollectionCounts } from '../application/sourceCollectionRun'
import { resolveProductTextKey } from '../../../desktop/shared/i18n/productTextTable'
import { currentHallStreamLanguage } from '../workLogStreamLanguage'

/**
 * 定时采集的 zsh 流水（§9.5 + 用户 2026-12-18 口径）：**不进工作记录/任务列表**，
 * 只落一行「现在正在发生什么」的逐行流水；每源每轮一条，由采集 job handler 写一次。
 *
 * 源 → 该能力主代理人只用来取角色名（C 阶段能力 manifest 落地后以 manifest 为准）。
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
  const definition = getIntelligenceSourceDefinition(sourceId)
  if (definition === undefined) return undefined
  const declared = ACTOR_BY_SOURCE_ID[sourceId]
  if (declared !== undefined) return declared
  if (sourceId.startsWith('macro-calendar-')) return 'zodiac-ox'
  return ACTOR_BY_SOURCE_GROUP[definition.sourceGroup]
}

function actorNameOf(actorKey: ZodiacActorKey, language: 'zh-CN' | 'en-US'): string {
  const role = agentRoles.find((candidate) => candidate.agentId === actorKey)
  return role === undefined ? '' : language === 'en-US' ? role.en : role.zh
}

function sourceNameOf(sourceId: string, language: 'zh-CN' | 'en-US'): string {
  const definition = getIntelligenceSourceDefinition(sourceId)
  if (definition === undefined) return sourceId
  return language === 'en-US' ? definition.displayName : definition.displayNameZh ?? definition.displayName
}

const STATUS = 'pages.intelligence.portal.dashboard.workLog.status'

/** 采集固定一类（`collect`，无论角色与结果）；失败词按生命周期词单独标红。 */
function appendLine(text: string, dangerWord?: string): void {
  if (text.trim() === '') return
  const segments = dangerWord === undefined
    ? undefined
    : hallLineSegmentsWithDanger(text, dangerWord, { occurrence: 'first' })
  appendHallLine({
    category: 'collect',
    text,
    ...(segments === undefined ? {} : { segments })
  })
}

export type SourceCollectionStreamOutcome = Readonly<{
  counts?: SourceCollectionCounts
  reason?: string
  reasonCode?: string
}>

export type SourceCollectionStreamLine = Readonly<{
  finish: (outcome?: SourceCollectionStreamOutcome) => void
  fail: (outcome: SourceCollectionStreamOutcome) => void
}>

const NOOP: SourceCollectionStreamLine = Object.freeze({ finish: () => undefined, fail: () => undefined })

const STREAM = 'pages.intelligence.portal.dashboard.workLog.hall.stream'

/**
 * 采集一轮开始时调用，返回结算函数；终态只写**一行** zsh 流水（不写工作记录）。
 * 成功：谁 · 定时采集 · 源名 · 完成（有计数时带新增条数）；失败：谁 · 定时采集 · 源名 · 失败 · 原因。
 */
export function beginSourceCollectionStreamLine(input: Readonly<{ sourceId: string }>): SourceCollectionStreamLine {
  const actorKey = sourceCollectionActorOf(input.sourceId)
  if (actorKey === undefined) return NOOP
  const language = currentHallStreamLanguage()
  const actor = actorNameOf(actorKey, language)
  const source = sourceNameOf(input.sourceId, language)
  const base = { actor, source }
  let settled = false
  return Object.freeze({
    finish: (outcome = {}) => {
      if (settled) return
      settled = true
      if (outcome.counts === undefined) {
        appendLine(resolveProductTextKey(language, `${STREAM}.sourceCollectionDone`, base))
        return
      }
      appendLine(resolveProductTextKey(language, `${STREAM}.sourceCollectionDoneWithCount`, {
        ...base,
        added: outcome.counts.appended
      }))
    },
    fail: (outcome) => {
      if (settled) return
      settled = true
      const reason = outcome.reason !== undefined && outcome.reason.trim() !== ''
        ? outcome.reason
        : outcome.reasonCode === 'collect.empty'
          ? resolveProductTextKey(language, `${STREAM}.sourceCollectionEmptyReason`)
          : ''
      appendLine(
        resolveProductTextKey(language, `${STREAM}.sourceCollectionFailed`, {
          ...base,
          reason: reason === '' ? resolveProductTextKey(language, `${STREAM}.sourceCollectionUnknownReason`) : reason
        }),
        resolveProductTextKey(language, `${STATUS}.failed`)
      )
    }
  })
}
