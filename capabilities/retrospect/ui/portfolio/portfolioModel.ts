/**
 * 驾驶舱持仓视图的纯展示模型（B2-4）：金额/相对比例/交易所标签/连接摘要，不存取数、不造数。
 */
import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'

import type { ExchangeSlotView, RetrospectStateView } from '../../contracts/connectionState'
import type {
  DerivativePosition,
  ExcludedSource,
  PortfolioConnectionView,
  TotalComponent
} from '../../contracts/portfolioSnapshot'
import { addMoney, type Money } from '../../domain/money'
import { formatPercent } from '../format/retrospectDisplayFormat'

export function sumNullable(values: readonly (Money | null)[]): Readonly<{ value: Money | null; partial: boolean }> {
  if (values.length === 0) return { value: null, partial: false }
  if (values.some((value) => value === null)) return { value: null, partial: true }
  let sum: Money = '0'
  try {
    for (const value of values) sum = addMoney(sum, value!)
    return { value: sum, partial: false }
  } catch {
    return { value: null, partial: true }
  }
}

/** 多空/合约的展示名：默认走通用「合约」，两所专属叫法按 exchangeId 查两语键。 */
export function contractMarketLabel(
  t: (key: string, params?: Readonly<Record<string, string | number>>) => string,
  exchangeId: string
): string {
  const key = `retrospect.portfolio.market.contract.${exchangeId}`
  return t(key) === key ? t('retrospect.portfolio.contractSection') : t(key)
}

export function walletLabel(
  t: (key: string) => string,
  wallet: string | undefined
): string | null {
  if (wallet === undefined) return null
  if (wallet === 'trading') return t('retrospect.portfolio.walletTrade')
  if (wallet === 'funding') return t('retrospect.portfolio.walletFund')
  return wallet
}

function decimalScaled(value: string): Readonly<{ digits: bigint; scale: number }> | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/u.exec(value)
  if (match === null) return null
  const negative = match[1] === '-'
  const fraction = match[3] ?? ''
  const digits = BigInt(`${match[2]}${fraction}`)
  return { digits: negative ? -digits : digits, scale: fraction.length }
}

/** 距强平价的百分比缓冲（仅展示派生值；价格缺失/非法返回 null，不猜；纯十进制计算后走共享 formatter）。 */
export function liquidationBuffer(mark: string | null, liq: string | null): string | null {
  if (mark === null || liq === null) return null
  const markParts = decimalScaled(mark)
  const liqParts = decimalScaled(liq)
  if (markParts === null || liqParts === null) return null
  const scale = Math.max(markParts.scale, liqParts.scale)
  const markDigits = markParts.digits * 10n ** BigInt(scale - markParts.scale)
  const liqDigits = liqParts.digits * 10n ** BigInt(scale - liqParts.scale)
  if (markDigits <= 0n) return null
  const diff = markDigits > liqDigits ? markDigits - liqDigits : liqDigits - markDigits
  const precision = 10n
  const percentScaled = (diff * 100n * 10n ** precision) / markDigits
  const text = percentScaled.toString().padStart(Number(precision) + 1, '0')
  const percentValue = `${text.slice(0, -Number(precision))}.${text.slice(-Number(precision))}`
  return formatPercent(percentValue)
}

/** 交易所连接信号灯（B2-18）：用 slot + 快照视图只读派生；过期/部分/测试中必须 warn。 */
export function connectionLightTone(
  slot: ExchangeSlotView | undefined,
  view: PortfolioConnectionView | undefined
): CardStatusLightTone {
  if (slot === undefined || slot.connectionId === null || !slot.hasCredentials || !slot.enabled
    || slot.status === 'disabled' || slot.status === 'not-configured') {
    return 'muted'
  }
  if (slot.status === 'failed' || view?.availability === 'unavailable') return 'bad'
  if (
    view === undefined
    || view.availability === 'never-synced'
    || view.availability === 'syncing'
    || view.availability === 'stale'
    || view.availability === 'partial'
    || view.freshness === 'stale'
    || view.snapshotStatus === 'partial'
    || view.lastErrorCode !== null
    || slot.lastError !== null
    || slot.status === 'testing'
  ) {
    return 'warn'
  }
  if (slot.status === 'ready' && view.availability === 'fresh') return 'ok'
  return 'warn'
}

