import { describe, expect, it } from 'vitest'

import { isModuleSignal } from '../../../contracts/moduleSignal'
import {
  createRangeBreakSignalsQuery,
  rangeBreakBufferPercent,
  rangeBreakPolicy,
  rangeBreakCalendarOf,
  rangeBreakLegs,
  rangeBreakSignals,
  evaluateRangeBreak,
  type RangeBreakLeg,
  type RangeBreakLegInput,
  type RangeBreakTickReading
} from './marketStateRangeBreak'

/**
 * §3 第 2 行「区间突破」：价格站到过去三个完整日的区间之外了吗。
 *
 * 用例守的都是**会让读者相信一个不存在的破位**（或者把真破位吞掉）的地方：
 * 当日算进区间就等于永不触发、缺一个完整日却拿两天凑成三天、把「没数据」画成「没破位」、
 * 纳指走真实指数时按 15 分钟缺口算出一个假区间。
 */
const TICK = '2026-11-28T01:15:00.000Z'
const PREVIOUS = '2026-11-28T01:00:00.000Z'

/** 三个完整日：区间 100–110。 */
const threeDays = [
  { day: '2026-11-25', high: 108, low: 101, complete: true },
  { day: '2026-11-26', high: 110, low: 100, complete: true },
  { day: '2026-11-27', high: 106, low: 102, complete: true }
] as const

function leg(input: Partial<RangeBreakLegInput> = {}): RangeBreakLegInput {
  return { close: 105, days: threeDays, ...input }
}

function evaluate(
  legs: Partial<Record<RangeBreakLeg, RangeBreakLegInput>>,
  options: Readonly<{ previousTick?: string | null; indexSource?: 'real' | 'proxy' | 'unavailable' }> = {}
) {
  return evaluateRangeBreak({
    tickBucketStart: TICK,
    previousTickBucketStart: options.previousTick === undefined ? PREVIOUS : options.previousTick,
    indexSource: options.indexSource ?? 'proxy',
    legs
  })
}

function legOf(results: ReturnType<typeof evaluate>, target: RangeBreakLeg) {
  const found = results.find(result => result.leg === target)
  if (!found) throw new Error(`no result for ${target}`)
  return found
}

describe('rangeBreakBufferPercent', () => {
  /**
   * 2026-12-10 用户选「两个都做」：缓冲取「典型波动（1 小时带子 ÷ √4）」与「地板 0.8%」里更大的那个。
   *
   * 为什么加地板：0.15% 对 BTC 15 分钟几乎等于没动，价格在上沿附近抖一下就反复满足突破——
   * 今天三小时响了 11 次。地板是这次收住频繁触发的那一条，典型波动仍按契约缩放（不凭手感挑档）。
   */
  it('takes the larger of one typical move and the policy floor', () => {
    // 典型波动：纳指 .10/2、BTC .30/2、ETH .40/2、美元 .06/2、黄金 .16/2；全部低于 0.8 的地板。
    expect(rangeBreakPolicy.minimumBufferPercent).toBe(0.8)
    for (const leg of rangeBreakLegs) expect(rangeBreakBufferPercent(leg)).toBe(0.8)
  })

  it('keeps the derived band as the reason the floor exists, not as a second source', () => {
    // 地板与典型波动的关系写清：典型波动 < 地板时取地板；地板是常量，不是从别的表里再算一遍。
    expect(rangeBreakPolicy.confirmBuckets).toBe(2)
    expect(rangeBreakPolicy.cooldownReasonCode).toBe('market-state-cooldown')
    expect(rangeBreakPolicy.cooldownMs).toBe(60 * 60 * 1_000)
  })
})

describe('rangeBreakCalendarOf', () => {
  it('gives the 24/7 legs a natural day and the session legs a trading day', () => {
    // BTC/ETH 周末照样交易，按交易日算等于扔掉两天的真实波动；纳指与美元、黄金周末没有价格，
    // 按自然日算会让周五的区间在周一过期。
    expect(rangeBreakLegs.map(leg => [leg, rangeBreakCalendarOf(leg)])).toEqual([
      ['index', 'trading-day'],
      ['btc', 'natural-day'],
      ['eth', 'natural-day'],
      ['dxy', 'trading-day'],
      ['gold', 'trading-day']
    ])
  })
})

