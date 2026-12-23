/**
 * 驾驶舱「按交易所」视图（B2-4）：每连接一块；空/读失败/过期/停用/清除/部分与钱包缺失各有状态，
 * 金额/数量缺失写「不可用」，不补 0；不支持的合约单列，不折算不计合计。
 */
import type { ReactElement } from 'react'

import { Info } from 'lucide-react'

import { CardStatusLight } from '@platform/ui/components/card-status-light'
import { IconButton } from '@platform/ui/components/icon-button'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { Popover } from '@platform/ui/components/popover'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { ExchangeSlotView, RetrospectStateView } from '../../contracts/connectionState'
import type {
  AccountSnapshotAccount,
  DerivativePosition,
  PortfolioConnectionView,
  PortfolioUnmappedPosition,
  PortfolioUnsupportedPosition,
  SpotBalance
} from '../../contracts/portfolioSnapshot'
import { useRetrospectText } from '../../i18n'
import {
  formatCount, formatMoney, formatMultiple, formatPrice, formatQuantity
} from '../format/retrospectDisplayFormat'
import {
  connectionLightTone,
  contractMarketLabel,
  liquidationBuffer,
  positionMissingFields,
  reasonsText,
  sumNullable,
  walletLabel
} from './portfolioModel'
import { openPortfolioSettings } from './usePortfolioState'

type T = (key: string, params?: Readonly<Record<string, string | number>>) => string

function failureState(view: PortfolioConnectionView, slot: ExchangeSlotView | undefined, t: T, localize: (text: Readonly<{ 'zh-CN': string; 'en-US': string }>) => string, onSettings: () => void): ReactElement {
  const action = { labelKey: STATE_VIEW_ACTION_KEYS.open_settings, onSelect: onSettings }
  const actionLabel = { key: 'retrospect.portfolio.actionAccount', resolve: (key: string) => t(key) }
  if (view.availability === 'never-synced') {
    return <StateView
      action={action}
      productActionLabel={actionLabel}
      productReason={{ key: 'retrospect.portfolio.neverSyncedReason', resolve: (key) => t(key) }}
      productTitle={{ key: 'retrospect.portfolio.neverSyncedTitle', resolve: (key) => t(key) }}
      reasonCode="not-yet"
      size="md"
      state="empty" />
  }
  const reason = view.missingReasons.find((item) => item !== 'wallet-unavailable')
    ?? view.lastErrorCode
    ?? view.missingReasons[0]
  if (slot !== undefined && (slot.status === 'disabled' || reason === 'not-enabled')) {
    return <StateView
      action={action}
      productActionLabel={actionLabel}
      productReason={{ key: 'retrospect.portfolio.disabledReason', resolve: (key) => t(key) }}
      productTitle={{ key: 'retrospect.portfolio.disabledTitle', resolve: (key) => t(key) }}
      reasonCode="target-disabled"
      size="md"
      state="disabled" />
  }
  if (reason === 'permission-insufficient') {
    const missing = (slot?.permissions ?? [])
      .filter((item) => item.status === 'missing-permission')
      .map((item) => localize(item.title))
      .join(t('retrospect.settings.listSeparator'))
    return <StateView
      action={action}
      productActionLabel={actionLabel}
      productReason={{
        key: 'retrospect.settings.error.permission-insufficient',
        params: { missing: missing === '' ? t('retrospect.portfolio.unavailable') : missing },
        resolve: (key, params) => t(key, params)
      }}
      productTitle={{ key: 'retrospect.portfolio.permissionTitle', resolve: (key) => t(key) }}
      reasonCode="unavailable"
      size="md"
      state="error" />
  }
  if (reason === 'invalid-credentials') {
    return <StateView
      action={action}
      productActionLabel={actionLabel}
      productReason={{ key: 'retrospect.settings.error.invalid-credentials', resolve: (key) => t(key) }}
      productTitle={{ key: 'retrospect.portfolio.invalidTitle', resolve: (key) => t(key) }}
      reasonCode="unavailable"
      size="md"
      state="error" />
  }
  if (reason === 'ip-not-allowlisted') {
    return <StateView
      action={action}
      productActionLabel={actionLabel}
      productReason={{ key: 'retrospect.settings.error.ip-not-allowlisted', resolve: (key) => t(key) }}
      productTitle={{ key: 'retrospect.portfolio.connectionFailedTitle', resolve: (key) => t(key) }}
      reasonCode="unavailable"
      size="md"
      state="error" />
  }
  if (reason === 'rate-limited') {
    return <StateView
      action={action}
      productActionLabel={actionLabel}
      productReason={{ key: 'retrospect.settings.error.rate-limited', resolve: (key) => t(key) }}
      productTitle={{ key: 'retrospect.portfolio.networkTitle', resolve: (key) => t(key) }}
      reasonCode="unavailable"
      size="md"
      state="error" />
  }
  if (reason === 'network-error' || reason === 'exchange-unavailable') {
    return <StateView
      action={action}
      productActionLabel={actionLabel}
      productReason={{ key: 'retrospect.settings.error.network-error', resolve: (key) => t(key) }}
      productTitle={{ key: 'retrospect.portfolio.networkTitle', resolve: (key) => t(key) }}
      reasonCode="unavailable"
      size="md"
      state="error" />
  }
  return <StateView
    action={action}
    productActionLabel={actionLabel}
    productReason={{ key: 'retrospect.settings.error.unknown', resolve: (key) => t(key) }}
    productTitle={{ key: 'retrospect.portfolio.networkTitle', resolve: (key) => t(key) }}
    reasonCode="unavailable"
    size="md"
    state="error" />
}

