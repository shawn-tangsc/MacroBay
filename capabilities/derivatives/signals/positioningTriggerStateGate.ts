import type { ModuleSignal } from '@capabilities/shared-contracts'

import type { PositioningTierReading, PositioningTriggerHit } from '../analysis/positioningTriggerEvaluation'
import { liquidationHintPolicy } from '../contracts/openInterestPositioning'

import {
  isPositioningHighAttentionExitHit,
  isPositioningHighAttentionHit,
  isPositioningHighAttentionSignal,
  positioningLiquidationGeneralPolicy
} from './positioningHighAttention'

export {
  isPositioningHighAttentionExitHit,
  isPositioningHighAttentionHit,
  isPositioningHighAttentionSignal,
  positioningHighAttentionPolicy,
  positioningLiquidationGeneralPolicy
} from './positioningHighAttention'

/**
 * 戌狗触发的「持续状态签名」闸门（用户 2026-12-27，10:38 粗化；11:05/11:18 加必达档与滞回）。
 *
 * 真实危险度「必达」档（isPositioningHighAttentionHit）不受签名闸门压、不受 1h 冷却拦：
 * 强平带距带 <=0.50% 或带厚 >=40%；结算前预估/拥挤/新多/新空各自 high；oi-flush/
 * funding-sign-flip 各自 severity high。必达档进入用严格门槛，退出用更宽门槛（liq：距带
 * >0.80% 且带厚 <30%），只有连续严格桶才每桶重复发；阈值间来回抖的桶不发、不退出。
 * 非必达档才走下面的粗粒度状态签名去重，同 rule+asset 签名没变不再产信号：
 * - 强平带只看自身规则状态：资产 + 距离档（<=1.5 / <=3 / >3 离开）+ 带厚粗档
 *   （10-25 / 25-40 / >=40）+ 强度；**不含**仓位档组合、5pp 步长与单独的带方向翻转——
 *   回放 12-27 08:40–10:40 实测方向（最近带在上/下）每 15 分钟翻一次（4/4 次变化都来自它），
 *   方向单独翻转不构成新的风险状态；仓位档变化由 new-long/new-short/short-covering 与跨档规则各自负责；
 * - 结算前费率只看自身规则状态：符号（预估/上次）+ 预估费率档 + 强度（窗口推进本身不再触发）；
 * - 拥挤看多空边 + 强度；象限类看强度；背离看两边符号 + 强度；
 * - 确认规则看规则方向/drop 档/翻转符号 + 强度；跨档按 crossed 组合 + 结果档位签名，
 *   并按资产记 6h 最短间隔（纯距离档变化不触发跨档，强平带规则自己负责）；
 * - 条件离开（不再命中）时清掉该 rule+asset 签名，下一次重新进入会再发。
 *
 * 持久化只有两个字段：`emitted`（producer 真正产的信号）与 `seen`（zsh 流水已记的命中），
 * 互不覆盖；写入经同一个串行队列，测试/无文件时用内存实现。
 */
export type PositioningTriggerSignatureStore = Readonly<{
  updateEmitted: <T>(
    update: (current: Readonly<Record<string, string>>) => Readonly<{
      next: Readonly<Record<string, string>>
      result: T
    }>
  ) => Promise<T>
  updateSeen: <T>(
    update: (current: Readonly<Record<string, string>>) => Readonly<{
      next: Readonly<Record<string, string>>
      result: T
    }>
  ) => Promise<T>
  /** 必达档滞回状态：rule|asset -> 'strict'（连续严格达标）/ 'band'（阈值间等待退出）。 */
  updateAttention: <T>(
    update: (current: Readonly<Record<string, string>>) => Readonly<{
      next: Readonly<Record<string, string>>
      result: T
    }>
  ) => Promise<T>
  /** 非必达强平带的上一桶档位与最短间隔状态。 */
  updateLiquidation: <T>(
    update: (current: Readonly<Record<string, string>>) => Readonly<{
      next: Readonly<Record<string, string>>
      result: T
    }>
  ) => Promise<T>
  /** 跨档信号按资产记上次真正发出的桶（6h 最短间隔）。 */
  updateCross: <T>(
    update: (current: Readonly<Record<string, string>>) => Readonly<{
      next: Readonly<Record<string, string>>
      result: T
    }>
  ) => Promise<T>
}>

export type PositioningTriggerStateGate = Readonly<{
  store: PositioningTriggerSignatureStore
}>

let configured: PositioningTriggerStateGate | undefined

export function configurePositioningTriggerStateGate(gate: PositioningTriggerStateGate | undefined): void {
  configured = gate
}

