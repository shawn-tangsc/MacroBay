import { recordWork, type WorkRecordInput } from '@platform/agent-hall'

import type { ZodiacActorKey } from '../../../contracts/workLog'
import { workLogActorOf } from '../../../contracts/workLogActors'
import { getIntelligenceSourceDefinition } from '../application/sourceCatalog'
import type { SourceCollectionCounts } from '../application/sourceCollectionRun'

/**
 * 定时采集留痕（§9.10 必补①）：**每个源一轮一条工作链**（start → finish/fail），
 * 走主动留痕入口 `recordWork`（不调 AI），一个源一轮只由采集 job handler 写一次。
 *
 * 归属：没有 AI 的采集归「该源服务的那个能力的主代理人」（能力层设计 §9.5）。
 * 今天能力包还没搬完，源的归属先在下面这张产品侧表里声明；C 阶段能力 manifest 的
 * `sources` 落地后，以 manifest 声明为唯一真源，这里随之删除。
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

/** 源 → 该能力主代理人；未知源返回 undefined（不拿别的生肖顶署名）。 */
export function sourceCollectionActorOf(sourceId: string): ZodiacActorKey | undefined {
  const definition = getIntelligenceSourceDefinition(sourceId)
  if (definition === undefined) return undefined
  const declared = ACTOR_BY_SOURCE_ID[sourceId]
  if (declared !== undefined) return declared
  if (sourceId.startsWith('macro-calendar-')) return 'zodiac-ox'
  return ACTOR_BY_SOURCE_GROUP[definition.sourceGroup]
}

function titleKeyOfSourceCollection(actorKey: ZodiacActorKey): string | undefined {
  return workLogActorOf(actorKey).titleKeys.find((key) => key.endsWith('.sourceCollection'))
}

function writeQuietly(input: WorkRecordInput): boolean {
  try {
    recordWork(input)
    return true
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // 用例/未装配运行时没有留痕存储：采集本身照跑，不因为记录失败挡住业务。
    if (!message.includes('work record runtime is not configured')) {
      console.warn('MI_SOURCE_COLLECTION_WORK_LOG_FAILED', { workKey: input.workKey, event: input.event, message })
    }
    return false
  }
}

export type SourceCollectionWorkLogOutcome = Readonly<{
  counts?: SourceCollectionCounts
  reason?: string
  reasonCode?: string
}>

export type SourceCollectionWorkLog = Readonly<{
  finish: (outcome?: SourceCollectionWorkLogOutcome) => void
  fail: (outcome: SourceCollectionWorkLogOutcome) => void
}>

const NOOP: SourceCollectionWorkLog = Object.freeze({ finish: () => undefined, fail: () => undefined })

/**
 * 采集一轮开始时调用：写 `start`，返回结算函数；终态只写一次（成功 `finish` / 失败 `fail`）。
 * 一轮的 `work_key` 只由（源 id, job run id）决定——同轮不重复留痕。
 */
export function beginSourceCollectionWorkLog(input: Readonly<{
  sourceId: string
  runId: string
  now?: () => string
}>): SourceCollectionWorkLog {
  const actorKey = sourceCollectionActorOf(input.sourceId)
  if (actorKey === undefined) return NOOP
  const titleKey = titleKeyOfSourceCollection(actorKey)
  const definition = getIntelligenceSourceDefinition(input.sourceId)
  if (titleKey === undefined || definition === undefined) return NOOP
  const now = input.now ?? (() => new Date().toISOString())
  const startedAt = now()
  const workKey = `collect:${input.sourceId}:${input.runId}`
  const titleParams = Object.freeze({ source: definition.displayNameZh ?? definition.displayName })
  // detailRef 只放产品自己的源指针；不要放 `runId`（读口会把它当分析运行去查 mi_analysis_runs）。
  const detailRef = Object.freeze({ sourceId: input.sourceId })
  const started = writeQuietly({
    workKey,
    actorId: actorKey,
    event: 'start',
    occurredAt: startedAt,
    titleKey,
    titleParams,
    detailRef,
    payload: { sourceId: input.sourceId, window: { startedAt } }
  })
  if (!started) return NOOP
  let settled = false
  const settle = (event: 'finish' | 'fail', outcome: SourceCollectionWorkLogOutcome): void => {
    if (settled) return
    settled = true
    const endedAt = now()
    const payload: Record<string, unknown> = {
      sourceId: input.sourceId,
      window: { startedAt, endedAt },
      ...(outcome.counts === undefined ? {} : { counts: outcome.counts }),
      ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
      ...(outcome.reasonCode === undefined ? {} : { reasonCode: outcome.reasonCode })
    }
    writeQuietly({
      workKey,
      actorId: actorKey,
      event,
      occurredAt: endedAt,
      titleKey,
      titleParams,
      detailRef,
      payload
    })
  }
  return Object.freeze({
    finish: (outcome = {}) => settle('finish', outcome),
    fail: (outcome) => settle('fail', outcome)
  })
}