function noticeKeyOf(
  view: PortfolioConnectionView,
  slot: ExchangeSlotView | undefined,
  walletMissing: boolean,
  t: T,
  staleTime: string
): ReactElement[] {
  const notices: ReactElement[] = []
  const add = (tone: 'info' | 'caution' | 'danger', key: string, params?: Readonly<Record<string, string | number>>): void => {
    notices.push(<InlineNotice key={`${key}:${notices.length}`} resolveText={t} tone={tone} wrap>{t(key, params)}</InlineNotice>)
  }
  if (view.historical) {
    if (slot !== undefined && !slot.hasCredentials) add('info', 'retrospect.portfolio.clearedNotice')
    else if (slot !== undefined && !slot.enabled) add('info', 'retrospect.portfolio.disabledNotice')
  }
  if (view.availability === 'stale') {
    if (view.lastErrorCode !== null) add('caution', 'retrospect.portfolio.syncFailedNotice')
    add('caution', 'retrospect.portfolio.staleNotice', {
      time: staleTime
    })
  }
  if (view.availability === 'partial') {
    const reasons = [...view.missingReasons, ...(view.lastErrorCode === null ? [] : [view.lastErrorCode])]
    add('caution', 'retrospect.portfolio.partialNamed', {
      missing: reasonsText(t, reasons.length > 0 ? reasons : ['source-unreadable'])
    })
  }
  if (walletMissing) add('caution', 'retrospect.portfolio.walletMissingNotice')
  return notices
}

function spotSummary(accounts: readonly AccountSnapshotAccount[]): Readonly<{ equity: ReturnType<typeof sumNullable>; unrealized: ReturnType<typeof sumNullable> }> {
  const summaries = accounts
    .filter((account) => account.status === 'ok' && account.summary !== undefined && account.summary !== null)
    .map((account) => account.summary!)
  return {
    equity: sumNullable(summaries.map((summary) => summary.equity)),
    unrealized: sumNullable(summaries.map((summary) => summary.unrealizedPnl))
  }
}