export function currentPositioningTriggerStateGate(): PositioningTriggerStateGate | undefined {
  return configured
}

/** 进程内/测试用：按字段存一份签名 map，支持共享给 producer / runner / 确认规则。 */
export function createMemoryPositioningTriggerSignatureStore(
  initial: Readonly<{ emitted?: Readonly<Record<string, string>>; seen?: Readonly<Record<string, string>> }> = {}
): PositioningTriggerSignatureStore {
  const state = {
    emitted: { ...(initial.emitted ?? {}) } as Record<string, string>,
    seen: { ...(initial.seen ?? {}) } as Record<string, string>,
    attention: {} as Record<string, string>,
    liquidation: {} as Record<string, string>,
    cross: {} as Record<string, string>
  }
  const update = <T>(
    field: 'emitted' | 'seen' | 'attention' | 'liquidation' | 'cross',
    updater: (current: Readonly<Record<string, string>>) => Readonly<{
      next: Readonly<Record<string, string>>
      result: T
    }>
  ): Promise<T> => {
    const { next, result } = updater({ ...state[field] })
    state[field] = { ...next }
    return Promise.resolve(result)
  }
  return {
    updateEmitted: updater => update('emitted', updater),
    updateSeen: updater => update('seen', updater),
    updateAttention: updater => update('attention', updater),
    updateLiquidation: updater => update('liquidation', updater),
    updateCross: updater => update('cross', updater)
  }
}

export const POSITIONING_LEADING_TRIGGER_RULE_IDS = Object.freeze([
  'crowd-buildup',
  'liq-band-near',
  'funding-pre-settlement',
  'new-long',
  'new-short',
  'short-covering',
  'divergence',
  'positioning-reading-cross'
] as const)

/**
 * 跨档日常读数按一般状态变化处理（用户 2026-12-27「感觉很重复」）：
 * - 不再无条件带 `stateChanged=1`，交给平台 1h 冷却；
 * - 同资产最少 18h 才再发（192 桶回放：只留仓位/费率档且 18h → 2.0 条/天）；
 * - 跨档只保留仓位档（position-state-change）与费率档（funding-tier-change）：
 *   距离档 close↔far 由 liq-band-near 的必达/12h 一般档负责，OI/多空比分位档只作慢变量，
 *   三类都不再单独触发跨档 AI 推送。
 */
export const positioningReadingCrossPolicy = Object.freeze({
  minimumIntervalMs: 18 * 60 * 60 * 1_000,
  excludedCrosses: Object.freeze([
    'distance-tier-change',
    'open-interest-percentile-tier-change',
    'ratio-percentile-tier-change'
  ] as const)
})

export const POSITIONING_OI_CONFIRM_RULE_IDS = Object.freeze([
  'oi-liquidation-proxy',
  'oi-short-liquidation-proxy'
] as const)

export const POSITIONING_FUNDING_CONFIRM_RULE_IDS = Object.freeze([
  'funding-sign-flip'
] as const)

export function positioningTriggerSignatureKey(ruleId: string, asset: 'BTC' | 'ETH'): string {
  return `${ruleId}|${asset}`
}

function signOf(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return 'na'
  return value > 0 ? 'pos' : value < 0 ? 'neg' : 'zero'
}

function distanceTierOf(distancePct: number | undefined): string {
  if (distancePct === undefined || !Number.isFinite(distancePct)) return 'unknown'
  const distance = Math.abs(distancePct)
  if (distance <= 1.5) return 'high'
  if (distance <= 3) return 'medium'
  return 'away'
}

function thicknessTierOf(share: number | undefined): string {
  if (share === undefined || !Number.isFinite(share)) return 'unknown'
  if (share < 25) return '10-25'
  if (share < 40) return '25-40'
  return '40+'
}

function estimateRateTierOf(estimatedPct: number | undefined): string {
  if (estimatedPct === undefined || !Number.isFinite(estimatedPct)) return 'unknown'
  const abs = Math.abs(estimatedPct)
  if (abs >= 0.03) return 'crowded'
  if (abs >= 0.004) return 'flip'
  return 'small'
}

