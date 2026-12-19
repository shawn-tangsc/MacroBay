import { describe, expect, it } from 'vitest'

import { isModuleSignal, moduleSignalPolicy } from '@capabilities/briefing/browser'
import {
  createMarketStateSharpMoveSignalQuery,
  marketStateSharpMoveRuleIds,
  sharpMoveSignals,
  type MarketStateTickReading
} from './marketStateSignals'
import type { SharpMoveLeg, SharpMoveLegInput } from '@capabilities/market-watch/browser'

/**
 * 急动这条腿的信号产出（§3 第 1 行）。
 *
 * 这些用例守的是两件会真的发生的事：
 *
 * 1. **五条腿不能互相顶掉**。去重键是 `moduleId:ruleId:asset:<桶>`，而 `asset` 只有
 *    `btc | eth | null`——五条腿共用 `null` 加同一个 ruleId，同一拍就会撞成同一个键，
 *    五条只剩一条，而且不会有任何地方报错。
 * 2. **读不到不是安静**。读失败或某条腿没读数时必须留下一条 `unavailable` 信号，
 *    否则看板与账本都会把它读成「市场没动」。
 */
const TICK = '2026-11-28T01:15:00.000Z'
const PREVIOUS_TICK = '2026-11-28T01:00:00.000Z'

function closes(returnPercent: number, anchor = 100): SharpMoveLegInput {
  return { close: anchor * (1 + returnPercent / 100), previousClose: anchor }
}

function reading(
  legs: Partial<Record<SharpMoveLeg, SharpMoveLegInput>>,
  options: Readonly<{ tick?: string; previousTick?: string | null; indexSource?: MarketStateTickReading['indexSource'] }> = {}
): MarketStateTickReading {
  // 夹具按同一份数据推出「可读性」：给了读数的腿是 read，没给的按 gap 记（读不到不是安静）。
  const legStates = Object.fromEntries(
    (['index', 'btc', 'eth', 'dxy', 'gold'] as const).map(leg =>
      [leg, legs[leg] === undefined ? { state: 'missing' as const, reason: 'gap' as const } : { state: 'read' as const }])
  ) as MarketStateTickReading['legStates']
  return {
    tickBucketStart: options.tick ?? TICK,
    previousTickBucketStart: options.previousTick === undefined ? PREVIOUS_TICK : options.previousTick,
    indexSource: options.indexSource ?? 'proxy',
    legs,
    legStates
  }
}

/** 五条腿都有读数、全在带子以内：这一拍该是安静的。 */
const allQuiet: Partial<Record<SharpMoveLeg, SharpMoveLegInput>> = {
  index: closes(0.01), btc: closes(0.01), eth: closes(0.01), dxy: closes(0.01), gold: closes(0.01)
}

describe('marketStateSharpMoveRuleIds', () => {
  it('gives every leg its own rule id, so the leg name survives a dedupe key that has no asset', () => {
    const ruleIds = Object.values(marketStateSharpMoveRuleIds)
    expect(new Set(ruleIds).size).toBe(ruleIds.length)
    for (const ruleId of ruleIds) expect(moduleSignalPolicy.ruleIdPattern.test(ruleId)).toBe(true)
  })
})

