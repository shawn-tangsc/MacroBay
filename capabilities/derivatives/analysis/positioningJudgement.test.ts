import { describe, expect, it } from 'vitest'

import {
  positioningJudgementFromFacts,
  positioningPositionStateIds,
  resolvePositionState,
  triggerTypeOf
} from './positioningJudgement'

const fact = (metric: string, subject: string, value: number | string | null, unit: string | null = 'percent', observedAt = '2026-12-24T00:00:00.000Z') => ({
  metric, subject, value, unit, observedAt, asOf: '2026-12-24T00:00:00.000Z', sourceId: 'binance-futures-positioning'
})

describe('position state (五档闭集，代码算)', () => {
  it('has exactly the five states and never undecided', () => {
    expect([...positioningPositionStateIds]).toEqual(['new-long', 'short-covering', 'new-short', 'long-flushed', 'unclear'])
    expect([...positioningPositionStateIds]).not.toContain('undecided')
  })

  it('maps the four quadrants by the signs of OI 24h change and price 24h return', () => {
    expect(resolvePositionState({ openInterestChange24hPct: 1.66, priceReturn24hPct: 3.7 }).state).toBe('new-long')
    expect(resolvePositionState({ openInterestChange24hPct: -3.1, priceReturn24hPct: 2.3 }).state).toBe('short-covering')
    expect(resolvePositionState({ openInterestChange24hPct: 2.6, priceReturn24hPct: -1.8 }).state).toBe('new-short')
    expect(resolvePositionState({ openInterestChange24hPct: -2.8, priceReturn24hPct: -1.1 }).state).toBe('long-flushed')
  })

  it('names the missing leg instead of guessing, and does not fill a zero', () => {
    const noPrice = resolvePositionState({ openInterestChange24hPct: 1.66 })
    expect(noPrice).toEqual({
      state: 'unclear',
      missing: ['price-return-24h'],
      inputs: { openInterestChange24hPct: 1.66 }
    })
    const noOi = resolvePositionState({ priceReturn24hPct: 3.7 })
    expect(noOi).toEqual({
      state: 'unclear',
      missing: ['open-interest-change-24h-pct'],
      inputs: { priceReturn24hPct: 3.7 }
    })
    expect(resolvePositionState({})).toEqual({
      state: 'unclear',
      missing: ['open-interest-change-24h-pct', 'price-return-24h'],
      inputs: {}
    })
    // 恰好为 0 不是「涨 / 跌」：判不出，但不能说缺腿。
    expect(resolvePositionState({ openInterestChange24hPct: 0, priceReturn24hPct: 2 })).toEqual({
      state: 'unclear',
      missing: [],
      reason: 'zero-change',
      inputs: { openInterestChange24hPct: 0, priceReturn24hPct: 2 }
    })
  })
})

describe('trigger type from the run key', () => {
  it('recognises the gate ids, maps the old two rules, and falls back to daily', () => {
    expect(triggerTypeOf('signal.open-interest.crowd-buildup')).toBe('crowd-buildup')
    expect(triggerTypeOf('signal.funding-rate.funding-pre-settlement')).toBe('funding-pre-settlement')
    expect(triggerTypeOf('signal.open-interest.oi-liquidation-proxy')).toBe('oi-flush')
    expect(triggerTypeOf('signal.funding-rate.funding-sign-flip')).toBe('funding-sign-flip')
    expect(triggerTypeOf('manual.refresh')).toBe('daily')
    expect(triggerTypeOf(undefined)).toBe('daily')
  })
})

describe('positioningJudgementFromFacts (X7)', () => {
  const facts = [
    fact('open-interest-notional-usd', 'BTC', 5_254_000_000, 'USD'),
    fact('open-interest-change-24h-pct', 'BTC', 1.66),
    fact('price-return-24h', 'BTC', 3.7),
    fact('funding-rate-percent', 'BTC', 0.007514),
    fact('long-short-ratio-top-position', 'BTC', 1.6476, null),
    fact('open-interest-change-24h-pct', 'ETH', 5.33),
    // ETH 的 price-return-24h 故意不给：判不出、缺 price-return-24h。
    fact('funding-rate-percent', 'ETH', -0.000422)
  ]

  it('returns undefined when the snapshot has no readings at all', () => {
    expect(positioningJudgementFromFacts({ facts: [] })).toBeUndefined()
    expect(positioningJudgementFromFacts({ facts: [fact('change-1d-usd', 'stablecoins', -120_000_000, 'USD')] })).toBeUndefined()
  })

  it('produces the versioned judgement with states, watch, flips, refs, asOf and scope', () => {
    const judgement = positioningJudgementFromFacts({
      facts,
      triggerKey: 'signal.open-interest.oi-liquidation-proxy'
    })!
    expect(judgement.schemaVersion).toBe(1)
    expect(judgement.triggerType).toBe('oi-flush')
    expect(judgement.triggerStrength).toBeNull()
    expect(judgement.positionState.BTC.state).toBe('new-long')
    expect(judgement.positionState.ETH).toEqual({
      state: 'unclear',
      missing: ['price-return-24h'],
      inputs: { openInterestChange24hPct: 5.33 }
    })
    expect(judgement.watch).toHaveLength(3)
    // X4 未给到的读数：四态具名写缺，不填数字、不补 0。
    expect(judgement.watch[0]).toMatchObject({
      readingKey: 'funding-estimated-rate-percent',
      assets: { BTC: { state: 'unavailable', reason: 'not-in-snapshot' } }
    })
    expect(judgement.watch[1]).toMatchObject({
      readingKey: 'open-interest-change-24h-pct',
      assets: { BTC: { state: 'available', value: 1.66, observedAt: '2026-12-24T00:00:00.000Z' } }
    })
    expect(judgement.watch[2]).toMatchObject({
      readingKey: 'liquidation-band-below-distance-pct',
      assets: { BTC: { state: 'unavailable', reason: 'not-in-snapshot' } }
    })
    // BTC 有完整状态 → 两条离开当前象限的条件；ETH 判不出 → 不编条件。
    expect(judgement.flipConditions).toEqual([
      { asset: 'BTC', readingKey: 'open-interest-change-24h-pct', op: 'lte', threshold: 0, intent: 'state-exit' },
      { asset: 'BTC', readingKey: 'price-return-24h', op: 'lte', threshold: 0, intent: 'state-exit' }
    ])
    expect(judgement.readingRefs.map(ref => `${ref.subject}:${ref.metric}`)).toEqual([
      'BTC:open-interest-notional-usd',
      'BTC:open-interest-change-24h-pct',
      'ETH:open-interest-change-24h-pct',
      'BTC:price-return-24h',
      'BTC:funding-rate-percent',
      'ETH:funding-rate-percent',
      'BTC:long-short-ratio-top-position'
    ])
    expect(judgement.asOf).toBe('2026-12-24T00:00:00.000Z')
    expect(judgement.scope).toEqual({ venue: 'binance-usdm-futures', assets: ['BTC', 'ETH'], window: '24h' })
  })

  it('takes the latest reading per (metric, asset) and keeps precision', () => {
    const judgement = positioningJudgementFromFacts({
      facts: [
        ...facts,
        { ...fact('funding-rate-percent', 'BTC', 0.012), observedAt: '2026-12-24T00:08:00.000Z' }
      ]
    })!
    const latestFunding = judgement.readingRefs.find(ref => ref.subject === 'BTC' && ref.metric === 'funding-rate-percent')!
    expect(latestFunding.value).toBe(0.012)
    expect(latestFunding.observedAt).toBe('2026-12-24T00:08:00.000Z')
  })
})