/** 一条先行命中的完整状态签名（不含 observedAt/bucket：持续状态跨桶应相同）。 */
export function positioningTriggerSignatureOf(hit: PositioningTriggerHit): string {
  switch (hit.triggerType) {
    case 'liq-band-near':
      return [
        'liq-band-near', `asset=${hit.asset}`,
        `dist=${distanceTierOf(hit.values.distancePct)}`,
        `thick=${thicknessTierOf(hit.values.thicknessShare)}`,
        `strength=${hit.strength}`
      ].join('|')
    case 'funding-pre-settlement':
      return [
        'funding-pre-settlement', `asset=${hit.asset}`,
        `sign=${signOf(hit.values.estimatedFundingRatePct)}/${signOf(hit.values.previousFundingRatePct)}`,
        `rate=${estimateRateTierOf(hit.values.estimatedFundingRatePct)}`,
        `strength=${hit.strength}`
      ].join('|')
    case 'crowd-buildup':
      return [
        'crowd-buildup', `asset=${hit.asset}`,
        `side=${hit.side ?? 'none'}`,
        `strength=${hit.strength}`
      ].join('|')
    case 'divergence':
      return [
        'divergence', `asset=${hit.asset}`,
        `top=${signOf(hit.values.topPositionsChangePct)}`,
        `all=${signOf(hit.values.allAccountsChangePct)}`,
        `strength=${hit.strength}`
      ].join('|')
    default:
      return [hit.triggerType, `asset=${hit.asset}`, `strength=${hit.strength}`].join('|')
  }
}

/** 跨档信号签名：crossed 组合 + 结果档位；同组合同结果只发一次，不因每桶重算就重发。 */
export function positioningCrossSignatureOf(
  asset: 'BTC' | 'ETH',
  crossed: readonly string[],
  tier: PositioningTierReading
): string {
  return [
    'positioning-reading-cross', `asset=${asset}`,
    `cross=${[...new Set(crossed)].sort().join(',')}`,
    `state=${tier.positionState.state}`,
    `funding=${tier.fundingTier}`,
    `distance=${tier.distanceTier}`,
    `oi=${tier.openInterestPercentileTier}`,
    `ratio=${tier.ratioPercentileTier}`
  ].join('|')
}

/** 确认规则（oi-flush/funding-sign-flip）的状态签名：方向/翻转符号 + drop 档 + 强度（不跟仓位档抖动）。 */
export function positioningConfirmSignalSignatureOf(signal: ModuleSignal): string {
  const asset = signal.asset === null ? 'market' : signal.asset.toUpperCase()
  if (signal.ruleId === 'funding-sign-flip') {
    return [
      signal.ruleId, `asset=${asset}`,
      `turned=${signOf(signal.values.turnedSign)}`,
      `strength=${signal.severity}`
    ].join('|')
  }
  const dropAbs = Math.abs(signal.values.dropPct ?? Number.NaN)
  const dropTier = Number.isFinite(dropAbs) && dropAbs >= Math.abs(liquidationHintPolicy.strongDropPct)
    ? 'strong'
    : Number.isFinite(dropAbs) && dropAbs >= Math.abs(liquidationHintPolicy.dropPct)
      ? 'normal'
      : 'below'
  return [signal.ruleId, `asset=${asset}`, `drop=${dropTier}`, `strength=${signal.severity}`].join('|')
}

/**
 * 一次状态闸门更新：把当前活跃的 entries 与上次已发比较，只返回签名变化（或首次）的值，
 * 并清掉本规则集合里不再活跃的 key。存储写失败按 fail-open 返回全部当前 entries（宁可多一次，
 * 不静默丢信号）。
 */
export async function gatePositioningTriggerSignatures<T>(input: Readonly<{
  store: PositioningTriggerSignatureStore
  field: 'emitted' | 'seen'
  ruleIds: readonly string[]
  entries: readonly Readonly<{ key: string; signature: string; value: T; suppress?: boolean }>[]
}>): Promise<readonly T[]> {
  const owned = new Set(input.ruleIds)
  const entriesByKey = new Map(input.entries.map(entry => [entry.key, entry]))
  const update = (
    current: Readonly<Record<string, string>>
  ): Readonly<{ next: Readonly<Record<string, string>>; result: readonly T[] }> => {
    const next: Record<string, string> = { ...current }
    for (const key of Object.keys(next)) {
      const separator = key.indexOf('|')
      const ruleId = separator < 0 ? key : key.slice(0, separator)
      if (owned.has(ruleId) && !entriesByKey.has(key)) delete next[key]
    }
    const emitted: T[] = []
    for (const entry of entriesByKey.values()) {
      if (next[entry.key] !== entry.signature) {
        next[entry.key] = entry.signature
        if (entry.suppress !== true) emitted.push(entry.value)
      }
    }
    return { next, result: emitted }
  }
  try {
    return input.field === 'emitted'
      ? await input.store.updateEmitted(update)
      : await input.store.updateSeen(update)
  } catch {
    return [...entriesByKey.values()].map(entry => entry.value)
  }
}

