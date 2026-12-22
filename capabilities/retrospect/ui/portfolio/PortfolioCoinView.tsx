/**
 * 驾驶舱「按币种」视图（B2-4）：组内分现货/多头/空头小节，小节顶同口径合计；
 * 来源行保留交易所/钱包/原生符号；合计按 components/excludedSources 显示组成与未计入，不跨口径混加。
 */
import type { ReactElement } from 'react'

import { Info } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { Popover } from '@platform/ui/components/popover'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { ExchangeSlotView, RetrospectStateView } from '../../contracts/connectionState'
import type {
  PortfolioCoinGroup,
  PortfolioConnectionView,
  PortfolioDerivativeSource,
  PortfolioSnapshotView,
  PortfolioSpotSource,
  TotalValue
} from '../../contracts/portfolioSnapshot'
import { useRetrospectText } from '../../i18n'
import { contractMarketLabel, liquidationBuffer, sumNullable, walletLabel } from './portfolioModel'

type T = (key: string, params?: Readonly<Record<string, string | number>>) => string
type Localize = (text: Readonly<{ 'zh-CN': string; 'en-US': string }>) => string

function exchangeNameOf(views: ReadonlyMap<string, PortfolioConnectionView>, slotsById: ReadonlyMap<string, ExchangeSlotView>, exchangeId: string, localize: Localize): string {
  for (const view of views.values()) if (view.exchangeId === exchangeId) return localize(view.displayName)
  for (const slot of slotsById.values()) if (slot.exchangeId === exchangeId) return localize(slot.displayName)
  return exchangeId
}

function TotalRow(props: Readonly<{
  total: TotalValue | null
  kind: 'spot' | 'long' | 'short'
  t: T
  localize: Localize
  views: ReadonlyMap<string, PortfolioConnectionView>
  slotsById: ReadonlyMap<string, ExchangeSlotView>
}>): ReactElement | null {
  const { total, kind, t, localize, views, slotsById } = props
  if (total === null) return null
  const unavailable = t('retrospect.portfolio.unavailable')
  const kindKey = kind === 'spot'
    ? 'retrospect.portfolio.totalSpotKind'
    : kind === 'long' ? 'retrospect.portfolio.totalLongKind' : 'retrospect.portfolio.totalShortKind'
  const grouped = new Map<string, TotalValue['components'][number][]>()
  for (const component of total.components) {
    const list = grouped.get(component.exchangeId) ?? []
    list.push(component)
    grouped.set(component.exchangeId, list)
  }
  const excluded = new Map<string, string[]>()
  for (const source of total.excludedSources) {
    const list = excluded.get(source.exchangeId) ?? []
    list.push(source.reason)
    excluded.set(source.exchangeId, list)
  }
  const excludedText = [...excluded.entries()].map(([exchangeId, reasons]) => {
    const labels = [...new Set(reasons)].map((reason) => reason === 'pending'
      ? t('retrospect.settings.waitlistStatus')
      : reason === 'not-configured'
        ? t('retrospect.settings.status.not-configured')
        : t('retrospect.settings.status.disabled'))
    const name = exchangeNameOf(views, slotsById, exchangeId, localize)
    return `${name} ${labels.join('/')}`
  }).join(t('retrospect.settings.listSeparator'))

  const componentText = [...grouped.entries()].map(([exchangeId, components]) => {
    const name = exchangeNameOf(views, slotsById, exchangeId, localize)
    if (components.every((component) => component.availability === 'missing')) return `${name} ${t('retrospect.portfolio.noHoldings')}`
    if (components.some((component) => component.availability === 'unavailable' || component.value === null)) {
      return `${name} ${unavailable}`
    }
    if (components.length > 1) {
      const exchangeSum = sumNullable(components.map((component) => component.value))
      const parts = components.map((component) => {
        const wallet = walletLabel(t, component.wallet)
        return wallet === null ? `${component.value}` : `${wallet} ${component.value}`
      }).join(' + ')
      return `${name} ${exchangeSum.value ?? unavailable} ${total.unit}（${parts}）`
    }
    return `${name} ${components[0]!.value} ${total.unit}`
  }).join(` ${t('retrospect.portfolio.exchangeJoiner').trim()} `)

  return <div className="retrospect-pos-total" data-total-status={total.availability} data-total-kind={kind}>
    <div className="retrospect-pos-total-head">
      <span className="retrospect-pos-total-label">{t('retrospect.portfolio.total')}</span>
      <span className="retrospect-pos-meta">{t(kindKey)}</span>
      {total.availability === 'partial'
        ? <StatusPill labelKey="retrospect.portfolio.totalPartial" resolveText={t} tone="warn" />
        : total.availability === 'unavailable'
          ? <StatusPill labelKey="retrospect.portfolio.unavailable" resolveText={t} tone="bad" />
          : null}
      {total.availability === 'unavailable'
        ? null
        : <b className="retrospect-pos-total-value">{total.total === null ? unavailable : `${total.total} ${total.unit}`}</b>}
    </div>
    {componentText === '' ? null : <div className="retrospect-pos-total-components">{componentText}</div>}
    {excludedText === '' ? null : <div className="retrospect-pos-meta">
      {t('retrospect.portfolio.totalExcluded', { sources: excludedText })}
    </div>}
  </div>
}

