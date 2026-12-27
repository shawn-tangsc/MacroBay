import { describe, expect, it } from 'vitest'

import { createMemoryPositioningTriggerSignatureStore } from './positioningTriggerStateGate'
import { createOpenInterestSignalQuery } from './openInterestSignalQuery'
import { createFundingSignFlipSignalQuery } from './fundingSignFlipSignalQuery'

const asOf = '2026-10-31T14:45:00.000Z'

describe('确认规则的状态签名闸门', () => {
  it('oi-flush：同仓位档同强度只发一次；仓位档或强度变化再发；同一信号带 stateChanged 标记', async () => {
    const store = createMemoryPositioningTriggerSignatureStore()
    let combo: string | undefined = 'BTC:new-long|ETH:new-long'
    let dropPct = -2.0
    const query = createOpenInterestSignalQuery({
      signatureStore: store,
      readPositionStateCombo: async () => combo,
      readHistory: async () => ({
        state: 'available' as const, asOf, window: '24h' as const, btc: [], eth: [],
        liquidationHints: [{ observedAt: '2026-10-31T14:30:00.000Z', asset: 'btc' as const, direction: 'long' as const, dropPct, volumeMultiple: 3.2, notionalUsd: 7.4e9 }],
        liquidationHintsState: 'available' as const
      })
    })
    const first = await query.query({ asOf })
    expect(first.map(entry => entry.signal.ruleId)).toEqual(['oi-liquidation-proxy'])
    expect(first[0]!.signal.values.stateChanged).toBe(1)

    expect(await query.query({ asOf })).toEqual([])
    // 同一仓位档的数值修订（drop 由 -2.0 到 -2.1 仍是普通档）不重发。
    dropPct = -2.1
    expect(await query.query({ asOf })).toEqual([])
    // 强度升级（普通 → 强）重发。
    dropPct = -3.0
    const upgraded = await query.query({ asOf })
    expect(upgraded.map(entry => entry.signal.ruleId)).toEqual(['oi-liquidation-proxy'])
    expect(upgraded[0]!.signal.severity).toBe('high')
    expect(upgraded[0]!.signal.values.stateChanged).toBe(1)
    // 仓位档变化也重发。
    combo = 'BTC:new-long|ETH:short-covering'
    dropPct = -2.0
    expect((await query.query({ asOf })).map(entry => entry.signal.ruleId)).toEqual(['oi-liquidation-proxy'])
  })

  it('规则不再命中（读成功、空信号）时清签名；重新命中的同一状态可以再发', async () => {
    const store = createMemoryPositioningTriggerSignatureStore()
    let hasHint = true
    const query = createOpenInterestSignalQuery({
      signatureStore: store,
      readPositionStateCombo: async () => 'BTC:new-long|ETH:new-long',
      readHistory: async () => ({
        state: 'available' as const, asOf, window: '24h' as const, btc: [], eth: [],
        ...(hasHint
          ? { liquidationHints: [{ observedAt: '2026-10-31T14:30:00.000Z', asset: 'btc' as const, direction: 'long' as const, dropPct: -2.0, volumeMultiple: 3.2, notionalUsd: 7.4e9 }] }
          : {}),
        liquidationHintsState: 'available' as const
      })
    })
    expect((await query.query({ asOf })).map(entry => entry.signal.ruleId)).toEqual(['oi-liquidation-proxy'])
    expect(await query.query({ asOf })).toEqual([])
    hasHint = false
    expect(await query.query({ asOf })).toEqual([])
    hasHint = true
    expect((await query.query({ asOf })).map(entry => entry.signal.ruleId)).toEqual(['oi-liquidation-proxy'])
  })

  it('funding-sign-flip：同仓位档同翻转方向同强度只发一次；翻转方向变化再发；读不到原样转出不参与签名', async () => {
    const store = createMemoryPositioningTriggerSignatureStore()
    let combo: string | undefined = 'BTC:new-long|ETH:new-long'
    let rates: readonly [number, number] = [0.012, -0.021]
    const query = createFundingSignFlipSignalQuery({
      signatureStore: store,
      readPositionStateCombo: async () => combo,
      readHistory: async () => ({
        state: 'available' as const, asOf,
        btc: [
          { observedAt: '2026-10-30T16:00:00.000Z', ratePercent: rates[0] },
          { observedAt: '2026-10-31T00:00:00.000Z', ratePercent: rates[1] }
        ],
        eth: [
          { observedAt: '2026-10-30T16:00:00.000Z', ratePercent: 0.004 },
          { observedAt: '2026-10-31T00:00:00.000Z', ratePercent: 0.008 }
        ]
      })
    })
    const first = await query.query({ asOf })
    expect(first.map(entry => entry.signal.ruleId)).toEqual(['funding-sign-flip'])
    expect(first[0]!.signal.values.stateChanged).toBe(1)
    expect(await query.query({ asOf })).toEqual([])
    // 翻转方向反过来（正 → 负 变为 负 → 正）是状态变化。
    rates = [-0.012, 0.021]
    const flipped = await query.query({ asOf })
    expect(flipped.map(entry => entry.signal.ruleId)).toEqual(['funding-sign-flip'])
    expect(flipped[0]!.signal.values.stateChanged).toBe(1)
    // 仓位档变化再发。
    combo = 'BTC:long-flushed|ETH:long-flushed'
    rates = [0.012, -0.021]
    expect((await query.query({ asOf })).map(entry => entry.signal.ruleId)).toEqual(['funding-sign-flip'])
  })

  it('读不到时原样透传 unavailable 信号，不污染签名的 emitted 状态', async () => {
    const store = createMemoryPositioningTriggerSignatureStore()
    const query = createFundingSignFlipSignalQuery({
      signatureStore: store,
      readPositionStateCombo: async () => 'BTC:new-long|ETH:new-long',
      readHistory: async () => { throw new Error('store down') }
    })
    const out = await query.query({ asOf })
    expect(out).toHaveLength(2)
    expect(out.every(entry => entry.signal.readiness === 'unavailable')).toBe(true)
  })
})
