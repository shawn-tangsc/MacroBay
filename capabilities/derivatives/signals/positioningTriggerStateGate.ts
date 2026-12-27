import type { ModuleSignal } from '@capabilities/shared-contracts'

import type { PositioningTierReading, PositioningTriggerHit } from '../analysis/positioningTriggerEvaluation'
import { liquidationHintPolicy } from '../contracts/openInterestPositioning'

/**
 * 戌狗触发的「持续状态签名」闸门（用户 2026-12-27，10:38 粗化）。
 *
 * 同一条规则在同一资产上，只有这次的状态签名与上次已发不同才再产信号：
 * - 强平带只看自身规则状态：资产 + 距离档（<=1.5 / <=3 / >3 离开）+ 带厚粗档
 *   （10-25 / 25-40 / >=40）+ 强度；**不含**仓位档组合、5pp 步长与单独的带方向翻转——
 *   回放 12-27 08:40–10:40 实测方向（最近带在上/下）每 15 分钟翻一次（4/4 次变化都来自它），
 *   方向单独翻转不构成新的风险状态；仓位档变化由 new-long/new-short/short-covering 与跨档规则各自负责；
 * - 结算前费率只看自身规则状态：符号（预估/上次）+ 预估费率档 + 强度（窗口推进本身不再触发）；
 * - 拥挤看多空边 + 强度；象限类看强度；背离看两边符号 + 强度；
 * - 确认规则看规则方向/drop 档/翻转符号 + 强度；跨档按 crossed 组合 + 结果档位签名；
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
    seen: { ...(initial.seen ?? {}) } as Record<string, string>
  }
  const update = <T>(
    field: 'emitted' | 'seen',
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
    updateSeen: updater => update('seen', updater)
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
  entries: readonly Readonly<{ key: string; signature: string; value: T }>[]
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
        emitted.push(entry.value)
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

/** 确认规则（oi-flush / funding-sign-flip）的同一状态签名闸门；读不到的信号原样转出。 */
export async function filterPositioningConfirmSignals<ModuleId extends string>(input: Readonly<{
  signals: readonly ModuleSignal<ModuleId>[]
  ruleIds: readonly string[]
  store: PositioningTriggerSignatureStore
}>): Promise<readonly ModuleSignal<ModuleId>[]> {
  const available = input.signals.filter(signal => signal.readiness === 'available' && signal.asset !== null)
  if (available.length === 0) {
    // 读成功但规则没命中（signals 为空）：清掉本规则签名，下一次重新命中的状态才不会被旧签名压住；
    // 读不到（signals 只有 unavailable）时保留上次签名，等读数恢复。
    if (input.signals.length === 0) {
      await gatePositioningTriggerSignatures({ store: input.store, field: 'emitted', ruleIds: input.ruleIds, entries: [] })
    }
    return input.signals
  }
  const entries = new Map<string, Readonly<{ key: string; signature: string; value: ModuleSignal<ModuleId> }>>()
  for (const signal of available) {
    const asset = signal.asset === 'btc' ? 'BTC' : 'ETH'
    entries.set(positioningTriggerSignatureKey(signal.ruleId, asset), {
      key: positioningTriggerSignatureKey(signal.ruleId, asset),
      signature: positioningConfirmSignalSignatureOf(signal),
      value: withPositioningStateChanged(signal)
    })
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
    const marked = emittedByKey.get(key)
    if (marked === undefined || returnedKeys.has(key)) return []
    returnedKeys.add(key)
    return [marked]
  }))
}