function SpotSourceRow(props: Readonly<{ source: PortfolioSpotSource; asset: string; t: T; exchangeName: string }>): ReactElement {
  const { source, asset, t, exchangeName } = props
  const name = exchangeName
  const wallet = walletLabel(t, source.wallet)
  const unavailable = t('retrospect.portfolio.unavailable')
  return <div className="retrospect-pos-asset">
    <div className="retrospect-pos-asset-title">
      <span className="retrospect-pos-source">{name}</span>
      {wallet === null ? null : <span className="retrospect-pos-tag">{wallet}</span>}
      <span className="retrospect-pos-symbol">{source.nativeInstrumentId ?? asset}</span>
      <span className="retrospect-pos-tag">{t('retrospect.portfolio.spotSection')}</span>
      <StatusPill labelKey="retrospect.portfolio.spotNotValued" resolveText={t} tone="muted" />
    </div>
    <div className="retrospect-pos-meta">{t('retrospect.portfolio.spotSourceLine', {
      total: source.availability === 'available' && source.quantity !== null ? source.quantity : unavailable,
      unit: asset
    })}</div>
  </div>
}

function DerivativeSourceRow(props: Readonly<{ source: PortfolioDerivativeSource; t: T; exchangeName: string; baseAsset: string }>): ReactElement {
  const { source, t, exchangeName } = props
  const unavailable = t('retrospect.portfolio.unavailable')
  const value = (item: string | null): string => item ?? unavailable
  const name = exchangeName
  const wallet = walletLabel(t, source.wallet)
  const buffer = liquidationBuffer(source.markPrice, source.liquidationPrice)
  const lev = source.leverage === null ? unavailable : `${source.leverage}×`
  return <div className="retrospect-pos-asset">
    <div className="retrospect-pos-asset-title">
      <span className="retrospect-pos-source">{name}</span>
      {wallet === null ? null : <span className="retrospect-pos-tag">{wallet}</span>}
      <span className="retrospect-pos-symbol">{source.nativeInstrumentId}</span>
      <span className="retrospect-pos-tag">{contractMarketLabel(t, source.exchangeId)}</span>
      <span className="retrospect-pos-tag">{source.side === 'short' ? t('retrospect.portfolio.sideShort') : t('retrospect.portfolio.sideLong')}</span>
    </div>
    <div className="retrospect-pos-right">
      {t('retrospect.portfolio.unrealizedShort')} {source.unrealizedPnl === null ? unavailable : `${source.unrealizedPnl} USDT`}
    </div>
    <div className="retrospect-pos-meta">{t('retrospect.portfolio.contractLine1', {
      qty: value(source.quantity), notional: value(source.notional)
    })}</div>
    {source.nativeQuantityUnit === 'contract' && source.nativeQuantity !== null && source.contractSize !== null && source.quantity !== null
      ? <div className="retrospect-pos-meta">{t('retrospect.portfolio.rawLine', {
        count: source.nativeQuantity, face: source.contractSize, base: props.baseAsset, qty: source.quantity
      })}</div>
      : null}
    <div className="retrospect-pos-meta">{t('retrospect.portfolio.contractLine2', {
      entry: value(source.entryPrice), mark: value(source.markPrice), margin: value(source.initialMargin), lev
    })}</div>
    <div className="retrospect-pos-meta">{t('retrospect.portfolio.contractLine3', {
      liq: value(source.liquidationPrice), buffer: buffer ?? unavailable
    })}</div>
  </div>
}

