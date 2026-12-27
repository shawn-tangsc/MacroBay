import { describe, expect, it } from 'vitest'

import {
  createMemoryPositioningTriggerSignatureStore,
  isPositioningHighAttentionExitHit,
  isPositioningHighAttentionHit,
  isPositioningHighAttentionSignal,
  positioningHighAttentionPolicy,
  positioningReadingCrossPolicy,
  positioningTriggerSignatureOf
} from './positioningTriggerStateGate'
import type { PositioningTriggerHit } from '../analysis/positioningTriggerEvaluation'
import { createOpenInterestSignalQuery } from './openInterestSignalQuery'
import { createFundingSignFlipSignalQuery } from './fundingSignFlipSignalQuery'

const asOf = '2026-10-31T14:45:00.000Z'

describe('先行触发签名粗化（同桶小抖动/仓位档翻动不敏感）', () => {
  const hit = (triggerType: PositioningTriggerHit['triggerType'], overrides: Partial<PositioningTriggerHit> = {}): PositioningTriggerHit => ({
    triggerType, asset: 'BTC', strength: 'high', observedAt: '2026-12-27T01:45:00.000Z',
    bucketMs: 15 * 60_000, moduleId: 'open-interest', values: {}, ...overrides
  })

  it('强平带：距离/带厚小幅抖动（同档）与方向单独翻转不改变签名；距离档/带厚粗档/强度改变才改变', () => {
    const base = hit('liq-band-near', { side: 'below', values: { distancePct: 0.05, thicknessShare: 42.92 } })
    expect(positioningTriggerSignatureOf(hit('liq-band-near', { side: 'below', values: { distancePct: 0.02, thicknessShare: 43.53 } })))
      .toBe(positioningTriggerSignatureOf(base))
    // 方向单独翻转（同一距离档/带厚档/强度）不重发；命中内容仍保留方向。
    expect(positioningTriggerSignatureOf(hit('liq-band-near', { side: 'above', values: { distancePct: 0.02, thicknessShare: 43.53 } })))
      .toBe(positioningTriggerSignatureOf(base))
    expect(positioningTriggerSignatureOf(hit('liq-band-near', { side: 'above', strength: 'medium', values: { distancePct: 2.0, thicknessShare: 43.53 } })))
      .not.toBe(positioningTriggerSignatureOf(base))
    expect(positioningTriggerSignatureOf(hit('liq-band-near', { side: 'below', values: { distancePct: 0.02, thicknessShare: 30 } })))
      .not.toBe(positioningTriggerSignatureOf(base))
  })

  it('结算前费率：窗口从 45m 推进到 15m 不改变签名；符号/费率档/强度改变才改变', () => {
    const facts = { estimatedFundingRatePct: -0.01, previousFundingRatePct: 0.02 }
    const a = hit('funding-pre-settlement', { moduleId: 'funding-rate', bucketMs: 8 * 60 * 60_000, values: { ...facts, minutesToSettlement: 45 } })
    const b = hit('funding-pre-settlement', { moduleId: 'funding-rate', bucketMs: 8 * 60 * 60_000, values: { ...facts, minutesToSettlement: 15 } })
    expect(positioningTriggerSignatureOf(a)).toBe(positioningTriggerSignatureOf(b))
    const signChanged = hit('funding-pre-settlement', { moduleId: 'funding-rate', bucketMs: 8 * 60 * 60_000, values: { estimatedFundingRatePct: 0.01, previousFundingRatePct: 0.02, minutesToSettlement: 15 } })
    expect(positioningTriggerSignatureOf(signChanged)).not.toBe(positioningTriggerSignatureOf(a))
    const crowded = hit('funding-pre-settlement', { moduleId: 'funding-rate', bucketMs: 8 * 60 * 60_000, values: { estimatedFundingRatePct: -0.035, previousFundingRatePct: 0.02, minutesToSettlement: 15 } })
    expect(positioningTriggerSignatureOf(crowded)).not.toBe(positioningTriggerSignatureOf(a))
  })

  it('仓位档翻动不影响强平带/拥挤/背离签名（各自规则状态不变时）', () => {
    // 签名函数已不接收 tiers；同规则状态在不同仓位档组合下得到同一签名。
    const base = hit('crowd-buildup', { side: 'long', strength: 'high', values: { openInterestChange4hPct: 2.4 } })
    expect(positioningTriggerSignatureOf({ ...base, values: { openInterestChange4hPct: 2.5 } }))
      .toBe(positioningTriggerSignatureOf(base))
  })
})

