import { expect, it } from 'vitest'

import type { SentimentOptionsCardResult } from '../../../contracts/intelligenceQueryContracts'
import { isModuleSignal } from '../../../contracts/moduleSignal'
import { fearGreedTriggerPolicy } from '../analysis/fearGreedTriggerPolicy'
import {
  buildFearGreedSignals,
  createFearGreedSignalQuery,
  fearGreedReadingsFromCard,
  fearGreedSignalPolicy,
  fearGreedUnavailableSignals
} from './fearGreedSignal'

const AS_OF = '2026-11-28T06:00:00.000Z'
const DAY = '2026-11-27'
const PREVIOUS_DAY = '2026-11-26'
const dayInstant = (day: string) => `${day}T00:00:00.000Z`

/** 与卡片同形的读数：指数两天 + 偏斜两天，够判一次日差。 */
const card = (overrides: Partial<SentimentOptionsCardResult> = {}): SentimentOptionsCardResult => ({
  asOf: AS_OF,
  windowDays: 30,
  timeZone: 'UTC',
  fearGreed: {
    state: 'available', score: 29, bucket: 'fear', observedAt: dayInstant(DAY), latestDay: DAY,
    daysAgo: 0, stale: false, seriesStart: '2026-10-29',
    points: [
      { day: DAY, observedAt: dayInstant(DAY), score: 29, bucket: 'fear' },
      { day: PREVIOUS_DAY, observedAt: dayInstant(PREVIOUS_DAY), score: 24, bucket: 'extreme-fear' }
    ]
  },
  optionSkew: {
    state: 'available',
    latest: { riskReversal: 105, observedAt: dayInstant(DAY), tenorDays: 30, putIv25: 60, callIv25: 55, expiries: ['2026-12-25', '2026-12-26'] },
    direction: { kind: 'flat' }, observedAt: dayInstant(DAY), latestDay: DAY, daysAgo: 0, stale: false,
    seriesStart: '2026-10-29',
    points: [
      { day: DAY, observedAt: dayInstant(DAY), riskReversal: 105 },
      { day: PREVIOUS_DAY, observedAt: dayInstant(PREVIOUS_DAY), riskReversal: 100 }
    ]
  },
  ...overrides
})

it('declares one module, one calendar-day cadence, and a window per rule', () => {
  expect(fearGreedSignalPolicy.moduleId).toBe('fear-greed')
  expect(fearGreedSignalPolicy.cadence).toEqual({ kind: 'calendar-day' })
  expect(fearGreedSignalPolicy.rules.map(rule => rule.ruleId)).toEqual(['fear-greed-index-move', 'fear-greed-skew-move'])
})

it('builds the index signal from the reading, with the day it describes as the instant', () => {
  const signals = buildFearGreedSignals(fearGreedReadingsFromCard(card()), AS_OF)
  const index = signals.find(signal => signal.ruleId === 'fear-greed-index-move')
  expect(index).toBeDefined()
  expect(isModuleSignal(index)).toBe(true)
  expect(index).toMatchObject({
    moduleId: 'fear-greed', ruleId: 'fear-greed-index-move', asset: null,
    cadence: { kind: 'calendar-day' }, severity: 'medium', readiness: 'available',
    observedAt: dayInstant(DAY),
    dedupeKey: `fear-greed:fear-greed-index-move:market:${DAY}`
  })
  // 四个读数全部来自 policy，旧阈值 10 不许从任何一条里冒出来。
  expect(index?.values).toEqual({
    observedMove: 5,
    crossedBucket: 1,
    thresholdPoints: fearGreedTriggerPolicy.index.bucketMovePoints,
    absoluteFloorPoints: fearGreedTriggerPolicy.index.absoluteFloorPoints
  })
})

it('stays silent when neither leg clears its threshold', () => {
  const quiet = card()
  const signals = buildFearGreedSignals({
    index: { day: DAY, observedAt: dayInstant(DAY), score: 26, bucket: 'fear', previous: { score: 24, bucket: 'extreme-fear' } },
    skew: { day: DAY, observedAt: dayInstant(DAY), riskReversal: 102, previous: { riskReversal: 100 } }
  }, AS_OF)
  expect(signals).toEqual([])
  expect(quiet.fearGreed.state).toBe('available')
})

it('keeps the two legs apart: a quiet index does not hide a moved skew', () => {
  const signals = buildFearGreedSignals({
    index: { day: DAY, observedAt: dayInstant(DAY), score: 25, bucket: 'fear', previous: { score: 24, bucket: 'extreme-fear' } },
    skew: { day: DAY, observedAt: dayInstant(DAY), riskReversal: 110, previous: { riskReversal: 100 } }
  }, AS_OF)
  expect(signals.map(signal => signal.ruleId)).toEqual(['fear-greed-skew-move'])
  expect(signals[0]?.values).toMatchObject({ observedMovePoints: 10, thresholdPoints: fearGreedTriggerPolicy.skew.points })
})

it('reports a missing previous day as unavailable, never as a quiet market', () => {
  const signals = buildFearGreedSignals({
    index: { day: DAY, observedAt: dayInstant(DAY), score: 29, bucket: 'fear' }
  }, AS_OF)
  expect(signals).toHaveLength(2)
  expect(signals.map(signal => signal.readiness)).toEqual(['unavailable', 'unavailable'])
  const index = signals.find(signal => signal.ruleId === 'fear-greed-index-move')
  expect(index?.values).toMatchObject({ coveredDays: 0, requiredDays: 1 })
  expect(index?.severity).toBe('low')
})

it('reports an unreadable leg as unavailable for that rule only', () => {
  const signals = buildFearGreedSignals(undefined, AS_OF)
  expect(signals).toHaveLength(2)
  expect(signals.every(signal => signal.readiness === 'unavailable')).toBe(true)
  // 读不到时没有数据日：桶退回查询时刻，这条讲的是「这一轮没读到」。
  expect(signals[0]?.observedAt).toBe(AS_OF)
  expect(fearGreedUnavailableSignals(AS_OF)).toHaveLength(2)
})

it('maps the card result onto the two readings, one point per source day', () => {
  const readings = fearGreedReadingsFromCard(card())
  expect(readings.index).toMatchObject({ day: DAY, score: 29, previous: { score: 24, bucket: 'extreme-fear' } })
  expect(readings.skew).toMatchObject({ day: DAY, riskReversal: 105, previous: { riskReversal: 100 } })
  // 未连接/空/读不到是三种状态，三种都不给读数——「没有」不许缩成一个空数组。
  const empty = fearGreedReadingsFromCard({
    ...card(),
    fearGreed: { state: 'empty' },
    optionSkew: { state: 'not-connected' }
  })
  expect(empty).toEqual({})
})

it('reads the same card the panel draws, and reports a thrown read as unavailable', async () => {
  const producer = createFearGreedSignalQuery({ readCard: async () => card() })
  const entries = await producer.query({ asOf: AS_OF })
  expect(entries.map(entry => entry.signal.ruleId)).toEqual(['fear-greed-index-move', 'fear-greed-skew-move'])
  expect(entries[0]?.window).toBeDefined()

  const failing = createFearGreedSignalQuery({ readCard: async () => { throw new Error('read-failed') } })
  const failed = await failing.query({ asOf: AS_OF })
  expect(failed).toHaveLength(2)
  expect(failed.every(entry => entry.signal.readiness === 'unavailable')).toBe(true)
})
