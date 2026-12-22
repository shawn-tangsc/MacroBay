/**
 * 驾驶舱持仓视图的纯展示模型（B2-4）：金额/相对比例/交易所标签/连接摘要，不存取数、不造数。
 */
import type { ExchangeSlotView, RetrospectStateView } from '../../contracts/connectionState'
import type {
  PortfolioConnectionView,
  TotalComponent
} from '../../contracts/portfolioSnapshot'
import { addMoney, type Money } from '../../domain/money'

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

/** 距强平价的百分比缓冲（仅展示派生值；价格缺失/非法返回 null，不猜）。 */
export function liquidationBuffer(mark: string | null, liq: string | null): string | null {
  if (mark === null || liq === null) return null
  const markNumber = Number(mark)
  const liqNumber = Number(liq)
  if (!Number.isFinite(markNumber) || !Number.isFinite(liqNumber) || markNumber <= 0) return null
  return `${(Math.abs(markNumber - liqNumber) / markNumber * 100).toFixed(2)}%`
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