describe('必达/高关注档门槛与滞回退出', () => {
  const hit = (triggerType: PositioningTriggerHit['triggerType'], overrides: Partial<PositioningTriggerHit> = {}): PositioningTriggerHit => ({
    triggerType, asset: 'BTC', strength: 'high', observedAt: '2026-12-27T01:45:00.000Z',
    bucketMs: 15 * 60_000, moduleId: 'open-interest', values: {}, ...overrides
  })

  it('强平带：距带≤0.05% 且 带厚≥30% 进必达；方向不参与；退出需距带>0.35% 或 带厚<20%', () => {
    expect(positioningHighAttentionPolicy.liqBandNear).toEqual({
      distancePct: 0.05, thicknessSharePct: 30, exitDistancePct: 0.35, exitThicknessSharePct: 20
    })
    expect(isPositioningHighAttentionHit(hit('liq-band-near', { side: 'below', values: { distancePct: 0.05, thicknessShare: 30 } }))).toBe(true)
    expect(isPositioningHighAttentionHit(hit('liq-band-near', { side: 'above', values: { distancePct: 0.05, thicknessShare: 30 } }))).toBe(true)
    expect(isPositioningHighAttentionHit(hit('liq-band-near', { values: { distancePct: 0.05, thicknessShare: 29.9 } }))).toBe(false)
    expect(isPositioningHighAttentionHit(hit('liq-band-near', { values: { distancePct: 0.051, thicknessShare: 30 } }))).toBe(false)
    expect(isPositioningHighAttentionHit(hit('liq-band-near', { values: { distancePct: 2.0, thicknessShare: 40 } }))).toBe(false)
    expect(isPositioningHighAttentionExitHit(hit('liq-band-near', { values: { distancePct: 0.35, thicknessShare: 20 } }))).toBe(false)
    expect(isPositioningHighAttentionExitHit(hit('liq-band-near', { values: { distancePct: 0.351, thicknessShare: 20 } }))).toBe(true)
    expect(isPositioningHighAttentionExitHit(hit('liq-band-near', { values: { distancePct: 0.2, thicknessShare: 19.9 } }))).toBe(true)
    expect(isPositioningHighAttentionExitHit(hit('liq-band-near', { values: { distancePct: 0.2, thicknessShare: 20 } }))).toBe(false)
  })

  it('确认规则只有强档（severity high）进必达；普通档不进', () => {
    const signal = (ruleId: string, severity: 'high' | 'medium') => ({
      version: '1', moduleId: ruleId === 'funding-sign-flip' ? 'funding-rate' as const : 'open-interest' as const,
      ruleId, asset: 'btc' as const, severity, observedAt: '2026-12-27T01:45:00.000Z',
      cadence: { kind: 'intraday' as const, bucketMs: 900_000 }, values: {}, dedupeKey: 'k',
      readiness: 'available' as const, triggerOwner: 'module-signal' as const
    })
    expect(isPositioningHighAttentionSignal(signal('oi-liquidation-proxy', 'high'))).toBe(true)
    expect(isPositioningHighAttentionSignal(signal('oi-liquidation-proxy', 'medium'))).toBe(false)
    expect(isPositioningHighAttentionSignal(signal('oi-short-liquidation-proxy', 'high'))).toBe(true)
    expect(isPositioningHighAttentionSignal(signal('funding-sign-flip', 'high'))).toBe(true)
    expect(isPositioningHighAttentionSignal(signal('funding-sign-flip', 'medium'))).toBe(false)
  })

  it('其它规则只有各自最强档进必达；短空回补/背离/跨档不进必达', () => {
    for (const type of ['crowd-buildup', 'funding-pre-settlement', 'new-long', 'new-short'] as const) {
      expect(isPositioningHighAttentionHit(hit(type, { strength: 'high' })), type).toBe(true)
      expect(isPositioningHighAttentionHit(hit(type, { strength: 'medium' })), type).toBe(false)
    }
    for (const type of ['short-covering', 'divergence'] as const) {
      expect(isPositioningHighAttentionHit(hit(type, { strength: 'high' })), type).toBe(false)
    }
  })
})

