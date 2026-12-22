/**
 * 同口径合计（技术设计 §4.2，B2-2）：
 * 合计只在同口径同单位内相加；未配置/停用/已清除历史不进合计（excludedSources），
 * 已配置未停用而缺失/失败/过期/字段不全 → partial/unavailable；缺字段/null 不参与求和，绝不补 0。
 */
import type {
  AccountSnapshot,
  ExcludedSource,
  PortfolioConnectionView,
  PortfolioDerivativeSource,
  PortfolioSlotInput,
  PortfolioSpotSource,
  TotalComponent,
  TotalValue
} from '../contracts/portfolioSnapshot'
import type { Availability, ReasonCode, TotalAvailability } from '../contracts/states'
import { addMoney, type Money } from './money'

export type SectionKind = 'spot' | 'long' | 'short'

export type GroupDraft = {
  asset: string
  spot: PortfolioSpotSource[]
  long: PortfolioDerivativeSource[]
  short: PortfolioDerivativeSource[]
}

export function sideOf(side: 'long' | 'short' | null): 'long' | 'short' {
  return side === 'short' ? 'short' : 'long'
}

/** 同口径合计：只加和、只列可用组成；缺来源/字段 / 过期写原因并标 partial/unavailable。 */
export function buildTotal(input: Readonly<{
  kind: SectionKind
  group: GroupDraft
  slots: readonly PortfolioSlotInput[]
  views: ReadonlyMap<string, PortfolioConnectionView>
  snapshots: ReadonlyMap<string, AccountSnapshot>
  pendingExchanges?: readonly Readonly<{ exchangeId: string }>[]
}>): TotalValue | null {
  const sources = input.kind === 'spot'
    ? input.group.spot
    : input.kind === 'long' ? input.group.long : input.group.short
  if (sources.length === 0) return null

  const excludedSources: ExcludedSource[] = []
  const components: TotalComponent[] = []
  const missing: ReasonCode[] = []
  const units = new Set<string>()
  const addMissing = (reason: ReasonCode): void => {
    if (!missing.includes(reason)) missing.push(reason)
  }
  const accountKind = input.kind === 'spot' ? 'balances' : 'positions'

  for (const slot of input.slots) {
    if (!slot.configured) {
      excludedSources.push({ exchangeId: slot.exchangeId, connectionId: null, reason: 'not-configured' })
      continue
    }
    if (!slot.enabled || slot.connectionId === null) {
      excludedSources.push({ exchangeId: slot.exchangeId, connectionId: slot.connectionId, reason: 'disabled' })
      continue
    }
    const connectionId = slot.connectionId
    const view = input.views.get(connectionId)
    const snapshot = input.snapshots.get(connectionId)
    if (view === undefined) {
      addMissing('not-yet-synced')
      continue
    }
    if (snapshot === undefined) {
      if (view.missingReasons.length === 0) addMissing('not-yet-synced')
      else for (const reason of view.missingReasons) addMissing(reason)
      continue
    }
    if (view.availability === 'never-synced') {
      for (const reason of view.missingReasons) addMissing(reason)
      if (view.missingReasons.length === 0) addMissing('not-yet-synced')
      continue
    }
    if (view.availability === 'unavailable') {
      if (view.missingReasons.length === 0) addMissing('source-unreadable')
      else for (const reason of view.missingReasons) addMissing(reason)
      continue
    }
    if (view.availability === 'stale') addMissing('stale-snapshot')
    if (view.lastErrorCode !== null) addMissing(view.lastErrorCode)
    if (view.historical) {
      excludedSources.push({ exchangeId: slot.exchangeId, connectionId, reason: 'disabled' })
      continue
    }
    const accounts = snapshot.accounts.filter((account) => account.kind === accountKind)
    if (accounts.length === 0) {
      addMissing('source-unreadable')
      continue
    }
    const scopes = new Map<string, typeof accounts>()
    for (const account of accounts) {
      const list = scopes.get(account.accountScope) ?? []
      list.push(account)
      scopes.set(account.accountScope, list)
    }
    for (const scopeAccounts of scopes.values()) {
      let scopeMatched = false
      let scopeHealthy = true
      const scopeHasListedOnlyPositions = input.kind !== 'spot' && scopeAccounts.some((account) =>
        (account.positions ?? []).some((position) =>
          position.baseAsset === null || position.missingReasons.includes('unsupported-market')))
      const failed = scopeAccounts.filter((account) => account.status !== 'ok')
      if (failed.length > 0) {
        for (const account of failed) {
          if (account.missingReasons.length === 0) addMissing('source-unreadable')
          else for (const reason of account.missingReasons) addMissing(reason)
        }
        continue
      }
      for (const account of scopeAccounts) {
        for (const reason of account.missingReasons) {
          addMissing(reason)
          scopeHealthy = false
        }
        const wallet = account.wallet === undefined ? {} : { wallet: account.wallet }
        if (input.kind === 'spot') {
          const matches = (account.balances ?? []).filter((balance) => balance.asset === input.group.asset)
          if (matches.length === 0) continue
          scopeMatched = true
          let value: Money | null = '0'
          let availability: Availability = 'available'
          let nativeInstrumentId: string | null = null
          for (const balance of matches) {
            nativeInstrumentId ??= balance.nativeInstrumentId
            if (balance.total === null) {
              availability = 'unavailable'
              value = null
              continue
            }
            if (value === null) continue
            try {
              value = addMoney(value, balance.total)
            } catch {
              availability = 'unavailable'
              value = null
            }
          }
          if (value === null) addMissing('missing-field')
          components.push({
            exchangeId: view.exchangeId,
            connectionId,
            nativeInstrumentId,
            accountScope: account.accountScope,
            ...wallet,
            value,
            availability,
            freshness: view.freshness
          })
        } else {
          const matches = (account.positions ?? []).filter((position) =>
            position.baseAsset === input.group.asset && sideOf(position.positionSide) === input.kind)
          if (matches.length === 0) continue
          scopeMatched = true
          let value: Money | null = '0'
          let availability: Availability = 'available'
          let nativeInstrumentId: string | null = null
          for (const position of matches) {
            nativeInstrumentId ??= position.nativeInstrumentId
            const unit = position.settlementAsset ?? position.quoteAsset
            if (unit !== null) units.add(unit)
            if (position.availability === 'unavailable' || position.notional === null) {
              availability = 'unavailable'
              value = null
              continue
            }
            if (value === null) continue
            try {
              value = addMoney(value, position.notional)
            } catch {
              availability = 'unavailable'
              value = null
            }
          }
          if (value === null) addMissing('missing-field')
          components.push({
            exchangeId: view.exchangeId,
            connectionId,
            nativeInstrumentId,
            accountScope: account.accountScope,
            ...wallet,
            value,
            availability,
            freshness: view.freshness
          })
        }
      }
      if (!scopeMatched && scopeHealthy && !scopeHasListedOnlyPositions) {
        components.push({
          exchangeId: view.exchangeId,
          connectionId,
          nativeInstrumentId: null,
          accountScope: scopeAccounts[0]!.accountScope,
          value: null,
          availability: 'missing',
          freshness: view.freshness
        })
      }
    }
  }

  for (const pending of input.pendingExchanges ?? []) {
    excludedSources.push({ exchangeId: pending.exchangeId, connectionId: null, reason: 'pending' })
  }
  const mixedUnits = input.kind !== 'spot' && units.size > 1
  if (mixedUnits) addMissing('mixed-settlement-unit')
  const usable = components.filter((component) => component.availability === 'available' && component.value !== null)
  if (usable.length === 0 && missing.length === 0) return null
  let total: Money | null = null
  if (!mixedUnits && usable.length > 0) {
    let sum: Money = '0'
    try {
      for (const component of usable) sum = addMoney(sum, component.value!)
      total = sum
    } catch {
      total = null
    }
  }
  const availability: TotalAvailability = mixedUnits
    ? 'unavailable'
    : missing.length === 0
      ? 'complete'
      : usable.length > 0 ? 'partial' : 'unavailable'
  if (availability === 'unavailable' || mixedUnits) total = null
  const unit = input.kind === 'spot'
    ? 'base-asset'
    : ([...units][0]
      ?? (input.kind === 'long' ? input.group.long : input.group.short)
        .find((source) => source.marginAsset !== null)?.marginAsset
      ?? '')
  return Object.freeze({
    label: 'total' as const,
    caliber: input.kind === 'spot' ? 'spot-quantity' : 'derivative-notional',
    unit,
    total,
    availability,
    components: Object.freeze(components),
    excludedSources: Object.freeze(excludedSources),
    missingReasons: Object.freeze(missing)
  })
}