function SpotSection(props: Readonly<{
  accounts: readonly AccountSnapshotAccount[]
  t: T
}>): ReactElement | null {
  const { accounts, t } = props
  const balanceAccounts = accounts.filter((account) => account.kind === 'balances')
  const okAccounts = balanceAccounts.filter((account) => account.status === 'ok')
  const assetOrder: string[] = []
  const byAsset = new Map<string, { native: string | null; balances: Map<AccountSnapshotAccount, SpotBalance> }>()
  for (const account of okAccounts) {
    for (const balance of account.balances ?? []) {
      let entry = byAsset.get(balance.asset)
      if (entry === undefined) {
        entry = { native: balance.nativeInstrumentId, balances: new Map() }
        byAsset.set(balance.asset, entry)
        assetOrder.push(balance.asset)
      }
      entry.native ??= balance.nativeInstrumentId
      entry.balances.set(account, balance)
    }
  }
  const multiWallet = balanceAccounts.length > 1
  if (assetOrder.length === 0 && !multiWallet) return null
  const unavailable = t('retrospect.portfolio.unavailable')
  const qty = (value: string | null): string => value === null ? unavailable : formatQuantity(value)

  return <section className="retrospect-pos-section">
    <div className="retrospect-pos-subhead">
      <h4>{t('retrospect.portfolio.spotSection')} {assetOrder.length}</h4>
      <StatusPill labelKey="retrospect.portfolio.spotNotValued" resolveText={t} tone="muted" />
    </div>
    {assetOrder.length === 0 ? <p className="retrospect-pos-meta">{t('retrospect.portfolio.unavailable')}</p> : null}
    <div className="retrospect-pos-assets">
      {assetOrder.map((asset) => {
        const entry = byAsset.get(asset)!
        if (multiWallet) {
          const allOk = balanceAccounts.every((account) => account.status === 'ok')
          const totals = balanceAccounts.map((account) => entry.balances.get(account)?.total ?? (account.status === 'ok' ? '0' : null))
          const total = allOk ? sumNullable(totals).value : null
          return <div className="retrospect-pos-asset" key={asset}>
            <div className="retrospect-pos-asset-title">
              <span className="retrospect-pos-symbol">{asset}</span>
              {entry.native !== null && entry.native !== asset ? <span className="retrospect-pos-tag">{entry.native}</span> : null}
            </div>
            {balanceAccounts.map((account) => {
              const label = walletLabel(t, account.wallet) ?? t('retrospect.portfolio.spotSection')
              if (account.status !== 'ok') {
                return <div className="retrospect-pos-wallet" key={`${asset}:${label}`}>
                  <span className="retrospect-pos-tag">{label}</span>
                  <span className="retrospect-pos-unavailable">{t('retrospect.portfolio.walletMissingRow')}</span>
                </div>
              }
              const balance = entry.balances.get(account)
              return <div className="retrospect-pos-wallet" key={`${asset}:${label}`}>
                <span className="retrospect-pos-tag">{label}</span>
                <span>{t('retrospect.portfolio.walletBalance', {
                  free: qty(balance?.free ?? null),
                  locked: qty(balance?.locked ?? null)
                })}</span>
                <span className="retrospect-pos-meta">{qty(balance?.total ?? null)} {asset}</span>
              </div>
            })}
            <div className="retrospect-pos-wallet-total">
              {t('retrospect.portfolio.walletTotal')} {total === null ? unavailable : `${formatQuantity(total)} ${asset}`}
            </div>
          </div>
        }
        const balance = [...entry.balances.values()][0]!
        return <div className="retrospect-pos-asset" key={asset}>
          <div className="retrospect-pos-asset-title">
            <span className="retrospect-pos-symbol">{asset}</span>
            {entry.native !== null && entry.native !== asset ? <span className="retrospect-pos-tag">{entry.native}</span> : null}
          </div>
          <div className="retrospect-pos-meta">{t('retrospect.portfolio.spotQty', {
            total: qty(balance.total),
            unit: asset,
            free: qty(balance.free),
            locked: qty(balance.locked)
          })}</div>
        </div>
      })}
    </div>
  </section>
}

