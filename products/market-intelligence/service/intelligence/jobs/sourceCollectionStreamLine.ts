import { appendHallLine, hallLinePartsWithFailure } from '@platform/agent-hall'

import type { ZodiacActorKey } from '@products/market-intelligence/catalogs/zodiacActorKeys'
import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import {getIntelligenceSourceDefinition } from '../application/sourceCatalog'
import type { SourceCollectionCounts } from '../application/sourceCollectionRun'
import { resolveProductTextKey } from '../../../desktop/shared/i18n/productTextTable'
import { currentHallStreamLanguage } from '@capabilities/event-watch'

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
  if (sourceId.startsWith('macro-calendar-')) return 'zodiac-ox'
  const definition = getIntelligenceSourceDefinition(sourceId)
  if (definition === undefined) return undefined
  const declared = ACTOR_BY_SOURCE_ID[sourceId]
  if (declared !== undefined) return declared
  return ACTOR_BY_SOURCE_GROUP[definition.sourceGroup]
}

function actorNameOf(actorKey: ZodiacActorKey, language: 'zh-CN' | 'en-US'): string {
  const role = agentRoles.find((candidate) => candidate.agentId === actorKey)
  return role === undefined ? '' : language === 'en-US' ? role.en : role.zh
}

function sourceNameOf(sourceId: string, language: 'zh-CN' | 'en-US', override?: string): string {
  if (override !== undefined && override.trim() !== '') return override.trim()
  const definition = getIntelligenceSourceDefinition(sourceId)
  if (definition === undefined) return sourceId
  return language === 'en-US' ? definition.displayName : definition.displayNameZh ?? definition.displayName
}

const STATUS = 'pages.intelligence.portal.dashboard.workLog.status'
const FAILURE_CODES = 'settings.intelligenceSources.syncRun.failureCodes'

/** 定时采集整行一律例行灰（routine）；失败词按生命周期词单独标红，理由里出现同词不误染。 */
function appendLine(text: string, failureWord?: string): void {
  if (text.trim() === '') return
  const parts = hallLinePartsWithFailure(text, failureWord, 'first')
  appendHallLine({
    text,
    routine: true,
    ...(parts === undefined ? {} : { parts })
  })
}

export type SourceCollectionStreamOutcome = Readonly<{
  counts?: Pick<SourceCollectionCounts, 'appended'>
  reason?: string
  reasonCode?: string
}>

export type SourceCollectionStreamLine = Readonly<{
  finish: (outcome?: SourceCollectionStreamOutcome) => void
  fail: (outcome: SourceCollectionStreamOutcome) => void
  skip: (outcome?: SourceCollectionStreamOutcome) => void
}>

const NOOP: SourceCollectionStreamLine = Object.freeze({ finish: () => undefined, fail: () => undefined, skip: () => undefined })

const STREAM = 'pages.intelligence.portal.dashboard.workLog.hall.stream'

function reasonTextOf(
  language: 'zh-CN' | 'en-US',
  outcome: SourceCollectionStreamOutcome,
  aliases: Readonly<Record<string, string>> = {}
): string {
  if (outcome.reason !== undefined && outcome.reason.trim() !== '') return outcome.reason
  if (outcome.reasonCode === undefined) return ''
  if (outcome.reasonCode === 'collect.empty') return resolveProductTextKey(language, `${STREAM}.sourceCollectionEmptyReason`)
  const code = aliases[outcome.reasonCode] ?? outcome.reasonCode
  return resolveProductTextKey(language, `${FAILURE_CODES}.${code}`)
}

/**
 * 采集一轮开始时调用，返回结算函数；终态只写**一行** zsh 流水（不写工作记录）。
 * 成功：谁 · 定时采集 · 源名 · 完成（有计数时带新增条数）；失败：谁 · 定时采集 · 源名 · 失败 · 原因；
 * 跳过/停用：谁 · 定时采集 · 源名 · 已跳过（有原因时带原因）。
 */
export function beginSourceCollectionStreamLine(input: Readonly<{ sourceId: string; sourceName?: string }>): SourceCollectionStreamLine {
  const actorKey = sourceCollectionActorOf(input.sourceId)
  if (actorKey === undefined) return NOOP
  const language = currentHallStreamLanguage()
  const actor = actorNameOf(actorKey, language)
  const source = sourceNameOf(input.sourceId, language, input.sourceName)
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
      const reason = reasonTextOf(language, outcome)
      appendLine(
        resolveProductTextKey(language, `${STREAM}.sourceCollectionFailed`, {
          ...base,
          reason: reason === '' ? resolveProductTextKey(language, `${STREAM}.sourceCollectionUnknownReason`) : reason
        }),
        resolveProductTextKey(language, `${STATUS}.failed`)
      )
    },
    skip: (outcome = {}) => {
      if (settled) return
      settled = true
      const reason = reasonTextOf(language, outcome, { 'reader-disabled': 'provider-disabled' })
      appendLine(resolveProductTextKey(
        language,
        reason === '' ? `${STREAM}.sourceCollectionSkipped` : `${STREAM}.sourceCollectionSkippedWithReason`,
        reason === '' ? base : { ...base, reason }
      ))
    }
  })
}

