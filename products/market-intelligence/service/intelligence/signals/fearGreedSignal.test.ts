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
  vix: { state: 'empty' },
  dvol: { state: 'not-connected' },
  price: { state: 'empty' },
  ...overrides
})

it('declares one module, one calendar-day cadence, and exactly one rule', () => {
  expect(fearGreedSignalPolicy.moduleId).toBe('fear-greed')
  expect(fearGreedSignalPolicy.cadence).toEqual({ kind: 'calendar-day' })
  // 偏斜不是门（r48 AC-14）：没有第二条规则，也就没有第二个日桶额度。
  expect(fearGreedSignalPolicy.rules.map(rule => rule.ruleId)).toEqual(['fear-greed-index-move'])
})

it('builds the index signal from the reading, with the day it describes as the instant', () => {
  const signals = buildFearGreedSignals(fearGreedReadingsFromCard(card()), AS_OF)
  expect(signals).toHaveLength(1)
  const index = signals.find(signal => signal.ruleId === 'fear-greed-index-move')
  expect(index).toBeDefined()
  expect(isModuleSignal(index)).toBe(true)
  expect(index).toMatchObject({
    moduleId: 'fear-greed', ruleId: 'fear-greed-index-move', asset: null,
    cadence: { kind: 'calendar-day' }, severity: 'high', readiness: 'available',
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

it('stays silent when the index does not clear its threshold', () => {
  const signals = buildFearGreedSignals({
    index: { day: DAY, observedAt: dayInstant(DAY), score: 26, bucket: 'fear', previous: { score: 24, bucket: 'extreme-fear' } }
  }, AS_OF)
  expect(signals).toEqual([])
})

it('never turns a moved skew into a signal: skew is context, not a gate', () => {
  // 同一组读数里偏斜「动了 10 个波动点」——照 r48 它不许叫醒任何分析。
  const signals = buildFearGreedSignals({
    index: { day: DAY, observedAt: dayInstant(DAY), score: 25, bucket: 'fear', previous: { score: 24, bucket: 'extreme-fear' } }
  }, AS_OF)
  expect(signals).toEqual([])
  expect(card().optionSkew.state).toBe('available')
})

it('reports a missing previous day as unavailable, never as a quiet market', () => {
  const signals = buildFearGreedSignals({
    index: { day: DAY, observedAt: dayInstant(DAY), score: 29, bucket: 'fear' }
  }, AS_OF)
  expect(signals).toHaveLength(1)
  const index = signals.find(signal => signal.ruleId === 'fear-greed-index-move')
  expect(index?.values).toMatchObject({ coveredDays: 0, requiredDays: 1 })
  expect(index?.severity).toBe('low')
})

it('reports an unreadable reading as unavailable instead of a quiet market', () => {
  const signals = buildFearGreedSignals(undefined, AS_OF)
  expect(signals).toHaveLength(1)
  expect(signals[0]?.readiness).toBe('unavailable')
  // 读不到时没有数据日：桶退回查询时刻，这条讲的是「这一轮没读到」。
  expect(signals[0]?.observedAt).toBe(AS_OF)
  expect(fearGreedUnavailableSignals(AS_OF)).toHaveLength(1)
})

it('maps the card result onto the index reading, one point per source day', () => {
  const readings = fearGreedReadingsFromCard(card())
  expect(readings.index).toMatchObject({ day: DAY, score: 29, previous: { score: 24, bucket: 'extreme-fear' } })
  // 偏斜也进触发（用户 2026-12-03）：读数里带上卡片正画的那两天（百分点）。
  expect(readings.skew).toEqual({ points: expect.any(Number), previous: { points: expect.any(Number) } })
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
  expect(entries.map(entry => entry.signal.ruleId)).toEqual(['fear-greed-index-move'])
  expect(entries[0]?.window).toBeDefined()

  const failing = createFearGreedSignalQuery({ readCard: async () => { throw new Error('read-failed') } })
  const failed = await failing.query({ asOf: AS_OF })
  expect(failed).toHaveLength(1)
  expect(failed.every(entry => entry.signal.readiness === 'unavailable')).toBe(true)
})
