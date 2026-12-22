import { describe, expect, it } from 'vitest'

import {
  judgeMarketStateLegRecovery,
  type MarketStateLegAvailability,
  type MarketStateLegRecoveryTick,
  type MarketStateLegRead
} from '@capabilities/market-watch/browser'
import type { SharpMoveLeg } from '@capabilities/market-watch/browser'

/**
 * §3 第 4 行「缺腿恢复」：一条腿读不到、后来恢复了，这件事要有判定。
 *
 * 用例守四件事：
 *
 * 1. **缺腿期间不判，但要留下「哪条腿缺、为什么」**——判定记录要能回答「这一拍为什么没跑」，
 *    否则读者看到的就是那条线的状态一直停在缺腿。
 * 2. **恢复后的第一次采样就判**：不要求连着两拍都读到，也不等下一个周期。
 * 3. **同一次恢复只报一次**：下一拍状态没再变，就不许重复报。
 * 4. **纳指走真实指数不是缺腿**：那是取数粒度（15 分钟一根），报成「腿丢了」等于把源的事说错。
 */
const TICK = '2026-11-28T01:15:00.000Z'
const NEXT_TICK = '2026-11-28T01:30:00.000Z'

const read: MarketStateLegRead = { state: 'read' }
const gap: MarketStateLegRead = { state: 'missing', reason: 'gap' }
const failed: MarketStateLegRead = { state: 'missing', reason: 'failed' }

const allRead = (): Record<SharpMoveLeg, MarketStateLegRead> => ({
  index: read, btc: read, eth: read, dxy: read, gold: read
})

const landed = (
  available: readonly SharpMoveLeg[],
  missing: readonly SharpMoveLeg[]
): Record<SharpMoveLeg, MarketStateLegAvailability> => ({
  index: available.includes('index') ? 'available' : missing.includes('index') ? 'missing' : 'available',
  btc: available.includes('btc') ? 'available' : missing.includes('btc') ? 'missing' : 'available',
  eth: available.includes('eth') ? 'available' : missing.includes('eth') ? 'missing' : 'available',
  dxy: available.includes('dxy') ? 'available' : missing.includes('dxy') ? 'missing' : 'available',
  gold: available.includes('gold') ? 'available' : missing.includes('gold') ? 'missing' : 'available'
})

function tick(
  legs: Partial<Record<SharpMoveLeg, MarketStateLegRead>>,
  previousLanded: Readonly<Partial<Record<SharpMoveLeg, MarketStateLegAvailability>>> | null,
  bucketStart = TICK
): MarketStateLegRecoveryTick {
  return { tickBucketStart: bucketStart, indexSource: 'proxy', legs, previousLanded }
}

describe('judgeMarketStateLegRecovery', () => {
  it('judges all five legs when every one has a reading', () => {
    const judgment = judgeMarketStateLegRecovery(tick(allRead(), null))
    expect(judgment.judged).toEqual(['index', 'btc', 'eth', 'dxy', 'gold'])
    expect(judgment.unjudged).toEqual([])
    expect(judgment.changes).toEqual([])
  })

  it('records which leg is missing and why, while the other four still judge', () => {
    const judgment = judgeMarketStateLegRecovery(tick({ ...allRead(), btc: gap }, null))
    expect(judgment.unjudged).toEqual([{ leg: 'btc', reason: 'gap' }])
    expect(judgment.judged).not.toContain('btc')
    expect(judgment.judged).toHaveLength(4)
    // 第一次落地，没有「变」可言：缺腿只记原因，不报翻转。
    expect(judgment.changes).toEqual([])
  })

  it('separates a read failure from a market gap', () => {
    const judgment = judgeMarketStateLegRecovery(tick({ ...allRead(), gold: failed, dxy: gap }, null))
    expect(judgment.unjudged).toEqual([
      { leg: 'dxy', reason: 'gap' },
      { leg: 'gold', reason: 'failed' }
    ])
  })

  it('reports a leg going missing as a loss, with the reason', () => {
    const judgment = judgeMarketStateLegRecovery(
      tick({ ...allRead(), btc: gap }, landed(['index', 'btc', 'eth', 'dxy', 'gold'], []))
    )
    expect(judgment.changes).toHaveLength(1)
    const [change] = judgment.changes
    expect(change!.leg).toBe('btc')
    expect(change!.kind).toBe('lost')
    expect(change!.reason).toBe('gap')
    expect(change!.observedAt).toBe(TICK)
    // 键 = 腿 + 拍桶：同一拍同一条腿只有一条。
    expect(change!.dedupeKey).toBe(`btc@${TICK}`)
  })

  it('judges the leg on the very first sample after it comes back', () => {
    const judgment = judgeMarketStateLegRecovery(
      tick(allRead(), landed(['index', 'eth', 'dxy', 'gold'], ['btc']))
    )
    // 恢复的那一拍就进判定集合——不要求连着两拍都读到，也不等下一个周期。
    expect(judgment.judged).toContain('btc')
    expect(judgment.unjudged).toEqual([])
    expect(judgment.changes).toHaveLength(1)
    const [change] = judgment.changes
    expect(change!.leg).toBe('btc')
    expect(change!.kind).toBe('recovered')
    expect(change!.reason).toBeUndefined()
    expect(change!.dedupeKey).toBe(`btc@${TICK}`)
  })

  it('reports the same recovery only once', () => {
    const first = judgeMarketStateLegRecovery(
      tick(allRead(), landed(['index', 'eth', 'dxy', 'gold'], ['btc']))
    )
    expect(first.changes).toHaveLength(1)
    // 下一拍记录里 btc 已经是 available：没有再一次翻转。
    expect(judgeMarketStateLegRecovery(tick(allRead(), landed(
      ['index', 'btc', 'eth', 'dxy', 'gold'], []
    ), NEXT_TICK)).changes).toEqual([])
  })

  it('does not call the real Nasdaq index a missing leg', () => {
    const judgment = judgeMarketStateLegRecovery({
      tickBucketStart: TICK,
      indexSource: 'real',
      legs: { ...allRead(), index: gap },
      previousLanded: landed(['index', 'btc', 'eth', 'dxy', 'gold'], [])
    })
    expect(judgment.unjudged).toEqual([{ leg: 'index', reason: 'index-real' }])
    expect(judgment.judged).not.toContain('index')
    // 取数粒度不是状态变化：不许报成腿丢了。
    expect(judgment.changes).toEqual([])
  })

  it('anchors a jittered tick on the bucket start', () => {
    const judgment = judgeMarketStateLegRecovery(
      tick({ ...allRead(), eth: gap }, landed(['index', 'btc', 'eth', 'dxy', 'gold'], []), '2026-11-28T01:15:00.183Z')
    )
    expect(judgment.changes[0]!.observedAt).toBe(TICK)
    expect(judgment.changes[0]!.dedupeKey).toBe(`eth@${TICK}`)
  })

  it('says nothing when the tick itself cannot be placed', () => {
    const judgment = judgeMarketStateLegRecovery(tick(allRead(), landed([], []), 'not-a-time'))
    expect(judgment.judged).toEqual([])
    expect(judgment.unjudged).toEqual([])
    expect(judgment.changes).toEqual([])
  })
})