/** 所有会交给 AI 的「状态变化」信号带同一个数值标记；平台冷却据此放行（不改共享信号形状）。 */
export function withPositioningStateChanged<T extends ModuleSignal>(signal: T): T {
  return Object.freeze({
    ...signal,
    values: Object.freeze({ ...signal.values, stateChanged: 1 })
  })
}

/**
 * 确认规则（oi-flush / funding-sign-flip）的同一状态签名闸门；读不到的信号原样转出。
 * 强档（severity high）走必达档：同状态每个桶都发、不写 emitted；高↔中抖动走滞回，
 * 只有连续严格强档才每次发；规则不再命中（读成功但信号为空/该键缺失）才清 attention。
 */
export async function filterPositioningConfirmSignals<ModuleId extends string>(input: Readonly<{
  signals: readonly ModuleSignal<ModuleId>[]
  ruleIds: readonly string[]
  store: PositioningTriggerSignatureStore
}>): Promise<readonly ModuleSignal<ModuleId>[]> {
  const available = input.signals.filter(signal => signal.readiness === 'available' && signal.asset !== null)
  if (available.length === 0) {
    // 读成功但规则没命中（signals 为空）：清掉本规则签名/必达档，下一次重新命中的状态才不会被旧签名压住；
    // 读不到（signals 只有 unavailable）时保留上次状态，等读数恢复。
    if (input.signals.length === 0) {
      await input.store.updateAttention(current => {
        const next: Record<string, string> = { ...current }
        const owned = new Set(input.ruleIds)
        for (const key of Object.keys(next)) {
          const ruleId = key.slice(0, key.indexOf('|'))
          if (owned.has(ruleId)) delete next[key]
        }
        return { next, result: undefined }
      })
      await gatePositioningTriggerSignatures({ store: input.store, field: 'emitted', ruleIds: input.ruleIds, entries: [] })
    }
    return input.signals
  }
  const byKey = new Map<string, { signal: ModuleSignal<ModuleId>; marked: ModuleSignal<ModuleId>; key: string }>()
  for (const signal of available) {
    const asset = signal.asset === 'btc' ? 'BTC' : 'ETH'
    const key = positioningTriggerSignatureKey(signal.ruleId, asset)
    byKey.set(key, { signal, marked: withPositioningStateChanged(signal), key })
  }
  const decisions = await input.store.updateAttention(current => {
    const next: Record<string, string> = { ...current }
    const owned = new Set(input.ruleIds)
    for (const key of Object.keys(next)) {
      const ruleId = key.slice(0, key.indexOf('|'))
      if (owned.has(ruleId) && !byKey.has(key)) delete next[key]
    }
    const result: Array<Readonly<{ key: string; decision: 'critical' | 'normal' | 'suppress' }>> = []
    for (const [key, entry] of byKey) {
      const previous = next[key]
      const enter = isPositioningHighAttentionSignal(entry.signal)
      if (previous === undefined) {
        if (enter) {
          next[key] = 'strict'
          result.push({ key, decision: 'critical' })
        } else {
          result.push({ key, decision: 'normal' })
        }
      } else if (enter) {
        next[key] = 'strict'
        result.push({ key, decision: previous === 'strict' ? 'critical' : 'suppress' })
      } else {
        next[key] = 'band'
        result.push({ key, decision: 'suppress' })
      }
    }
    return { next, result }
  })
  const criticalByKey = new Map<string, ModuleSignal<ModuleId>>()
  const entries = new Map<string, Readonly<{ key: string; signature: string; value: ModuleSignal<ModuleId> }>>()
  for (const { key, decision } of decisions) {
    const entry = byKey.get(key)!
    if (decision === 'critical') {
      criticalByKey.set(key, entry.marked)
    } else if (decision === 'normal') {
      entries.set(key, { key, signature: positioningConfirmSignalSignatureOf(entry.signal), value: entry.marked })
    }
  }
  const emitted = await gatePositioningTriggerSignatures({
    store: input.store, field: 'emitted', ruleIds: input.ruleIds, entries: [...entries.values()]
  })
  const emittedSet = new Set(emitted)
  const emittedByKey = new Map<string, ModuleSignal<ModuleId>>()
  for (const [key, entry] of entries) {
    if (emittedSet.has(entry.value)) emittedByKey.set(key, entry.value)
  }
  const returnedKeys = new Set<string>()
  return Object.freeze(input.signals.flatMap(signal => {
    if (signal.readiness !== 'available' || signal.asset === null) return [signal]
    const key = positioningTriggerSignatureKey(signal.ruleId, signal.asset === 'btc' ? 'BTC' : 'ETH')
    const marked = criticalByKey.get(key) ?? emittedByKey.get(key)
    if (marked === undefined || returnedKeys.has(key)) return []
    returnedKeys.add(key)
    return [marked]
  }))
}