export function slotByConnection(
  state: RetrospectStateView,
  connectionId: string
): ExchangeSlotView | undefined {
  return state.slots.find((slot) => slot.connectionId === connectionId)
}

export function connectionName(
  view: PortfolioConnectionView,
  localize: (text: Readonly<{ 'zh-CN': string; 'en-US': string }>) => string
): string {
  return localize(view.displayName)
}

export function isWalletMissing(view: PortfolioConnectionView): boolean {
  return view.accounts.some((account) => account.kind === 'balances' && account.status !== 'ok')
}

export function componentLabel(
  component: TotalComponent,
  views: ReadonlyMap<string, PortfolioConnectionView>,
  localize: (text: Readonly<{ 'zh-CN': string; 'en-US': string }>) => string
): string {
  const view = views.get(component.connectionId)
  return view === undefined ? component.exchangeId : connectionName(view, localize)
}

/** 原因码的读者可读短句；未覆盖的码回落到通用句，不把内部码印到界面。 */
export function reasonText(
  t: (key: string) => string,
  reason: string
): string {
  const key = `retrospect.portfolio.reason.${reason}`
  const text = t(key)
  return text === key ? t('retrospect.portfolio.reason.other') : text
}

export function reasonsText(
  t: (key: string) => string,
  reasons: readonly string[]
): string {
  const labels = [...new Set(reasons)].map((reason) => reasonText(t, reason))
  return labels.join(t('retrospect.settings.listSeparator'))
}

export function exchangeNameOf(
  views: ReadonlyMap<string, PortfolioConnectionView>,
  slotsById: ReadonlyMap<string, ExchangeSlotView>,
  exchangeId: string,
  localize: (text: Readonly<{ 'zh-CN': string; 'en-US': string }>) => string
): string {
  for (const view of views.values()) if (view.exchangeId === exchangeId) return localize(view.displayName)
  for (const slot of slotsById.values()) if (slot.exchangeId === exchangeId) return localize(slot.displayName)
  return exchangeId
}

export function excludedSourcesText(
  t: (key: string) => string,
  sources: readonly ExcludedSource[],
  nameOf: (exchangeId: string) => string
): string {
  const grouped = new Map<string, string[]>()
  for (const source of sources) {
    const list = grouped.get(source.exchangeId) ?? []
    list.push(source.reason)
    grouped.set(source.exchangeId, list)
  }
  return [...grouped.entries()].map(([exchangeId, reasons]) => {
    const labels = [...new Set(reasons)].map((reason) => reason === 'not-configured'
      ? t('retrospect.settings.status.not-configured')
      : t('retrospect.settings.status.disabled'))
    return `${nameOf(exchangeId)} ${labels.join('/')}`
  }).join(t('retrospect.settings.listSeparator'))
}

/** 合约行里缺失字段的读者可读名（不把 null 当 0）。 */
export function positionMissingFields(
  position: DerivativePosition,
  t: (key: string) => string
): readonly string[] {
  const fields: string[] = []
  if (position.entryPrice === null) fields.push(t('retrospect.portfolio.detailEntry'))
  if (position.markPrice === null) fields.push(t('retrospect.portfolio.detailMark'))
  if (position.initialMargin === null) fields.push(t('retrospect.portfolio.detailMargin'))
  if (position.leverage === null) fields.push(t('retrospect.portfolio.detailLeverage'))
  if (position.liquidationPrice === null) fields.push(t('retrospect.portfolio.detailLiq'))
  return fields
}
