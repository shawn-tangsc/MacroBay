/**
 * 驾驶舱顶部「总览」（技术设计 §4.2 / N50）：从同一次读的连接视图派生跨所合计。
 *
 * - 只汇总已配置且启用的连接；未配置/停用/待接入进 excludedSources，不算缺失；
 * - 合约权益合计与未实现盈亏合计各自独立判定；缺数不写 0、不静默少算；
 * - 非 USDT 单位不换算、不相加，记 mixed-settlement-unit；
 * - 现货只给币种/行数覆盖，不估值、不跨币种相加、不给金额合计。
 */
import type {
  AccountSnapshotAccount,
  ExcludedSource,
  ExcludedSourceReason,
  OverviewTotal,
  OverviewTotalComponent,
  PortfolioConnectionView,
  PortfolioOverview,
  PortfolioSlotInput,
  SpotCoverage
} from '../contracts/portfolioSnapshot'
import type { ReasonCode, TotalAvailability } from '../contracts/states'
import { addMoney, compareMoney, isMoney, type Money } from './money'

export const OVERVIEW_TARGET_UNIT = 'USDT'

type TotalField = 'equity' | 'unrealizedPnl'

function summaryAccountOf(view: PortfolioConnectionView): AccountSnapshotAccount | undefined {
  return view.accounts.find((account) => account.kind === 'summary')
    ?? view.accounts.find((account) => account.summary !== undefined && account.summary !== null)
}

function componentOf(
  slot: PortfolioSlotInput,
  view: PortfolioConnectionView | undefined,
  field: TotalField,
  caliber: OverviewTotal['caliber']
): OverviewTotalComponent {
  const connectionId = slot.connectionId ?? ''
  const base = {
    exchangeId: slot.exchangeId,
    connectionId
  }
  const unavailable = (
    freshness: OverviewTotalComponent['freshness'], reasons: readonly ReasonCode[], unit: string | null = null
  ): OverviewTotalComponent => Object.freeze({
    ...base, value: null, unit, availability: 'unavailable', freshness,
    missingReasons: Object.freeze([...new Set(reasons)])
  })
  if (view === undefined) {
    return unavailable('unknown', [slot.lastErrorCode ?? 'not-yet-synced'])
  }
  const reasons: ReasonCode[] = []
  const add = (reason: ReasonCode): void => {
    if (!reasons.includes(reason)) reasons.push(reason)
  }
  if (view.freshness === 'stale') add('stale-snapshot')
  if (view.lastErrorCode !== null) add(view.lastErrorCode)
  if (view.snapshotStatus === null) {
    const own = view.missingReasons.length > 0 ? view.missingReasons : ['not-yet-synced' as const]
    return unavailable(view.freshness, [...own, ...reasons])
  }
  if (view.availability === 'unavailable') {
    const own = view.missingReasons.length > 0 ? view.missingReasons : ['source-unreadable' as const]
    return unavailable(view.freshness, [...own, ...reasons])
  }
  const account = summaryAccountOf(view)
  if (account === undefined) {
    return unavailable(view.freshness, [...reasons, 'source-unreadable'])
  }
  if (account.status !== 'ok') {
    const own = account.missingReasons.length > 0 ? account.missingReasons : ['source-unreadable' as const]
    return unavailable(view.freshness, [...reasons, ...own])
  }
  const summary = account.summary
  if (summary === undefined || summary === null) {
    return unavailable(view.freshness, [...reasons, 'source-unreadable'])
  }
  const value = field === 'equity' ? summary.equity : summary.unrealizedPnl
  const unit = summary.equityAsset
  void caliber
  if (value === null) add('missing-field')
  if (unit === null) {
    add('missing-field')
    add('mixed-settlement-unit')
  } else if (value !== null && unit !== OVERVIEW_TARGET_UNIT) {
    add('mixed-settlement-unit')
  }
  if (value === null || unit === null) {
    return unavailable(view.freshness, reasons, unit)
  }
  return Object.freeze({
    ...base,
    value,
    unit,
    availability: 'available',
    freshness: view.freshness,
    missingReasons: Object.freeze([...reasons])
  })
}