function positionLines(position: DerivativePosition, t: T, marketLabel: string): ReactElement {
  const unavailable = t('retrospect.portfolio.unavailable')
  const quantityText = (item: string | null): string => item === null ? unavailable : formatQuantity(item)
  const moneyText = (item: string | null): string => item === null ? unavailable : formatMoney(item)
  const priceText = (item: string | null): string => item === null ? unavailable : formatPrice(item)
  const buffer = liquidationBuffer(position.markPrice, position.liquidationPrice)
  const fields = positionMissingFields(position, t)
  const cell = (labelKey: string, text: string): ReactElement => <span className="retrospect-pos-detail">
    <span className="retrospect-pos-detail-label">{t(labelKey)}</span> <span>{text}</span>
  </span>
  return <div className="retrospect-pos-asset" key={`${position.nativeInstrumentId}:${position.positionSide ?? ''}`}>
    <div className="retrospect-pos-asset-head">
      <div className="retrospect-pos-asset-title">
        <span className="retrospect-pos-symbol">{position.nativeInstrumentId}</span>
        <span className="retrospect-pos-tag">{position.positionSide === 'short' ? t('retrospect.portfolio.sideShort') : t('retrospect.portfolio.sideLong')}</span>
        <span className="retrospect-pos-tag">{marketLabel}</span>
      </div>
      <div className="retrospect-pos-right">
        {t('retrospect.portfolio.unrealizedShort')} {position.unrealizedPnl === null ? unavailable : `${moneyText(position.unrealizedPnl)} USDT`}
      </div>
    </div>
    <div className="retrospect-pos-meta">{t('retrospect.portfolio.contractLine1', {
      qty: quantityText(position.quantity),
      notional: moneyText(position.notional)
    })}</div>
    {position.nativeQuantityUnit === 'contract' && position.nativeQuantity !== null
      && position.contractSize !== null && position.quantity !== null && position.baseAsset !== null
      ? <div className="retrospect-pos-meta">{t('retrospect.portfolio.rawLine', {
        count: formatCount(position.nativeQuantity),
        face: formatQuantity(position.contractSize),
        base: position.baseAsset,
        qty: formatQuantity(position.quantity)
      })}</div>
      : null}
    <div className="retrospect-pos-details">
      {cell('retrospect.portfolio.detailEntry', priceText(position.entryPrice))}
      {cell('retrospect.portfolio.detailMark', priceText(position.markPrice))}
      {cell('retrospect.portfolio.detailMargin', position.initialMargin === null ? unavailable : `${moneyText(position.initialMargin)} USDT`)}
      {cell('retrospect.portfolio.detailLeverage', position.leverage === null ? unavailable : formatMultiple(position.leverage))}
      {cell('retrospect.portfolio.detailLiq', priceText(position.liquidationPrice))}
      {cell('retrospect.portfolio.detailBuffer', buffer ?? unavailable)}
    </div>
    {fields.length > 0
      ? <div className="retrospect-pos-missing">{t('retrospect.portfolio.positionMissing', {
        fields: fields.join(t('retrospect.settings.listSeparator'))
      })}</div>
      : null}
  </div>
}