export type PositioningAttentionDecision = 'critical' | 'normal' | 'suppress' | 'exit'

/** 先行触发必达档滞回：把当前候选与持久 attention 比一比，返回每个候选的处置。 */
export async function classifyPositioningLeadingAttention<T extends Readonly<{ key: string; hit: PositioningTriggerHit }>>(input: Readonly<{
  store: PositioningTriggerSignatureStore
  ruleIds: readonly string[]
  candidates: readonly T[]
}>): Promise<readonly Readonly<{ candidate: T; decision: PositioningAttentionDecision }>[]> {
  const candidateKeys = new Set(input.candidates.map(candidate => candidate.key))
  const owned = new Set(input.ruleIds)
  return input.store.updateAttention(current => {
    const next: Record<string, string> = { ...current }
    for (const key of Object.keys(next)) {
      const separator = key.indexOf('|')
      const ruleId = separator < 0 ? key : key.slice(0, separator)
      if (owned.has(ruleId) && !candidateKeys.has(key)) delete next[key]
    }
    const result: Array<Readonly<{ candidate: T; decision: PositioningAttentionDecision }>> = []
    for (const candidate of input.candidates) {
      const previous = next[candidate.key]
      const enter = isPositioningHighAttentionHit(candidate.hit)
      const exit = isPositioningHighAttentionExitHit(candidate.hit)
      if (previous === undefined) {
        if (enter) {
          next[candidate.key] = 'strict'
          result.push({ candidate, decision: 'critical' })
        } else {
          result.push({ candidate, decision: 'normal' })
        }
      } else if (exit) {
        delete next[candidate.key]
        result.push({ candidate, decision: 'exit' })
      } else if (enter) {
        next[candidate.key] = 'strict'
        result.push({ candidate, decision: previous === 'strict' ? 'critical' : 'suppress' })
      } else {
        next[candidate.key] = 'band'
        result.push({ candidate, decision: 'suppress' })
      }
    }
    return { next, result }
  })
}

export type PositioningLiquidationTier = 'high' | 'medium' | 'none'

type PositioningLiquidationState = Readonly<{ bucketMs: number; tier: PositioningLiquidationTier; lastPushAt: number }>

function parseLiquidationState(raw: string | undefined): PositioningLiquidationState | undefined {
  if (raw === undefined) return undefined
  try {
    const value = JSON.parse(raw) as Partial<PositioningLiquidationState>
    if (typeof value.bucketMs !== 'number' || typeof value.lastPushAt !== 'number') return undefined
    const tier = value.tier === 'high' || value.tier === 'medium' || value.tier === 'none' ? value.tier : undefined
    return tier === undefined ? undefined : { bucketMs: value.bucketMs, tier, lastPushAt: value.lastPushAt }
  } catch {
    return undefined
  }
}

/** 非必达强平带：转 1.5% 距离档或从 ≤1.5% 离开到 1.5–3% 时发；同资产 12h 间隔；同桶修订不算新桶。 */
export async function classifyPositioningLiquidationGeneral(input: Readonly<{
  store: PositioningTriggerSignatureStore
  bucketMs: number
  entries: Readonly<Record<'BTC' | 'ETH', Readonly<{ tier: PositioningLiquidationTier; eligible: boolean }>>>
}>): Promise<Readonly<Record<'BTC' | 'ETH', boolean>>> {
  const interval = positioningLiquidationGeneralPolicy.minimumIntervalMs
  return input.store.updateLiquidation(current => {
    const next: Record<string, string> = { ...current }
    const result: Record<'BTC' | 'ETH', boolean> = { BTC: false, ETH: false }
    for (const asset of ['BTC', 'ETH'] as const) {
      const key = positioningTriggerSignatureKey('liq-band-near', asset)
      const entry = input.entries[asset]
      const previous = parseLiquidationState(next[key])
      let emit = false
      if (entry.eligible && (previous === undefined || previous.bucketMs !== input.bucketMs)) {
        const trigger = entry.tier === 'high'
          ? (previous === undefined || previous.tier !== 'high')
          : entry.tier === 'medium' && previous !== undefined && previous.tier === 'high'
        const lastPushAt = previous?.lastPushAt ?? 0
        if (trigger && input.bucketMs - lastPushAt >= interval) emit = true
      }
      const lastPushAt = emit ? input.bucketMs : (previous?.lastPushAt ?? 0)
      next[key] = JSON.stringify({ bucketMs: input.bucketMs, tier: entry.tier, lastPushAt })
      result[asset] = emit
    }
    return { next, result }
  })
}