function buildTotal(
  caliber: OverviewTotal['caliber'],
  field: TotalField,
  slots: readonly PortfolioSlotInput[],
  viewByConnection: ReadonlyMap<string, PortfolioConnectionView>
): OverviewTotal {
  const components = slots.map((slot) =>
    componentOf(slot, slot.connectionId === null ? undefined : viewByConnection.get(slot.connectionId), field, caliber))
  const usable = components.filter((component) =>
    component.availability === 'available' && component.unit === OVERVIEW_TARGET_UNIT
    && component.value !== null && isMoney(component.value))
  let total: Money | null = null
  let availability: TotalAvailability = 'unavailable'
  if (usable.length > 0) {
    total = '0'
    for (const component of usable) total = addMoney(total, component.value as string)
    const complete = components.length > 0 && components.every((component) =>
      component.availability === 'available' && component.unit === OVERVIEW_TARGET_UNIT
      && component.value !== null && component.missingReasons.length === 0)
    availability = complete ? 'complete' : 'partial'
  }
  const missingReasons = [...new Set<ReasonCode>(components.flatMap((component) => [...component.missingReasons]))]
  return Object.freeze({
    label: 'total',
    caliber,
    unit: OVERVIEW_TARGET_UNIT,
    total,
    availability,
    components: Object.freeze(components),
    missingReasons: Object.freeze(missingReasons)
  })
}

function buildSpotCoverage(
  slots: readonly PortfolioSlotInput[],
  viewByConnection: ReadonlyMap<string, PortfolioConnectionView>
): SpotCoverage {
  const coins = new Set<string>()
  let rowCount = 0
  let anyReadable = false
  let allComplete = slots.length > 0
  const reasons: ReasonCode[] = []
  const add = (reason: ReasonCode): void => {
    if (!reasons.includes(reason)) reasons.push(reason)
  }
  for (const slot of slots) {
    const view = slot.connectionId === null ? undefined : viewByConnection.get(slot.connectionId)
    if (view === undefined) {
      allComplete = false
      add(slot.lastErrorCode ?? 'not-yet-synced')
      continue
    }
    if (view.snapshotStatus === null) {
      allComplete = false
      for (const reason of view.missingReasons.length > 0 ? view.missingReasons : ['not-yet-synced' as const]) add(reason)
      continue
    }
    if (view.availability === 'unavailable') {
      allComplete = false
      for (const reason of view.missingReasons.length > 0 ? view.missingReasons : ['source-unreadable' as const]) add(reason)
    }
    if (view.freshness === 'stale') {
      allComplete = false
      add('stale-snapshot')
    }
    if (view.lastErrorCode !== null) {
      allComplete = false
      add(view.lastErrorCode)
    }
    const balancesAccounts = view.accounts.filter((account) => account.kind === 'balances')
    if (balancesAccounts.length === 0) {
      allComplete = false
      add('source-unreadable')
      continue
    }
    for (const account of balancesAccounts) {
      if (account.status !== 'ok') {
        allComplete = false
        for (const reason of account.missingReasons.length > 0 ? account.missingReasons : ['source-unreadable' as const]) add(reason)
        continue
      }
      anyReadable = true
      for (const balance of account.balances ?? []) {
        if (balance.total === null || !isMoney(balance.total)) continue
        if (compareMoney(balance.total, '0') > 0) {
          coins.add(balance.asset)
          rowCount += 1
        }
      }
    }
  }
  if (slots.length === 0 || !anyReadable) {
    if (slots.length > 0 && reasons.length === 0) add('source-unreadable')
    return Object.freeze({
      coinCount: null,
      rowCount: null,
      availability: 'unavailable' as const,
      missingReasons: Object.freeze(reasons)
    })
  }
  return Object.freeze({
    coinCount: coins.size,
    rowCount,
    availability: allComplete ? 'complete' as const : 'partial' as const,
    missingReasons: Object.freeze(reasons)
  })
}

export function buildPortfolioOverview(input: Readonly<{
  slots: readonly PortfolioSlotInput[]
  connections: readonly PortfolioConnectionView[]
  pendingExchanges?: readonly Readonly<{ exchangeId: string }>[]
}>): PortfolioOverview {
  const viewByConnection = new Map(input.connections.map((view) => [view.connectionId, view]))
  const excludedSources: ExcludedSource[] = []
  const participating: PortfolioSlotInput[] = []
  for (const slot of input.slots) {
    if (slot.configured && slot.enabled) {
      participating.push(slot)
      continue
    }
    const reason: ExcludedSourceReason = slot.connectionId === null || slot.status === 'not-configured'
      ? 'not-configured' : 'disabled'
    excludedSources.push(Object.freeze({
      exchangeId: slot.exchangeId, connectionId: slot.connectionId, reason
    }))
  }
  for (const pending of input.pendingExchanges ?? []) {
    excludedSources.push(Object.freeze({
      exchangeId: pending.exchangeId, connectionId: null, reason: 'pending' as const
    }))
  }
  return Object.freeze({
    derivativeEquity: buildTotal('derivative-equity', 'equity', participating, viewByConnection),
    derivativeUnrealizedPnl: buildTotal('derivative-unrealized-pnl', 'unrealizedPnl', participating, viewByConnection),
    spotCoverage: buildSpotCoverage(participating, viewByConnection),
    excludedSources: Object.freeze(excludedSources)
  })
}
