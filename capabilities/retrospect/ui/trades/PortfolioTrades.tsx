/**
 * 交易页签（B3-4）：顶部说明 + 筛选 + 现货/合约分组；空/加载/失败/不可用/交易同步关闭各有状态。
 * 交易事实只来自 listTrades/getTradeDetail 读口，不造假、不跨所合并。
 */
import type { ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { Info } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { Popover } from '@platform/ui/components/popover'
import { Segmented } from '@platform/ui/components/segmented'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { ExchangeSlotView, RetrospectStateView } from '../../contracts/connectionState'
import type { TradeDetailView, TradeListView } from '../../contracts/tradeRead'
import { failureLabelKey } from '../../settings/exchangeConnectionPanelModel'
import { useRetrospectText } from '../../i18n'
import { retrospectConnectionClient } from '../read/connectionClient'
import {
  openPortfolioSettings, openPortfolioSettingsAt, openTradeSyncSettings
} from '../portfolio/usePortfolioState'
import {
  DEFAULT_TRADE_FILTERS, configuredSlots, excludedReasonKeyOf, filterTrades, needsReview, otherStatusSummary,
  statusCountsOf, usableConnectionIds,
  type TradeFilterState, type TradeTimeFilter, type TradeUiMarketFilter
} from './tradeUiModel'
import { TradeDetail } from './TradeDetail'
import { TradeRow } from './TradeRow'
import { UnassignedIncomeView } from './UnassignedIncomeView'

import './trades.css'

export type PortfolioTradesProps = Readonly<{ state: RetrospectStateView }>

type ListPhase = 'loading' | 'ready' | 'error'
type DetailPhase = 'idle' | 'loading' | 'ready' | 'error'

export function PortfolioTrades(props: PortfolioTradesProps): ReactElement {
  const { t, localize } = useRetrospectText()
  const formatTime = useShellTimeFormat()
  const [phase, setPhase] = useState<ListPhase>('loading')
  const [list, setList] = useState<TradeListView | null>(null)
  const [view, setView] = useState<'list' | 'unassigned'>('list')
  const [filters, setFilters] = useState<TradeFilterState>(DEFAULT_TRADE_FILTERS)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detailPhase, setDetailPhase] = useState<DetailPhase>('idle')
  const [detail, setDetail] = useState<TradeDetailView | null>(null)
  const pendingFocusRef = useRef<Readonly<{ kind: 'row'; id: string } | { kind: 'unassigned' }> | null>(null)
  const requestRef = useRef(0)
  const detailRequestRef = useRef(0)
  const containerRef = useRef<HTMLDivElement | null>(null)

  const load = useCallback(async (): Promise<void> => {
    const requestId = requestRef.current + 1
    requestRef.current = requestId
    setPhase('loading')
    try {
      const next = await retrospectConnectionClient.listTrades({})
      if (requestRef.current !== requestId) return
      setList(next)
      setPhase('ready')
    } catch {
      if (requestRef.current === requestId) setPhase('error')
    }
  }, [])

  useEffect(() => {
    void load()
    return () => { requestRef.current += 1 }
  }, [load])

  const openTrade = useCallback(async (tradeId: string): Promise<void> => {
    const requestId = detailRequestRef.current + 1
    detailRequestRef.current = requestId
    setSelectedId(tradeId)
    setDetail(null)
    setDetailPhase('loading')
    try {
      const next = await retrospectConnectionClient.getTradeDetail({ tradeId })
      if (detailRequestRef.current !== requestId) return
      setDetail(next)
      setDetailPhase('ready')
    } catch {
      if (detailRequestRef.current === requestId) setDetailPhase('error')
    }
  }, [])

  const backToList = (): void => {
    if (selectedId !== null) pendingFocusRef.current = { kind: 'row', id: selectedId }
    detailRequestRef.current += 1
    setSelectedId(null)
    setDetail(null)
    setDetailPhase('idle')
    setView('list')
  }

  const backFromUnassigned = (): void => {
    pendingFocusRef.current = { kind: 'unassigned' }
    setView('list')
  }

  useEffect(() => {
    if (selectedId !== null || view !== 'list') return
    const pending = pendingFocusRef.current
    if (pending === null) return
    pendingFocusRef.current = null
    if (pending.kind === 'row') {
      const row = containerRef.current?.querySelector<HTMLButtonElement>(
        `.retrospect-trade-row[data-trade-id="${CSS.escape(pending.id)}"]`)
      row?.focus()
    } else {
      containerRef.current?.querySelector<HTMLButtonElement>('.retrospect-trades__unassigned')?.focus()
    }
  })

  // 进入详情/未归属收入时把焦点移到返回按钮（tabIndex=-1 不参与 Tab 序列但可编程聚焦）。
  useEffect(() => {
    if (selectedId === null && view !== 'unassigned') return
    containerRef.current?.querySelector<HTMLElement>('.retrospect-trade-back')?.focus()
  }, [selectedId, view, detailPhase])

  const usableIds = usableConnectionIds(props.state.slots)
  const usableSlots = props.state.slots.filter((slot) =>
    slot.connectionId !== null && usableIds.has(slot.connectionId))
  const excludedSlots = configuredSlots(props.state.slots).filter((slot) =>
    slot.connectionId === null || !usableIds.has(slot.connectionId))
  const exchangeNameOf = (exchangeId: string): string => {
    const slot = props.state.slots.find((item) => item.exchangeId === exchangeId)
    return slot === undefined ? exchangeId : localize(slot.displayName)
  }
  const slotName = (slot: ExchangeSlotView): string => localize(slot.displayName)
  const excludedNotice = (slot: ExchangeSlotView): string => {
    const name = slotName(slot)
    if (slot.status === 'failed') {
      return t('retrospect.trades.excluded.failedWithReason', {
        exchange: name, reason: t(failureLabelKey(slot.failureCode ?? 'unknown'))
      })
    }
    const key = excludedReasonKeyOf(slot) ?? 'retrospect.trades.excluded.failed'
    return t('retrospect.trades.excluded.label', { exchange: name, reason: t(key) })
  }
  const slotState = (slot: ExchangeSlotView): ReactElement => {
    const action = {
      labelKey: STATE_VIEW_ACTION_KEYS.open_settings,
      onSelect: () => { openTradeSyncSettings([slot]) }
    }
    const plainAction = {
      labelKey: STATE_VIEW_ACTION_KEYS.open_settings,
      onSelect: () => { openPortfolioSettingsAt(props.state.slots, slot.connectionId ?? slot.exchangeId) }
    }
    if (slot.connectionId !== null && slot.hasCredentials && slot.enabled && !slot.tradeSyncEnabled) {
      return <StateView
        action={action}
        productActionLabel={{ key: 'retrospect.trades.offAction', resolve: (key) => t(key) }}
        productReason={{ key: 'retrospect.trades.offReason', resolve: (key) => t(key) }}
        productTitle={{ key: 'retrospect.trades.offTitle', resolve: (key) => t(key) }}
        reasonCode="target-disabled"
        size="md"
        state="disabled" />
    }
    if (slot.status === 'failed') {
      const titleKey = slot.failureCode === 'permission-insufficient'
        ? 'retrospect.portfolio.permissionTitle'
        : 'retrospect.portfolio.connectionFailedTitle'
      const reasonProp = { key: failureLabelKey(slot.failureCode ?? 'unknown'), resolve: (key: string) => t(key) }
      const titleProp = { key: titleKey, resolve: (key: string) => t(key) }
      return <StateView
        action={plainAction}
        productActionLabel={{ key: 'retrospect.portfolio.actionAccount', resolve: (key) => t(key) }}
        productReason={reasonProp}
        productTitle={titleProp}
        reasonCode="unavailable"
        size="md"
        state="error" />
    }
    const titleKey = slot.connectionId !== null && !slot.hasCredentials
      ? 'retrospect.trades.clearedTitle'
      : 'retrospect.portfolio.disabledTitle'
    const reasonProp = {
      key: excludedReasonKeyOf(slot) ?? 'retrospect.trades.excluded.failed',
      resolve: (key: string) => t(key)
    }
    const titleProp = { key: titleKey, resolve: (key: string) => t(key) }
    return <StateView
      action={plainAction}
      productActionLabel={{ key: 'retrospect.portfolio.actionAccount', resolve: (key) => t(key) }}
      productReason={reasonProp}
      productTitle={titleProp}
      reasonCode="target-disabled"
      size="md"
      state="disabled" />
  }

  const wrapper = (children: ReactElement): ReactElement =>
    <div className="retrospect-trades" data-retrospect-trades="true" ref={containerRef}>{children}</div>

  if (phase === 'loading') {
    return wrapper(<LoadingState label={t('retrospect.trades.loading')} layout="inline" size="sm" />)
  }
  if (phase === 'error' || list === null) {
    return wrapper(<StateView
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => { void load() } }}
      reasonCode="unreadable"
      size="md"
      state="error" />)
  }

  const usableTrades = list.trades.filter((trade) => usableIds.has(trade.connectionId))
  const unassigned = list.unassignedIncome.filter((entry) => usableIds.has(entry.connectionId))
  const nowMs = Number.isFinite(Date.parse(list.readAt)) ? Date.parse(list.readAt) : Date.now()
  const statusRows = usableTrades.filter((trade) => {
    if (filters.status === 'open') return trade.status === 'open' && !needsReview(trade)
    if (filters.status === 'closed') return trade.status === 'closed' && !needsReview(trade)
    return needsReview(trade)
  })
  const pairOptions = [...new Set(statusRows
    .filter((trade) => filters.exchange === 'all' || trade.exchangeId === filters.exchange)
    .map((trade) => trade.nativeInstrumentId))].sort()
  const effective: TradeFilterState = {
    ...filters,
    pair: pairOptions.includes(filters.pair) ? filters.pair : 'all'
  }
  const rows = filterTrades(usableTrades, effective, nowMs)
  const allNeverSynced = usableTrades.length === 0 && usableSlots.length > 0
    && usableSlots.every((slot) => slot.lastTradeSyncAt === null)
  const syncIncomplete = usableTrades.length === 0
    && usableSlots.some((slot) => slot.lastTradeSyncAt === null || slot.tradeSyncComplete !== true)
  const unassignedPending = usableSlots.some((slot) => slot.tradeSyncComplete !== true)
  const listedConnectionIds = new Set(list.trades.map((trade) => trade.connectionId))
  const showExchangeFilter = usableSlots.length >= 2 && usableSlots.every((slot) =>
    slot.connectionId !== null && listedConnectionIds.has(slot.connectionId))
  const baseAssetOf = (trade: { connectionId: string; marketKind: string; nativeInstrumentId: string }): string | null =>
    list.baseAssets.find((item) => item.connectionId === trade.connectionId
      && item.marketKind === trade.marketKind
      && item.nativeInstrumentId === trade.nativeInstrumentId)?.baseAsset ?? null
  const spotRows = rows.filter((trade) => trade.marketKind === 'spot')
  const derivativeRows = rows.filter((trade) => trade.marketKind === 'derivative')
  const resetFilters = (): void => {
    setFilters({ ...DEFAULT_TRADE_FILTERS, status: filters.status })
  }
  const statusLabelKey = filters.status === 'open'
    ? 'retrospect.trades.empty.open'
    : filters.status === 'needsReview'
      ? 'retrospect.trades.empty.needsReview'
      : 'retrospect.trades.empty.closed'
  const otherSummary = otherStatusSummary(t, statusCountsOf(usableTrades), filters.status)
  const statusTitleProp = { key: statusLabelKey, resolve: (key: string) => t(key) }
  const otherSummaryReason = otherSummary === null
    ? { key: 'retrospect.trades.empty.reasonNone', resolve: (key: string) => t(key) }
    : {
      key: 'retrospect.trades.empty.otherStates',
      params: { summary: otherSummary },
      resolve: (key: string, params?: Readonly<Record<string, string | number>>) => t(key, params)
    }

  const top = <>
    <div className="retrospect-trades__top">
      <span className="retrospect-trades__top-left">
        <span className="retrospect-trades__meta">
          {t('retrospect.trades.meta', { time: formatTime(list.readAt, 'minute') })}
        </span>
        <Popover
          lines={[{ labelKey: 'retrospect.trades.scopeTitle' }, { labelKey: 'retrospect.trades.scopeBody' }]}
          resolveText={t}
          trigger={(triggerProps) => <IconButton
            ariaLabelKey="retrospect.trades.infoAria"
            icon={Info}
            resolveText={t}
            size="sm"
            {...triggerProps} />} />
      </span>
      <button
        className="retrospect-trades__unassigned"
        onClick={() => { setView('unassigned'); setSelectedId(null); setDetail(null) }}
        type="button">
        {t(!unassignedPending && unassigned.length > 0
          ? 'retrospect.trades.unassignedCount' : 'retrospect.trades.unassigned', {
          n: unassigned.length
        })}
      </button>
    </div>
    <p className="retrospect-trades__meta">
      {usableSlots.map((slot) => t('retrospect.trades.connSynced', {
        exchange: localize(slot.displayName),
        time: slot.lastTradeSyncAt === null
          ? t('retrospect.trades.neverSynced')
          : formatTime(slot.lastTradeSyncAt, 'minute')
      })).join(' · ')}
    </p>
  </>

  if (selectedId !== null) {
    if (detailPhase === 'loading' || detailPhase === 'idle') {
      return wrapper(<>
        <button className="retrospect-trade-back" onClick={backToList} type="button">
          <span>{t('retrospect.trades.detail.back')}</span>
        </button>
        <LoadingState label={t('retrospect.trades.loadingDetail')} layout="inline" size="sm" />
      </>)
    }
    if (detailPhase === 'error' || detail === null) {
      return wrapper(<>
        <button className="retrospect-trade-back" onClick={backToList} type="button">
          <span>{t('retrospect.trades.detail.back')}</span>
        </button>
        <StateView
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => { void openTrade(selectedId) } }}
          reasonCode="unreadable"
          size="md"
          state="error" />
      </>)
    }
    const detailSlot = props.state.slots.find((slot) =>
      slot.connectionId === detail.trade?.connectionId)
    return wrapper(<TradeDetail
      asOf={detailSlot?.lastSnapshotAt ?? null}
      detail={detail}
      exchangeName={exchangeNameOf(detail.trade?.exchangeId ?? '')}
      onBack={backToList} />)
  }

  if (view === 'unassigned') {
    return wrapper(<>
      {top}
      <UnassignedIncomeView
        entries={unassigned}
        exchangeNameOf={exchangeNameOf}
        pending={unassignedPending}
        onBack={backFromUnassigned} />
    </>)
  }

  const noConnection = configuredSlots(props.state.slots).length === 0
  if (usableSlots.length === 0) {
    return wrapper(<>
      {top}
      {noConnection
        ? <StateView
          action={{
            labelKey: STATE_VIEW_ACTION_KEYS.open_settings,
            onSelect: () => { openPortfolioSettings(props.state.slots) }
          }}
          productActionLabel={{ key: 'retrospect.portfolio.connect', resolve: (key) => t(key) }}
          productReason={{ key: 'retrospect.portfolio.noConnectionReason', resolve: (key) => t(key) }}
          productTitle={{ key: 'retrospect.portfolio.noConnectionTitle', resolve: (key) => t(key) }}
          reasonCode="never-created"
          size="md"
          state="empty" />
        : excludedSlots.filter((slot) => slot.connectionId !== null).map((slot) =>
          <section className="retrospect-trade-slot" key={slot.exchangeId}>
            <h4>{slotName(slot)}</h4>
            {slotState(slot)}
          </section>)}
    </>)
  }

  return wrapper(<>
    {top}
    {excludedSlots.length === 0
      ? null
      : <InlineNotice resolveText={t} tone="caution" wrap>
        {excludedSlots.map(excludedNotice).join(t('retrospect.settings.listSeparator'))}
      </InlineNotice>}
    <div className="retrospect-trades__filterrow">
      <Segmented
        ariaLabelKey="retrospect.trades.filterStatus"
        items={[
          { value: 'open', labelKey: 'retrospect.trades.status.open' },
          { value: 'closed', labelKey: 'retrospect.trades.status.closed' },
          { value: 'needsReview', labelKey: 'retrospect.trades.status.needsReview' }
        ]}
        onChange={(value) => { setFilters({ ...filters, status: value as TradeFilterState['status'], pair: 'all' }) }}
        resolveText={t}
        value={filters.status} />
      <div className="retrospect-trades__selects">
        {showExchangeFilter
          ? <select
            aria-label={t('retrospect.trades.filterExchange')}
            onChange={(event) => { setFilters({ ...filters, exchange: event.target.value, pair: 'all' }) }}
            value={filters.exchange}>
            <option value="all">{t('retrospect.trades.exchangeAll')}</option>
            {usableSlots.map((slot) => <option key={slot.exchangeId} value={slot.exchangeId}>
              {slotName(slot)}
            </option>)}
          </select>
          : null}
        <select
          aria-label={t('retrospect.trades.filterMarket')}
          onChange={(event) => { setFilters({ ...filters, market: event.target.value as TradeUiMarketFilter }) }}
          value={filters.market}>
          <option value="all">{t('retrospect.trades.marketAll')}</option>
          <option value="spot">{t('retrospect.trades.market.spot')}</option>
          <option value="derivative">{t('retrospect.trades.market.contract')}</option>
        </select>
        <select
          aria-label={t('retrospect.trades.filterPair')}
          onChange={(event) => { setFilters({ ...filters, pair: event.target.value }) }}
          value={effective.pair}>
          <option value="all">{t('retrospect.trades.pairAll')}</option>
          {pairOptions.map((pair) => <option key={pair} value={pair}>{pair}</option>)}
        </select>
        <select
          aria-label={t('retrospect.trades.filterTime')}
          onChange={(event) => { setFilters({ ...filters, time: event.target.value as TradeTimeFilter }) }}
          value={filters.time}>
          <option value="all">{t('retrospect.trades.time.all')}</option>
          <option value="7d">{t('retrospect.trades.time.7d')}</option>
          <option value="30d">{t('retrospect.trades.time.30d')}</option>
        </select>
      </div>
    </div>
    {rows.length === 0
      ? statusRows.length > 0
        ? <StateView
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.clear_filter, onSelect: resetFilters }}
          productReason={{ key: 'retrospect.trades.empty.reasonFiltered', resolve: (key) => t(key) }}
          productTitle={{ key: 'retrospect.trades.empty.filtered', resolve: (key) => t(key) }}
          reasonCode="filtered-out"
          size="md"
          state="empty" />
        : allNeverSynced
          ? <StateView
            productReason={{ key: 'retrospect.trades.neverSyncedReason', resolve: (key) => t(key) }}
            productTitle={{ key: 'retrospect.trades.neverSyncedTitle', resolve: (key) => t(key) }}
            reasonCode="not-yet"
            size="md"
            state="empty" />
          : syncIncomplete
            ? <StateView
              productReason={{ key: 'retrospect.trades.syncPendingReason', resolve: (key) => t(key) }}
              productTitle={{ key: 'retrospect.trades.syncPendingTitle', resolve: (key) => t(key) }}
              reasonCode="not-yet"
              size="md"
              state="empty" />
            : <StateView
              productReason={otherSummaryReason}
              productTitle={statusTitleProp}
              reasonCode="nothing-in-window"
              size="md"
              state="empty" />
      : <>
        {effective.market !== 'derivative' && spotRows.length > 0
          ? <section className="retrospect-trade-group" data-market="spot">
            <div className="retrospect-trade-group__head">
              <h4>{t('retrospect.trades.market.spot')}</h4>
              <span>{spotRows.length}</span>
              <Popover
                lines={[{ labelKey: 'retrospect.trades.spotNote' }]}
                resolveText={t}
                trigger={(triggerProps) => <IconButton
                  ariaLabelKey="retrospect.settings.infoAria"
                  icon={Info}
                  resolveText={t}
                  size="sm"
                  {...triggerProps} />} />
            </div>
            {spotRows.map((trade) => <TradeRow
              baseAsset={baseAssetOf(trade)}
              exchangeName={exchangeNameOf(trade.exchangeId)}
              formatTime={formatTime}
              key={trade.tradeId}
              onOpen={(id) => { void openTrade(id) }}
              trade={trade} />)}
          </section>
          : null}
        {effective.market !== 'spot' && derivativeRows.length > 0
          ? <section className="retrospect-trade-group" data-market="derivative">
            <div className="retrospect-trade-group__head">
              <h4>{t('retrospect.trades.market.contract')}</h4>
              <span>{derivativeRows.length}</span>
            </div>
            {derivativeRows.map((trade) => <TradeRow
              baseAsset={baseAssetOf(trade)}
              exchangeName={exchangeNameOf(trade.exchangeId)}
              formatTime={formatTime}
              key={trade.tradeId}
              onOpen={(id) => { void openTrade(id) }}
              trade={trade} />)}
          </section>
          : null}
      </>}
  </>)
}