function CoinSection(props: Readonly<{
  group: PortfolioCoinGroup
  t: T
  localize: Localize
  views: ReadonlyMap<string, PortfolioConnectionView>
  slotsById: ReadonlyMap<string, ExchangeSlotView>
}>): ReactElement {
  const { group, t, localize, views, slotsById } = props
  const unavailable = t('retrospect.portfolio.unavailable')
  return <div className="retrospect-pos-coin" data-coin-group={group.asset}>
    <div className="retrospect-pos-coin-head">
      <h3>{group.asset}</h3>
      <span className="retrospect-pos-meta">{t('retrospect.portfolio.byCoinCount', {
        n: group.spotSources.length + group.longSources.length + group.shortSources.length
      })}</span>
    </div>
    {group.spotSources.length > 0
      ? <div className="retrospect-pos-caliber">
        <div className="retrospect-pos-subhead"><h4>{t('retrospect.portfolio.spotSection')}</h4></div>
        <TotalRow localize={localize} slotsById={slotsById} t={t} total={group.spotTotal} kind="spot" views={views} />
        <div className="retrospect-pos-assets">
          {group.spotSources.map((source, index) => <div key={`${source.connectionId}:${source.wallet ?? ''}:${String(index)}`}>
            <SpotSourceRow
              asset={group.asset}
              exchangeName={views.get(source.connectionId) === undefined ? source.exchangeId : localize(views.get(source.connectionId)!.displayName)}
              source={source}
              t={t} />
          </div>)}
        </div>
      </div>
      : null}
    {(['long', 'short'] as const).map((side) => {
      const sources = side === 'long' ? group.longSources : group.shortSources
      if (sources.length === 0) return null
      const total = side === 'long' ? group.longNotionalTotal : group.shortNotionalTotal
      return <div className="retrospect-pos-caliber" key={side}>
        <div className="retrospect-pos-subhead">
          <h4>{side === 'long' ? t('retrospect.portfolio.contractLong') : t('retrospect.portfolio.contractShort')}</h4>
        </div>
        <TotalRow localize={localize} slotsById={slotsById} t={t} total={total} kind={side} views={views} />
        <div className="retrospect-pos-assets">
          {sources.map((source, index) => <div key={`${source.connectionId}:${source.wallet ?? ''}:${String(index)}`}>
            <DerivativeSourceRow
              baseAsset={group.asset}
              exchangeName={views.get(source.connectionId) === undefined ? source.exchangeId : localize(views.get(source.connectionId)!.displayName)}
              source={source}
              t={t} />
          </div>)}
        </div>
      </div>
    })}
    {group.spotSources.length + group.longSources.length + group.shortSources.length === 0
      ? <p className="retrospect-pos-meta">{unavailable}</p>
      : null}
  </div>
}