describe('跨档收紧策略', () => {
  it('只保留仓位档与费率档跨档；同资产最短 18h', () => {
    expect(positioningReadingCrossPolicy).toEqual({
      minimumIntervalMs: 18 * 60 * 60 * 1_000,
      excludedCrosses: [
        'distance-tier-change',
        'open-interest-percentile-tier-change',
        'ratio-percentile-tier-change'
      ]
    })
  })
})

describe('确认规则的状态签名闸门', () => {
  it('oi-flush：一般档同状态只发一次；强档每次发；强↔普通抖动走滞回不反复发；带 stateChanged 标记', async () => {
    const store = createMemoryPositioningTriggerSignatureStore()
    let dropPct = -2.0
    const query = createOpenInterestSignalQuery({
      signatureStore: store,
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
    // 普通档数值小抖（-2.0 → -2.1 仍普通档）不重发。
    dropPct = -2.1
    expect(await query.query({ asOf })).toEqual([])
    // 强度升级进必达档（普通 → 强）重发。
    dropPct = -3.0
    const upgraded = await query.query({ asOf })
    expect(upgraded.map(entry => entry.signal.ruleId)).toEqual(['oi-liquidation-proxy'])
    expect(upgraded[0]!.signal.severity).toBe('high')
    expect(upgraded[0]!.signal.values.stateChanged).toBe(1)
    // 强档持续：同一状态再查仍每次发。
    expect((await query.query({ asOf })).map(entry => entry.signal.ruleId)).toEqual(['oi-liquidation-proxy'])
    // 强→普通进入滞回带：不补一般推送；普通→强回跳（没真正退出）也不再发。
    dropPct = -2.0
    expect(await query.query({ asOf })).toEqual([])
    dropPct = -3.0
    expect(await query.query({ asOf })).toEqual([])
    // 回到强档且连续保持：继续每次发。
    expect((await query.query({ asOf })).map(entry => entry.signal.ruleId)).toEqual(['oi-liquidation-proxy'])
  })

  it('规则不再命中（读成功、空信号）时清签名；重新命中的同一状态可以再发', async () => {
    const store = createMemoryPositioningTriggerSignatureStore()
    let hasHint = true
    const query = createOpenInterestSignalQuery({
      signatureStore: store,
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

  it('funding-sign-flip：同翻转方向同强度只发一次；翻转方向变化再发；读不到原样转出不参与签名', async () => {
    const store = createMemoryPositioningTriggerSignatureStore()
    let rates: readonly [number, number] = [0.012, -0.021]
    const query = createFundingSignFlipSignalQuery({
      signatureStore: store,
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
    // 翻转方向再次变化（负 → 正 回到 正 → 负）也再发。
    rates = [0.012, -0.021]
    expect((await query.query({ asOf })).map(entry => entry.signal.ruleId)).toEqual(['funding-sign-flip'])
  })

  it('读不到时原样透传 unavailable 信号，不污染签名的 emitted 状态', async () => {
    const store = createMemoryPositioningTriggerSignatureStore()
    const query = createFundingSignFlipSignalQuery({
      signatureStore: store,
      readHistory: async () => { throw new Error('store down') }
    })
    const out = await query.query({ asOf })
    expect(out).toHaveLength(2)
    expect(out.every(entry => entry.signal.readiness === 'unavailable')).toBe(true)
  })
})
