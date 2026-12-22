import { describe, expect, it } from 'vitest'

import type { AgentFact } from '@capabilities/briefing/browser'
import type { MarketDivergenceResult } from '../contracts/marketDivergence'
import { pushDivergenceFacts } from './divergenceFactProjection'

const AS_OF = '2026-10-30T12:00:00.000Z'
const at = (hoursAgo: number) => new Date(Date.parse(AS_OF) - hoursAgo * 3_600_000).toISOString()

const divergence: MarketDivergenceResult = {
  state: 'available',
  asOf: AS_OF,
  rows: [{
    pairId: 'liquidity-leverage',
    direction: 'bearish',
    legs: [
      { id: 'stablecoin', value: -1.2, unit: 'percent', observedAt: at(2) },
      { id: 'open-interest', value: 3.4, unit: 'percent', observedAt: at(1) },
      { id: 'funding', value: -0.0032, unit: 'percent-per-8h', observedAt: at(1) }
    ]
  }],
  withheld: [],
  escalated: false
}

describe('pushDivergenceFacts', () => {
  it('adds one fact per diverging pair in the requested domain, dated by its slowest leg', () => {
    const facts: AgentFact[] = []
    const count = pushDivergenceFacts('capital', divergence, AS_OF, facts, ['liquidity-leverage'])
    expect(count).toBe(1)
    expect(facts).toHaveLength(1)
    expect(facts[0]).toMatchObject({
      domain: 'capital',
      subject: 'divergence',
      metric: 'divergence-liquidity-leverage',
      value: 'bearish',
      unit: null,
      sourceId: 'defillama-stablecoins',
      observedAt: at(2)
    })
  })

  it('keeps the escalation fact and counts it, and ignores pairs outside the requested list', () => {
    const facts: AgentFact[] = []
    const count = pushDivergenceFacts(
      'sentiment',
      { ...divergence, escalated: true },
      AS_OF,
      facts,
      ['narrative-price']
    )
    expect(count).toBe(1)
    expect(facts.map(fact => fact.metric)).toEqual(['divergence-escalation'])
  })

  it('adds nothing when there is no divergence — absence is not a zero', () => {
    const facts: AgentFact[] = []
    expect(pushDivergenceFacts('capital', { state: 'empty', asOf: AS_OF, withheld: [], escalated: false }, AS_OF, facts, ['liquidity-leverage'])).toBe(0)
    expect(pushDivergenceFacts('capital', undefined, AS_OF, facts, ['liquidity-leverage'])).toBe(0)
    expect(facts).toEqual([])
  })
})