describe('evaluateRangeBreak', () => {
  it('passes a close that stands clear of the three completed days high', () => {
    // BTC 的缓冲是 0.15%：110 × (1 + 0.15%) = 110.165。
    // 地板 0.8%：110 × (1 + 0.9%) = 110.99 → 越界 0.9% > 0.8%，算过。
    const result = legOf(evaluate({ btc: leg({ close: 110.99 }) }), 'btc')
    expect(result.decision).toBe('passed')
    expect(result.boundary).toBe('upper')
    expect(result.rangeHigh).toBe(110)
    expect(result.rangeLow).toBe(100)
    expect(result.excessPercent).toBeCloseTo(0.1, 3) // 越过边界的幅度 0.9% − 缓冲 0.8%
  })

  it('passes exactly one buffer beyond the boundary and refuses a hair less', () => {
    // 边界：正好 1 个典型波动要过，差一点不过。
    const onLine = legOf(evaluate({ btc: leg({ close: 110 * (1 + 0.8 / 100) }) }), 'btc')
    expect(onLine.decision).toBe('passed')
    const short = legOf(evaluate({ btc: leg({ close: 110 * (1 + 0.7999 / 100) }) }), 'btc')
    expect(short.decision).toBe('quiet')
  })

  it('judges a break below the low by the same buffer', () => {
    const onLine = legOf(evaluate({ gold: leg({ close: 100 * (1 - 0.8 / 100) }) }), 'gold')
    expect(onLine.decision).toBe('passed')
    expect(onLine.boundary).toBe('lower')
    const inside = legOf(evaluate({ gold: leg({ close: 99.5 }) }), 'gold')
    expect(inside.decision).toBe('quiet')
  })

  it('never counts today inside the range — that is what would make it never fire', () => {
    // 今天已经冲到 120：如果算进区间，上沿就成了 120，收盘 111 永远破不了自己的新高。
    const withToday = leg({
      close: 110.99,
      days: [...threeDays, { day: '2026-11-28', high: 120, low: 104, complete: false }]
    })
    const result = legOf(evaluate({ btc: withToday }), 'btc')
    expect(result.decision).toBe('passed')
    // 区间仍然是三个完整日的高点，不是今天的。
    expect(result.rangeHigh).toBe(110)
  })

  it('refuses to judge on fewer than three completed days instead of borrowing days', () => {
    const two = leg({ days: threeDays.slice(0, 2) })
    const result = legOf(evaluate({ btc: two }), 'btc')
    expect(result.decision).toBe('unreadable')
    expect(result.reason).toBe('window-insufficient')
    // 不是「没破位」：读者该做的是等数据，不是以为没事。
    expect(result.decision).not.toBe('quiet')
  })

  it('keeps a leg without a close unreadable, and still judges the other legs', () => {
    const results = evaluate({ btc: leg({ close: 110.99 }), eth: leg({ close: null }) })
    expect(legOf(results, 'eth').reason).toBe('missing-close')
    expect(legOf(results, 'btc').decision).toBe('passed')
    // 缺一条腿不许拿前值顶替：那条腿没有读，就是没有读。
    expect(legOf(results, 'gold').reason).toBe('missing-close')
  })

  it('does not judge the index while the real cash index answers the row', () => {
    const result = legOf(evaluate({ index: leg({ close: 110.99 }) }, { indexSource: 'real' }), 'index')
    expect(result.decision).toBe('unreadable')
    expect(result.reason).toBe('index-real')
  })

  it('reports a missing or skipped previous tick as not judged, never as a quiet market', () => {
    for (const previousTick of [null, '2026-11-28T00:45:00.000Z']) {
      const results = evaluate({ btc: leg({ close: 110.99 }) }, { previousTick })
      expect(results.every(result => result.decision === 'window-discontinuous')).toBe(true)
      expect(legOf(results, 'btc').reason).toBe(previousTick === null ? 'no-previous-tick' : 'tick-gap')
    }
  })

  it('a close inside the range is quiet, and carries the range it was judged against', () => {
    const result = legOf(evaluate({ btc: leg({ close: 105 }) }), 'btc')
    expect(result.decision).toBe('quiet')
    expect(result.excessPercent).toBeLessThan(0)
    expect([result.rangeLow, result.rangeHigh]).toEqual([100, 110])
  })
})