describe('sharpMoveSignals', () => {
  it('emits one signal per passing leg, in one batch, with distinct dedupe keys', async () => {
    // BTC 1.5%、ETH 2.1%、黄金 0.9%：三条腿同一拍一起过闸。
    const query = createMarketStateSharpMoveSignalQuery({
      readTick: async () => reading({ ...allQuiet, btc: closes(1.5), eth: closes(2.1), gold: closes(0.9) })
    })
    const entries = await query.query({ asOf: TICK })

    expect(entries).toHaveLength(3)
    expect(entries.map(entry => entry.signal.ruleId).sort())
      .toEqual(['sharp-move-btc', 'sharp-move-eth', 'sharp-move-gold'])

    // 三条的去重键互不相同：撞键的话这里只剩一条。
    const keys = entries.map(entry => entry.signal.dedupeKey)
    expect(new Set(keys).size).toBe(3)

    // 进同一个批次：一次查询返回，同一个规则窗口。
    expect(new Set(entries.map(entry => JSON.stringify(entry.window))).size).toBe(1)
    expect(entries[0]!.window).toMatchObject({ unit: 'buckets', amount: 1 })

    // 每条都能过契约校验（形状、键长、ruleId 形态），不然它会在读口那层被静默丢掉。
    for (const entry of entries) expect(isModuleSignal(entry.signal)).toBe(true)
  })

  it('says nothing when every leg is inside its band', () => {
    expect(sharpMoveSignals(reading(allQuiet))).toHaveLength(0)
  })

  it('keeps every leg in its own bucket, so a passing leg cannot hide another leg of the same tick', () => {
    const signals = sharpMoveSignals(reading({ ...allQuiet, btc: closes(1.5), gold: closes(0.9) }))
    expect(signals).toHaveLength(2)
    const btc = signals.find(signal => signal.ruleId === 'sharp-move-btc')!
    const gold = signals.find(signal => signal.ruleId === 'sharp-move-gold')!
    expect(btc.dedupeKey).not.toBe(gold.dedupeKey)
    // 腿名必须在键里：asset 是 null，键里只有 market 这一个空位。
    expect(btc.dedupeKey).toContain('sharp-move-btc')
    expect(gold.dedupeKey).toContain('sharp-move-gold')
  })

  it('emits an unavailable signal for a leg it could not read, never an empty list', () => {
    // 黄金没有读数：这一拍不是「黄金很安静」，是「黄金读不到」。
    const signals = sharpMoveSignals(reading({ ...allQuiet, gold: undefined }))
    const gold = signals.find(signal => signal.ruleId === 'sharp-move-gold')
    expect(gold).toBeDefined()
    expect(gold!.readiness).toBe('unavailable')
    expect(isModuleSignal(gold!)).toBe(true)
    // 其余腿照判：一条腿读不到不许把整拍作废。
    expect(signals.every(signal => signal.ruleId !== 'sharp-move-btc')).toBe(true)
  })

  it('emits nothing for a discontinuous window — that tick is not judged, and no data is missing', () => {
    expect(sharpMoveSignals(reading({ ...allQuiet, btc: closes(1.5) }, { previousTick: null }))).toHaveLength(0)
  })

  it('reuses the same dedupe keys when the same tick is scanned twice', () => {
    const tick = reading({ ...allQuiet, btc: closes(1.5) })
    const first = sharpMoveSignals(tick).map(signal => signal.dedupeKey)
    const second = sharpMoveSignals(tick).map(signal => signal.dedupeKey)
    expect(second).toEqual(first)
  })

  it('anchors the reading on the tick bucket start even when the caller passed a jittered instant', () => {
    const signals = sharpMoveSignals(reading({ ...allQuiet, btc: closes(1.5) }, { tick: '2026-11-28T01:15:00.183Z' }))
    expect(signals).toHaveLength(1)
    // 信号描述的是那一拍，不是 job 醒来的那一刻。
    expect(signals[0]!.observedAt).toBe(TICK)
    expect(signals[0]!.dedupeKey).toContain('2026-11-28T01:15:00.000Z')
    expect(isModuleSignal(signals[0]!)).toBe(true)
  })
})

describe('createMarketStateSharpMoveSignalQuery', () => {
  it('reports a failed read as five unreadable legs, not as a quiet market', async () => {
    const query = createMarketStateSharpMoveSignalQuery({
      readTick: async () => {
        throw new Error('cross-asset-snapshot-unavailable')
      }
    })
    const entries = await query.query({ asOf: TICK })
    expect(entries).toHaveLength(5)
    for (const entry of entries) {
      expect(entry.signal.readiness).toBe('unavailable')
      expect(isModuleSignal(entry.signal)).toBe(true)
    }
  })

  it('judges the tick it is asked about, and nothing else', async () => {
    const seen: string[] = []
    const query = createMarketStateSharpMoveSignalQuery({
      readTick: async ({ asOf }) => {
        seen.push(asOf)
        return reading({ ...allQuiet, btc: closes(1.5) })
      }
    })
    await query.query({ asOf: TICK })
    expect(seen).toEqual([TICK])
  })
})