export function ExchangeBlock(props: Readonly<{
  view: PortfolioConnectionView
  slot: ExchangeSlotView | undefined
  state: RetrospectStateView
  unmapped: readonly PortfolioUnmappedPosition[]
  unsupported: readonly PortfolioUnsupportedPosition[]
  t: T
  localize: (text: Readonly<{ 'zh-CN': string; 'en-US': string }>) => string
}>): ReactElement {
  const { view, slot, state, t, localize } = props
  const formatTime = useShellTimeFormat()
  const walletMissing = view.accounts.some((account) => account.kind === 'balances' && account.status !== 'ok')
  const hasSnapshot = view.snapshotStatus !== null && view.observedAt !== null
  const accounts = view.accounts
  const okPositionAccounts = accounts.filter((account) => account.kind === 'positions' && account.status === 'ok')
  const allPositions = okPositionAccounts.flatMap((account) => [...(account.positions ?? [])])
  const supported = allPositions.filter((position) => position.baseAsset !== null && !position.missingReasons.includes('unsupported-market'))
  const summary = spotSummary(accounts)
  const contractLabel = contractMarketLabel(t, view.exchangeId)
  const anyData = supported.length > 0 || props.unmapped.length > 0 || props.unsupported.length > 0
    || accounts.some((account) => account.kind === 'balances' && account.status === 'ok' && (account.balances?.length ?? 0) > 0)
  const metaLine = view.observedAt === null
    ? t('retrospect.portfolio.neverSyncedTitle')
    : t('retrospect.portfolio.metaConn', { time: formatTime(view.observedAt, 'minute') })
  const staleTime = view.observedAt === null
    ? t('retrospect.portfolio.neverSyncedTitle')
    : formatTime(view.observedAt, 'minute')

  return <section className="retrospect-pos-exchange" data-exchange-block={view.exchangeId}>
    <header className="retrospect-pos-ex-head">
      <CardStatusLight tone={connectionLightTone(slot, view)} />
      <h3>{localize(view.displayName)}</h3>
      {view.historical ? <StatusPill labelKey="retrospect.portfolio.historyTag" resolveText={t} tone="muted" /> : null}
      <span className="retrospect-pos-meta">{metaLine}</span>
    </header>
    {hasSnapshot
      ? noticeKeyOf(view, slot, walletMissing, t, staleTime)
      : null}
    {!hasSnapshot || view.availability === 'unavailable'
      ? failureState(view, slot, t, localize, () => { openPortfolioSettings(state.slots) })
      : !anyData && !walletMissing
        ? <StateView
          productReason={{ key: 'retrospect.portfolio.emptyReason', resolve: (key) => t(key) }}
          productTitle={{ key: 'retrospect.portfolio.emptyTitle', resolve: (key) => t(key) }}
          reasonCode="not-yet"
          size="md"
          state="empty" />
        : <>
          <div className="retrospect-pos-summary-line">
            <span>{t('retrospect.portfolio.equity')} {summary.equity.value === null ? t('retrospect.portfolio.unavailable') : `${formatMoney(summary.equity.value)} USDT`}</span>
            <span>{t('retrospect.portfolio.unrealizedShort')} {summary.unrealized.value === null ? t('retrospect.portfolio.unavailable') : `${formatMoney(summary.unrealized.value)} USDT`}</span>
          </div>
          <SpotSection accounts={accounts} t={t} />
          <section className="retrospect-pos-section">
            <div className="retrospect-pos-subhead">
              <h4>{contractLabel} {supported.length}</h4>
            </div>
            {supported.length === 0
              ? <p className="retrospect-pos-meta">{t('retrospect.portfolio.noHoldings')}</p>
              : <div className="retrospect-pos-assets">
                {supported.map((position, index) => <div key={`${position.nativeInstrumentId}:${String(index)}`}>
                  {positionLines(position, t, contractLabel)}
                </div>)}
              </div>}
          </section>
          {props.unmapped.length > 0
            ? <section className="retrospect-pos-section">
              <div className="retrospect-pos-subhead">
                <h4>{t('retrospect.portfolio.unmapped')} {props.unmapped.length}</h4>
                <Popover lines={[{ labelKey: 'retrospect.portfolio.unmappedNote' }]} resolveText={t} trigger={(triggerProps) => <IconButton ariaLabelKey="retrospect.settings.infoAria" icon={Info} resolveText={t} size="sm" {...triggerProps} />} />
              </div>
              <div className="retrospect-pos-assets">
                {props.unmapped.map((position, index) => <div className="retrospect-pos-asset" key={`u:${position.nativeInstrumentId}:${String(index)}`}>
                  <div className="retrospect-pos-asset-title">
                    <span className="retrospect-pos-symbol">{position.nativeInstrumentId}</span>
                    <span className="retrospect-pos-tag">{position.side === 'short' ? t('retrospect.portfolio.sideShort') : t('retrospect.portfolio.sideLong')}</span>
                    <StatusPill labelKey="retrospect.portfolio.metaUnavailableTag" resolveText={t} tone="muted" />
                  </div>
                  <div className="retrospect-pos-meta">{t('retrospect.portfolio.rawOnly', {
                    count: position.nativeQuantity === null ? t('retrospect.portfolio.unavailable') : formatCount(position.nativeQuantity)
                  })}</div>
                </div>)}
              </div>
            </section>
            : null}
          {props.unsupported.length > 0
            ? <section className="retrospect-pos-section">
              <div className="retrospect-pos-subhead">
                <h4>{t('retrospect.portfolio.unsupportedSection')} {props.unsupported.length}</h4>
                <Popover lines={[{ labelKey: 'retrospect.portfolio.unsupportedNote' }]} resolveText={t} trigger={(triggerProps) => <IconButton ariaLabelKey="retrospect.settings.infoAria" icon={Info} resolveText={t} size="sm" {...triggerProps} />} />
              </div>
              <div className="retrospect-pos-assets">
                {props.unsupported.map((position, index) => <div className="retrospect-pos-asset" key={`s:${position.nativeInstrumentId}:${String(index)}`}>
                  <div className="retrospect-pos-asset-title">
                    <span className="retrospect-pos-symbol">{position.nativeInstrumentId}</span>
                    <span className="retrospect-pos-tag">{t('retrospect.portfolio.marketCoinm')}</span>
                    <span className="retrospect-pos-tag">{position.side === 'short' ? t('retrospect.portfolio.sideShort') : t('retrospect.portfolio.sideLong')}</span>
                    <StatusPill labelKey="retrospect.portfolio.unsupported" resolveText={t} tone="warn" />
                  </div>
                  <div className="retrospect-pos-meta">{t('retrospect.portfolio.rawOnly', {
                    count: position.nativeQuantity === null ? t('retrospect.portfolio.unavailable') : formatCount(position.nativeQuantity)
                  })}</div>
                </div>)}
              </div>
            </section>
            : null}
        </>}
  </section>
}