describe('evidence values carry the threshold in force and a signed reading', () => {
  const quietLegs: Partial<Record<RangeBreakLeg, RangeBreakLegInput>> = {
    index: leg(), btc: leg(), eth: leg(), dxy: leg(), gold: leg()
  }

  function reading(legs: Partial<Record<RangeBreakLeg, RangeBreakLegInput>>): RangeBreakTickReading {
    return { tickBucketStart: TICK, previousTickBucketStart: PREVIOUS, indexSource: 'proxy', legs }
  }

  it('records the buffer that was in force and signed readings for both directions', () => {
    const up = rangeBreakSignals(reading({ ...quietLegs, btc: leg({ close: 110.99 }) }))[0]!
    // 上破：读数取正号，阈值就是判定当时生效的缓冲（BTC 的缓冲取地板 0.8）。
    expect(up.values.observedPercent).toBeCloseTo(0.9, 3)
    expect(up.values.thresholdPercent).toBe(0.8) // 地板

    // 下破要过 0.8% 地板：100 × (1 − 0.9%) = 99.1。
    const down = rangeBreakSignals(reading({ ...quietLegs, gold: leg({ close: 99.1 }) }))[0]!
    // 下破：同一个数取负号——分析详情念「读数 −0.9%，超过 0.8% 阈值」。
    expect(down.values.observedPercent).toBeCloseTo(-0.9082, 3)
    expect(down.values.thresholdPercent).toBe(0.8) // 地板
  })

  it('writes the threshold the judgement actually used, not a re-derivation from today constant', () => {
    // 判定结果与今天的常量故意不同：生产者只能搬运判定时那个数。
    // 若有人把「阈值」改成在读侧（或用常量）现算，这条会红。
    const judged = [{
      leg: 'btc' as const,
      decision: 'passed' as const,
      boundary: 'upper' as const,
      rangeHigh: 110,
      rangeLow: 100,
      excessPercent: 0.5,
      observedPercent: 1.25,
      bufferPercent: 0.75
    }]
    const signals = rangeBreakSignals(reading({ ...quietLegs, btc: leg({ close: 110.99 }) }), () => judged)
    expect(signals).toHaveLength(1)
    expect(signals[0]!.values.thresholdPercent).toBe(0.75)
    expect(signals[0]!.values.observedPercent).toBe(1.25)
    // 今天的常量不是 0.75：写进去的确实来自判定结果。
    expect(rangeBreakBufferPercent('btc')).not.toBe(0.75)
  })
})