export function PortfolioCoinView(props: Readonly<{
  snapshot: PortfolioSnapshotView
  state: RetrospectStateView
}>): ReactElement {
  const { snapshot, state } = props
  const { t, localize } = useRetrospectText()
  const unavailable = t('retrospect.portfolio.unavailable')
  const formatTime = useShellTimeFormat()
  const views = new Map(snapshot.connections.map((view) => [view.connectionId, view]))
  const slotsById = new Map(state.slots.flatMap((slot) => slot.connectionId === null ? [] : [[slot.connectionId, slot] as const]))
  const problemNotices = snapshot.connections.flatMap((view) => {
    const slot = slotsById.get(view.connectionId)
    if (view.availability === 'fresh' || view.availability === 'never-synced') return []
    const name = localize(view.displayName)
    const lines: ReactElement[] = []
    const push = (key: string, params?: Readonly<Record<string, string | number>>, tone: 'info' | 'caution' | 'danger' = 'caution'): void => {
      lines.push(<InlineNotice key={`${view.connectionId}:${key}`} resolveText={t} tone={tone} wrap>
        {`${name} · ${t(key, params)}`}
      </InlineNotice>)
    }
    if (slot !== undefined && !slot.hasCredentials) push('retrospect.portfolio.clearedNotice', undefined, 'info')
    else if (slot !== undefined && !slot.enabled) push('retrospect.portfolio.disabledNotice', undefined, 'info')
    if (view.availability === 'stale') {
      if (view.lastErrorCode !== null) push('retrospect.portfolio.syncFailedNotice', undefined, 'danger')
      push('retrospect.portfolio.staleNotice', {
        time: view.observedAt === null ? t('retrospect.portfolio.neverSyncedTitle') : formatTime(view.observedAt, 'minute')
      })
    }
    if (view.availability === 'partial') push('retrospect.portfolio.partialNotice')
    if (view.availability === 'unavailable') push('retrospect.portfolio.networkTitle', undefined, 'danger')
    return lines
  })

  return <div className="retrospect-pos-coin-view">
    {problemNotices}
    <div className="retrospect-pos-brokers">
      {snapshot.connections.map((view) => {
        const accounts = view.accounts
        const summaries = accounts
          .filter((account) => account.status === 'ok' && account.summary !== undefined && account.summary !== null)
          .map((account) => account.summary!)
        const equity = summaries.length === 0 ? null : summaries.some((item) => item.equity === null) ? null : summaries[0]!.equity
        const upnl = summaries.length === 0 ? null : summaries.some((item) => item.unrealizedPnl === null) ? null : summaries[0]!.unrealizedPnl
        return <div className="retrospect-pos-broker-row" key={view.connectionId}>
          <span className="retrospect-pos-source">{localize(view.displayName)}</span>
          <span className="retrospect-pos-meta">{t('retrospect.portfolio.equity')} {equity ?? t('retrospect.portfolio.unavailable')}</span>
          <span className="retrospect-pos-meta">{t('retrospect.portfolio.unrealizedShort')} {upnl === null ? t('retrospect.portfolio.unavailable') : `${upnl} USDT`}</span>
          <span className="retrospect-pos-meta">{view.observedAt === null
            ? t('retrospect.portfolio.neverSyncedTitle')
            : t('retrospect.portfolio.metaConn', { time: formatTime(view.observedAt, 'minute') })}</span>
        </div>
      })}
    </div>
    {snapshot.coinGroups.length === 0
      ? <p className="retrospect-pos-meta">{t('retrospect.portfolio.emptyTitle')}</p>
      : snapshot.coinGroups.map((group) => <CoinSection
        group={group}
        key={group.asset}
        localize={localize}
        slotsById={slotsById}
        t={t}
        views={views} />)}
    {snapshot.unmapped.length > 0
      ? <div className="retrospect-pos-coin">
        <div className="retrospect-pos-coin-head">
          <h3>{t('retrospect.portfolio.unmapped')}</h3>
          <span className="retrospect-pos-meta">{t('retrospect.portfolio.byCoinCount', { n: snapshot.unmapped.length })}</span>
          <Popover lines={[{ labelKey: 'retrospect.portfolio.unmappedNote' }]} resolveText={t} trigger={(triggerProps) => <IconButton ariaLabelKey="retrospect.settings.infoAria" icon={Info} resolveText={t} size="sm" {...triggerProps} />} />
        </div>
        {snapshot.unmapped.map((item, index) => <div className="retrospect-pos-asset" key={`unmapped:${item.nativeInstrumentId}:${String(index)}`}>
          <div className="retrospect-pos-asset-title">
            <span className="retrospect-pos-symbol">{item.nativeInstrumentId}</span>
            <span className="retrospect-pos-tag">{item.side === 'short' ? t('retrospect.portfolio.sideShort') : t('retrospect.portfolio.sideLong')}</span>
            <StatusPill labelKey="retrospect.portfolio.metaUnavailableTag" resolveText={t} tone="muted" />
          </div>
          <div className="retrospect-pos-meta">{t('retrospect.portfolio.rawOnly', { count: item.nativeQuantity ?? unavailable })}</div>
        </div>)}
      </div>
      : null}
    {snapshot.unsupported.length > 0
      ? <div className="retrospect-pos-coin">
        <div className="retrospect-pos-coin-head">
          <h3>{t('retrospect.portfolio.unsupportedSection')}</h3>
          <span className="retrospect-pos-meta">{t('retrospect.portfolio.byCoinCount', { n: snapshot.unsupported.length })}</span>
          <Popover lines={[{ labelKey: 'retrospect.portfolio.unsupportedNote' }]} resolveText={t} trigger={(triggerProps) => <IconButton ariaLabelKey="retrospect.settings.infoAria" icon={Info} resolveText={t} size="sm" {...triggerProps} />} />
        </div>
        {snapshot.unsupported.map((item, index) => <div className="retrospect-pos-asset" key={`unsupported:${item.nativeInstrumentId}:${String(index)}`}>
          <div className="retrospect-pos-asset-title">
            <span className="retrospect-pos-symbol">{item.nativeInstrumentId}</span>
            <span className="retrospect-pos-tag">{t('retrospect.portfolio.marketCoinm')}</span>
            <span className="retrospect-pos-tag">{item.side === 'short' ? t('retrospect.portfolio.sideShort') : t('retrospect.portfolio.sideLong')}</span>
            <StatusPill labelKey="retrospect.portfolio.unsupported" resolveText={t} tone="warn" />
          </div>
          <div className="retrospect-pos-meta">{t('retrospect.portfolio.rawOnly', { count: item.nativeQuantity ?? unavailable })}</div>
        </div>)}
      </div>
      : null}
  </div>
}
