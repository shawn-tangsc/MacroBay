import { describe, expect, it } from 'vitest'

import { fundingSignFlipPolicy, isFundingSettlementInstant, resolveFundingSignFlip } from './fundingSignFlip'

/** 一个 UTC 8 小时网格上的结算点。 */
const settlement = (iso: string, ratePercent: number) => ({ observedAt: iso, ratePercent })

describe('funding sign flip rule', () => {
  it('reads the agreed thresholds from one policy object', () => {
    // 用户 2026-11-28 定：地板取实测定档的 0.004%/8h，high 仍是 0.03%/8h（不动）。
    expect(fundingSignFlipPolicy.floorPct).toBe(0.004)
    expect(fundingSignFlipPolicy.strongPct).toBe(0.03)
    expect(fundingSignFlipPolicy.settlementMs).toBe(8 * 60 * 60 * 1_000)
    // 判据是容差，不是整毫秒对齐：网格判据只有一个数，60 秒。
    expect(fundingSignFlipPolicy.settlementToleranceMs).toBe(60 * 1_000)
    // 相邻两点的容差同样一分钟：隔了 16 小时的点不能借它冒充相邻。
    expect(fundingSignFlipPolicy.pairToleranceMs).toBe(60 * 1_000)
  })

  it('places a settlement within 60 seconds of a UTC boundary on the grid', () => {
    expect(isFundingSettlementInstant('2026-11-27T00:00:00.000Z')).toBe(true)
    expect(isFundingSettlementInstant('2026-11-27T08:00:00.000Z')).toBe(true)
    expect(isFundingSettlementInstant('2026-11-27T16:00:00.000Z')).toBe(true)
    // 交易所报送带毫秒抖动、也会晚上几十秒：它们仍是同一个结算点。
    expect(isFundingSettlementInstant('2026-11-27T08:00:00.001Z')).toBe(true)
    expect(isFundingSettlementInstant('2026-11-27T08:00:45.000Z')).toBe(true)
    expect(isFundingSettlementInstant('2026-11-27T07:59:15.000Z')).toBe(true)
    // 超过 60 秒就不是这个结算点了；08:30 也不能被「按分钟取整」蒙混进来。
    expect(isFundingSettlementInstant('2026-11-27T08:01:05.000Z')).toBe(false)
    expect(isFundingSettlementInstant('2026-11-27T08:30:00.000Z')).toBe(false)
    expect(isFundingSettlementInstant('2026-11-27T07:00:00.000Z')).toBe(false)
    expect(isFundingSettlementInstant('2026-11-27 08:00:00.000Z')).toBe(false)
  })

  it('names a jittered settlement by its boundary, not by the reported millisecond', () => {
    const verdict = resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', 0.012),
      settlement('2026-11-27T00:00:00.001Z', -0.021)
    ])
    // 身份取吸附后的边界时刻：同一结算点两次上报毫秒不同，也只会有一个名字。
    expect(verdict).toEqual({
      kind: 'flip',
      observedAt: '2026-11-27T00:00:00.000Z',
      ratePct: -0.021,
      previousRatePct: 0.012,
      turnedSign: -1,
      severity: 'medium'
    })
  })

  it('accepts a settlement 45 seconds late and refuses one 65 seconds late', () => {
    const at = (latestAt: string) => resolveFundingSignFlip([
      settlement('2026-11-27T00:00:00.000Z', 0.02),
      settlement(latestAt, -0.02)
    ])
    expect(at('2026-11-27T08:00:45.000Z').kind).toBe('flip')
    expect(at('2026-11-27T08:01:05.000Z')).toEqual({ kind: 'unjudgeable', reason: 'funding-off-grid' })
  })

  it('calls a sign change a flip when the new value clears the floor', () => {
    const verdict = resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', 0.012),
      settlement('2026-11-27T00:00:00.000Z', -0.021)
    ])
    expect(verdict).toEqual({
      kind: 'flip',
      observedAt: '2026-11-27T00:00:00.000Z',
      ratePct: -0.021,
      previousRatePct: 0.012,
      turnedSign: -1,
      severity: 'medium'
    })
  })

  it('mirrors the direction: negative to positive is the same rule', () => {
    const verdict = resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', -0.004),
      settlement('2026-11-27T00:00:00.000Z', 0.03)
    ])
    expect(verdict.kind).toBe('flip')
    if (verdict.kind === 'flip') expect(verdict.severity).toBe('high')
  })

  it('treats the strong line as high and one tick below it as medium', () => {
    const severityOf = (ratePct: number): string | undefined => {
      const verdict = resolveFundingSignFlip([
        settlement('2026-11-26T16:00:00.000Z', -0.001),
        settlement('2026-11-27T00:00:00.000Z', ratePct)
      ])
      return verdict.kind === 'flip' ? verdict.severity : undefined
    }
    expect(severityOf(0.03)).toBe('high')
    expect(severityOf(0.0299)).toBe('medium')
  })

  it('holds the floor at exactly 0.004% and stays quiet below it', () => {
    const at = (ratePct: number) => resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', 0.02),
      settlement('2026-11-27T00:00:00.000Z', ratePct)
    ])
    expect(at(-0.004).kind).toBe('flip')
    expect(at(-0.0039)).toEqual({ kind: 'quiet', reason: 'below-floor' })
  })

  it('does not call a same-sign pair a flip', () => {
    expect(resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', 0.004),
      settlement('2026-11-27T00:00:00.000Z', 0.008)
    ])).toEqual({ kind: 'quiet', reason: 'not-a-flip' })
  })

  it('does not read a zero point as a sign', () => {
    // 0 → 负 不是「由正转负」：0 没有符号，只能等下一个结算点。
    expect(resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', 0),
      settlement('2026-11-27T00:00:00.000Z', -0.02)
    ])).toEqual({ kind: 'quiet', reason: 'not-a-flip' })
  })

  it('refuses to judge across a missing settlement instead of comparing through it', () => {
    expect(resolveFundingSignFlip([
      settlement('2026-11-26T08:00:00.000Z', 0.02),
      settlement('2026-11-27T00:00:00.000Z', -0.02)
    ])).toEqual({ kind: 'unjudgeable', reason: 'pair-gap' })
  })

  it('refuses a settlement 90 seconds off the boundary in either direction', () => {
    // 同一分钟内算同一结算点；差 90 秒就不是它了，不能靠「差不多」判。
    const at = (latestAt: string) => resolveFundingSignFlip([
      settlement('2026-11-27T00:00:00.000Z', 0.02),
      settlement(latestAt, -0.02)
    ])
    expect(at('2026-11-27T08:01:30.000Z')).toEqual({ kind: 'unjudgeable', reason: 'funding-off-grid' })
    expect(at('2026-11-27T07:58:30.000Z')).toEqual({ kind: 'unjudgeable', reason: 'funding-off-grid' })
  })

  it('refuses a point further than 60 seconds from any settlement boundary', () => {
    expect(resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', 0.02),
      settlement('2026-11-27T00:15:00.000Z', -0.02)
    ])).toEqual({ kind: 'unjudgeable', reason: 'funding-off-grid' })
    // 30 分钟的偏差：按分钟取整会把它放进来，容差不会。
    expect(resolveFundingSignFlip([
      settlement('2026-11-27T00:00:00.000Z', 0.02),
      settlement('2026-11-27T08:30:00.000Z', -0.02)
    ])).toEqual({ kind: 'unjudgeable', reason: 'funding-off-grid' })
  })

  it('does not let a 4-hour or 16-hour settlement borrow the tolerance', () => {
    // 4 小时结算点落在边界外 4 小时：超过容差，判不了。
    expect(resolveFundingSignFlip([
      settlement('2026-11-27T00:00:00.000Z', 0.02),
      settlement('2026-11-27T04:00:00.000Z', -0.02)
    ])).toEqual({ kind: 'unjudgeable', reason: 'funding-off-grid' })
    // 16 小时结算点与 8 小时边界重合，靠配对容差挡：隔了 16 小时就不是相邻两次结算。
    expect(resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', 0.02),
      settlement('2026-11-27T08:00:00.000Z', -0.02)
    ])).toEqual({ kind: 'unjudgeable', reason: 'pair-gap' })
  })

  it('answers insufficient-points when there is only one settlement', () => {
    expect(resolveFundingSignFlip([])).toEqual({ kind: 'unjudgeable', reason: 'insufficient-points' })
    expect(resolveFundingSignFlip([settlement('2026-11-27T00:00:00.000Z', 0.02)]))
      .toEqual({ kind: 'unjudgeable', reason: 'insufficient-points' })
  })

  it('refuses a series whose last two points are not ascending or not readable', () => {
    expect(resolveFundingSignFlip([
      settlement('2026-11-27T00:00:00.000Z', -0.02),
      settlement('2026-11-26T16:00:00.000Z', 0.02)
    ])).toEqual({ kind: 'unjudgeable', reason: 'invalid-point' })
    expect(resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', 0.02),
      settlement('2026-11-27T00:00:00Z', -0.02)
    ])).toEqual({ kind: 'unjudgeable', reason: 'invalid-point' })
    expect(resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', 0.02),
      settlement('2026-11-27T00:00:00.000Z', Number.NaN)
    ])).toEqual({ kind: 'unjudgeable', reason: 'invalid-point' })
  })
})