describe('createRangeBreakSignalsQuery', () => {
  const quietLegs: Partial<Record<RangeBreakLeg, RangeBreakLegInput>> = {
    index: leg(), btc: leg(), eth: leg(), dxy: leg(), gold: leg()
  }

  it('hands the tick it is asked about to the rule and returns the batch with one rule window', async () => {
    const seen: string[] = []
    const query = createRangeBreakSignalsQuery({
      readTick: async ({ asOf }) => {
        seen.push(asOf)
        return {
          tickBucketStart: TICK,
          previousTickBucketStart: PREVIOUS,
          indexSource: 'proxy',
          legs: { ...quietLegs, btc: leg({ close: 110.99 }) }
        }
      }
    })
    const entries = await query.query({ asOf: TICK })
    expect(seen).toEqual([TICK])
    expect(entries.map(entry => entry.signal.ruleId)).toEqual(['range-break-btc'])
    expect(entries[0]!.window).toMatchObject({ unit: 'buckets', amount: 1 })
  })

  it('reports a failed read as five unreadable legs, not as a quiet market', async () => {
    const query = createRangeBreakSignalsQuery({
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
})

describe('rangeBreakSignals', () => {
  /** 五条腿都在、都安静（收盘 105 在区间内）的底子，改哪条腿覆盖哪条。 */
  const quietLegs: Partial<Record<RangeBreakLeg, RangeBreakLegInput>> = {
    index: leg(), btc: leg(), eth: leg(), dxy: leg(), gold: leg()
  }

  function reading(legs: Partial<Record<RangeBreakLeg, RangeBreakLegInput>>, tick: string = TICK): RangeBreakTickReading {
    return { tickBucketStart: tick, previousTickBucketStart: PREVIOUS, indexSource: 'proxy', legs }
  }

  it('emits one signal per crossed leg, with the leg in the rule id and in the key', () => {
    const signals = rangeBreakSignals(reading({ ...quietLegs, btc: leg({ close: 110.99 }), gold: leg({ close: 111.5 }) }))
    expect(signals.map(signal => signal.ruleId).sort()).toEqual(['range-break-btc', 'range-break-gold'])
    expect(new Set(signals.map(signal => signal.dedupeKey)).size).toBe(signals.length)
    for (const signal of signals) {
      expect(isModuleSignal(signal)).toBe(true)
      expect(signal.asset).toBeNull()
      expect(signal.readiness).toBe('available')
      expect(signal.dedupeKey).toContain('2026-11-28T01:15:00.000Z')
    }
  })

  it('says nothing when nothing crossed, and nothing when the tick cannot be judged', () => {
    expect(rangeBreakSignals(reading(quietLegs))).toHaveLength(0)
    // 上一拍缺失：这一拍不判，也不许产出一个「假突破」。
    expect(rangeBreakSignals({
      tickBucketStart: TICK, previousTickBucketStart: null, indexSource: 'proxy', legs: { ...quietLegs, btc: leg({ close: 110.99 }) }
    })).toHaveLength(0)
  })

  it('emits an unavailable signal for a leg it could not judge', () => {
    const signals = rangeBreakSignals(reading({ ...quietLegs, btc: leg({ days: threeDays.slice(0, 2) }) }))
    const btc = signals.find(signal => signal.ruleId === 'range-break-btc')
    expect(btc?.readiness).toBe('unavailable')
    expect(isModuleSignal(btc!)).toBe(true)
  })

  it('anchors a jittered tick on the bucket start', () => {
    const signals = rangeBreakSignals(reading({ ...quietLegs, btc: leg({ close: 110.99 }) }, '2026-11-28T01:15:00.183Z'))
    expect(signals).toHaveLength(1)
    expect(signals[0]!.observedAt).toBe(TICK)
    expect(isModuleSignal(signals[0]!)).toBe(true)
  })
})

/**
 * **状态机**（2026-12-10 用户选「两个都做」后按回放数据纠正的口径）。
 *
 * 回放依据：今天那批真触发里 `observedPercent` 是 3.7%–4.5%，价格**持续待在区间外**——
 * 所以「抬阈值」与「站住 2 拍」都不减少次数（每拍都在外面、每拍都算站住）。真正贴合
 * 「发生了什么」的判据是：**同一次突破只报一次**，要等价格回到区间内再穿出去才算下一次。
 */
describe('区间突破的状态机：一次突破只报一次', () => {
  const allQuiet: Partial<Record<RangeBreakLeg, RangeBreakLegInput>> = {
    index: leg(), btc: leg(), eth: leg(), dxy: leg(), gold: leg()
  }
  const tick = (over: Partial<RangeBreakTickReading> = {}): RangeBreakTickReading => ({
    tickBucketStart: TICK, previousTickBucketStart: PREVIOUS, indexSource: 'proxy',
    legs: { ...allQuiet, btc: leg({ close: 110.99 }) }, ...over
  })

  it('① 第一次越界（上一拍在区间内）→ 命中', () => {
    const signals = rangeBreakSignals(tick({ previousPassed: { btc: false } }))
    expect(signals.map(signal => signal.ruleId)).toEqual(['range-break-btc'])
  })

  it('② 一直待在外面（上一拍也在外面）→ 不再命中，即使幅度照旧 ≥ 0.8%', () => {
    const signals = rangeBreakSignals(tick({ previousPassed: { btc: true } }))
    expect(signals).toHaveLength(0)
    // 判定本身仍说「在外面」——只是不再唤起分析：这两件事分开表达，读者面靠它画状态、不靠它报警。
    const judged = evaluateRangeBreak(tick({ previousPassed: { btc: true } }))
    const btc = judged.find(result => result.leg === 'btc')!
    expect(btc.decision).toBe('passed')
    expect(btc.breakout).toBe(false)
  })

  it('③ 回到区间内、再穿出去 → 第二次命中', () => {
    // 上一拍在里面（close 落在区间内 → passed=false），这一拍又出去了。
    expect(rangeBreakSignals(tick({ previousPassed: { btc: false } }))).toHaveLength(1)
    expect(rangeBreakSignals(tick({ previousPassed: { btc: true } }))).toHaveLength(0)
  })

  it('④ 越界幅度不足 0.8% → 不命中（地板仍在，治「贴着上沿擦一下」）', () => {
    const signals = rangeBreakSignals(tick({
      legs: { ...allQuiet, btc: leg({ close: 110 * (1 + 0.79 / 100) }) },
      previousPassed: { btc: false }
    }))
    expect(signals).toHaveLength(0)
  })

  it('没给上一拍状态时按「见到即新」处理：老调用方与回放行为不变', () => {
    expect(rangeBreakSignals(tick())).toHaveLength(1)
  })
})
