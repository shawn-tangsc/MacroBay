import { describe, expect, it } from 'vitest'

import { fundingSignFlipPolicy, isFundingSettlementInstant, resolveFundingSignFlip } from './fundingSignFlip'

/** 一个 UTC 8 小时网格上的结算点。 */
const settlement = (iso: string, ratePercent: number) => ({ observedAt: iso, ratePercent })

describe('funding sign flip rule', () => {
  it('reads the agreed B thresholds from one policy object', () => {
    // 用户 2026-11-27 选的 B 档：反转后 |值| ≥ 0.01%/8h 才成立，≥ 0.03%/8h 记 high。
    expect(fundingSignFlipPolicy.floorPct).toBe(0.01)
    expect(fundingSignFlipPolicy.strongPct).toBe(0.03)
    expect(fundingSignFlipPolicy.settlementMs).toBe(8 * 60 * 60 * 1_000)
  })

  it('places only UTC 00 / 08 / 16 on the settlement grid', () => {
    expect(isFundingSettlementInstant('2026-11-27T00:00:00.000Z')).toBe(true)
    expect(isFundingSettlementInstant('2026-11-27T08:00:00.000Z')).toBe(true)
    expect(isFundingSettlementInstant('2026-11-27T16:00:00.000Z')).toBe(true)
    expect(isFundingSettlementInstant('2026-11-27T08:00:30.000Z')).toBe(false)
    expect(isFundingSettlementInstant('2026-11-27T07:00:00.000Z')).toBe(false)
    expect(isFundingSettlementInstant('2026-11-27 08:00:00.000Z')).toBe(false)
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

  it('holds the floor at exactly 0.01% and stays quiet below it', () => {
    const at = (ratePct: number) => resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', 0.02),
      settlement('2026-11-27T00:00:00.000Z', ratePct)
    ])
    expect(at(-0.01).kind).toBe('flip')
    expect(at(-0.0099)).toEqual({ kind: 'quiet', reason: 'below-floor' })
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

  it('refuses a point that is not on the settlement grid', () => {
    expect(resolveFundingSignFlip([
      settlement('2026-11-26T16:00:00.000Z', 0.02),
      settlement('2026-11-27T00:15:00.000Z', -0.02)
    ])).toEqual({ kind: 'unjudgeable', reason: 'off-grid' })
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