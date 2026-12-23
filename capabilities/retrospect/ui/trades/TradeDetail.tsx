/**
 * 交易详情（B3-4）：事实、已实现/未实现分列、归属收入、成交时间线；需核对不给盈亏结论。
 * 早期成交不可取回的现货交易另给说明段，时间线只列可取回成交（读口只返回可取回执行）。
 */
import type { ReactElement } from 'react'

import { ChevronLeft } from 'lucide-react'

import { InlineNotice } from '@platform/ui/components/inline-notice'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { TradeDetailView } from '../../contracts/tradeRead'
import { useRetrospectText } from '../../i18n'
import {
  amountWithAsset, directionKeyOf, durationText, executionSideKey, incomeTypeKey, isEarlySpotGap,
  marketLabelOf, needsReview, reviewReasonKeyOf, signedMoney, statusKeyOf, statusToneOf, tradeActionKey
} from './tradeUiModel'

export type TradeDetailProps = Readonly<{
  detail: TradeDetailView
  exchangeName: string
  onBack: () => void
}>

export function TradeDetail(props: TradeDetailProps): ReactElement {
  const { t } = useRetrospectText()
  const formatTime = useShellTimeFormat()
  const detail = props.detail
  const trade = detail.trade
  if (trade === null) {
    return <div className="retrospect-trade-detail">
      <button className="retrospect-trade-back" onClick={props.onBack} type="button">
        <ChevronLeft aria-hidden="true" size={14} />
        <span>{t('retrospect.trades.detail.back')}</span>
      </button>
      <p className="retrospect-trades__meta">{t('retrospect.portfolio.unavailable')}</p>
    </div>
  }
  const review = needsReview(trade)
  const isOpen = trade.closedAt === null
  const held = trade.closedAt === null ? null : durationText(t, trade.openedAt, trade.closedAt)
  const unknown = t('retrospect.trades.detail.unknown')
  const fact = (labelKey: string, value: string): ReactElement => <div className="retrospect-trade-fact">
    <span className="retrospect-trade-fact__label">{t(labelKey)}</span>
    <span className="retrospect-trade-fact__value">{value}</span>
  </div>
  const moneyLine = (labelKey: string, amount: string | null, asset: string | null, signed = false): ReactElement =>
    <div className="retrospect-trade-pnl-line">
      <span>{t(labelKey)}</span>
      <b>{amountWithAsset(t, signed ? signedMoney(amount) : amount, asset)}</b>
    </div>

  return <div className="retrospect-trade-detail" data-trade-detail="true">
    <button className="retrospect-trade-back" onClick={props.onBack} type="button">
      <ChevronLeft aria-hidden="true" size={14} />
      <span>{t('retrospect.trades.detail.back')}</span>
    </button>
    <div className="retrospect-trade-detail__head">
      <span className="retrospect-pos-tag">{props.exchangeName}</span>
      <h3>{trade.nativeInstrumentId}</h3>
      <span>{t(directionKeyOf(trade))}</span>
      <span>{marketLabelOf(t, trade)}</span>
      <StatusPill labelKey={statusKeyOf(trade)} resolveText={t} tone={statusToneOf(trade)} />
    </div>
    <p className="retrospect-trades__meta">
      {t('retrospect.trades.detail.asOf', { time: formatTime(detail.readAt, 'minute') })}
    </p>
    {review ? <InlineNotice resolveText={t} tone="caution" wrap>
      {t(reviewReasonKeyOf(trade))}
    </InlineNotice> : null}
    {review ? <p className="retrospect-trade-note">{t('retrospect.trades.detail.needsReview')}</p> : null}
    {review && isEarlySpotGap(trade)
      ? <p className="retrospect-trade-note">{t('retrospect.trades.detail.historyUnavailable')}</p>
      : null}

    <section className="retrospect-trade-facts" aria-label={t('retrospect.trades.detail.factsHeading')}>
      {fact('retrospect.trades.detail.fact.opened', formatTime(trade.openedAt, 'minute'))}
      {trade.closedAt === null ? null
        : fact('retrospect.trades.detail.fact.closed', formatTime(trade.closedAt, 'minute'))}
      {held === null ? null : fact('retrospect.trades.detail.fact.held', held)}
      {fact('retrospect.trades.detail.fact.qtyOpened', trade.quantities.opened ?? unknown)}
      {trade.quantities.closed === null ? null
        : fact('retrospect.trades.detail.fact.qtyClosed', trade.quantities.closed)}
      {fact('retrospect.trades.detail.fact.remaining', trade.quantities.remaining ?? unknown)}
      {fact('retrospect.trades.detail.fact.avgEntry', trade.entryPrice ?? unknown)}
      {trade.exitPrice === null ? null : fact('retrospect.trades.detail.fact.avgExit', trade.exitPrice)}
    </section>

    <section className="retrospect-trade-pnl" aria-label={t('retrospect.trades.detail.realized')}>
      <h4>{t('retrospect.trades.detail.realized')}</h4>
      {review
        ? <p className="retrospect-trade-note">{t('retrospect.trades.pnlWithheld')}</p>
        : trade.realizedPnl.availability !== 'available'
          ? <p className="retrospect-trade-note">{t('retrospect.portfolio.unavailable')}</p>
          : <>
            {moneyLine('retrospect.trades.detail.gross', trade.realizedPnl.gross, trade.realizedPnl.asset, true)}
            {moneyLine('retrospect.trades.detail.fees', trade.realizedPnl.fees, trade.realizedPnl.asset)}
            {trade.marketKind === 'derivative'
              ? moneyLine('retrospect.trades.detail.funding', trade.realizedPnl.funding, trade.realizedPnl.asset, true)
              : null}
            {moneyLine('retrospect.trades.detail.otherIncome', trade.realizedPnl.otherIncome, trade.realizedPnl.asset, true)}
            {moneyLine('retrospect.trades.detail.net', trade.realizedPnl.net, trade.realizedPnl.asset, true)}
          </>}
      {isOpen ? <>
        <h4>{t('retrospect.trades.detail.unrealized')}</h4>
        {review ? null
          : trade.marketKind === 'spot'
            ? <p className="retrospect-trade-note">{t('retrospect.portfolio.spotNotValued')}</p>
            : trade.unrealizedPnl.availability !== 'available' || trade.unrealizedPnl.amount === null
              ? <p className="retrospect-trade-note">{t('retrospect.portfolio.unavailable')}</p>
              : moneyLine('retrospect.trades.detail.unrealized', trade.unrealizedPnl.amount, trade.unrealizedPnl.asset, true)}
      </> : null}
    </section>

    <section className="retrospect-trade-fills">
      <h4>{t('retrospect.trades.detail.fillsHeading')}</h4>
      {detail.executions.length === 0
        ? <p className="retrospect-trade-note">{t('retrospect.trades.detail.noFills')}</p>
        : <div className="retrospect-trade-timeline">
          {detail.executions.slice().sort((left, right) =>
            left.occurredAt.localeCompare(right.occurredAt)
            || left.executionId.localeCompare(right.executionId)).map((execution) => {
            const link = detail.executionLinks.find((item) => item.executionId === execution.executionId)
            const roleKey = link === undefined ? executionSideKey(execution.side) : tradeActionKey(link.role)
            const native = execution.nativeQuantity !== null && execution.nativeQuantityUnit === 'contract'
              ? <span className="retrospect-trade-fill__native">
                {t('retrospect.trades.detail.fillNative', {
                  count: execution.nativeQuantity,
                  face: execution.contractSize ?? unknown,
                  base: execution.baseQuantity ?? unknown
                })}
              </span>
              : null
            return <div className="retrospect-trade-fill" key={execution.executionId}>
              <div className="retrospect-trade-fill__head">
                <span>{formatTime(execution.occurredAt, 'minute')}</span>
                <span>{t(roleKey)}</span>
                <span>{t(executionSideKey(execution.side))}</span>
              </div>
              <div className="retrospect-trade-fill__line">
                <span>{t('retrospect.trades.detail.fillPrice', { price: execution.price ?? unknown })}</span>
                <span>{t('retrospect.trades.detail.fillQty', { qty: execution.baseQuantity ?? unknown })}</span>
              </div>
              {native}
              <div className="retrospect-trade-fill__line">
                <span>{t('retrospect.trades.detail.fillFee', {
                  fee: execution.fee === null ? unknown
                    : amountWithAsset(t, execution.fee, execution.feeAsset)
                })}</span>
                {review || execution.realizedPnl === null ? null
                  : <span>{t('retrospect.trades.detail.fillRealized', {
                    pnl: amountWithAsset(t, signedMoney(execution.realizedPnl), execution.realizedPnlAsset)
                  })}</span>}
              </div>
            </div>
          })}
        </div>}
    </section>

    <section className="retrospect-trade-income">
      <h4>{t('retrospect.trades.detail.fundingsHeading')}</h4>
      {detail.incomeLinks.length === 0
        ? <p className="retrospect-trade-note">{t('retrospect.trades.detail.noFundings')}</p>
        : <div className="retrospect-trade-income__list">
          {detail.incomeLinks.map((link) => <div className="retrospect-trade-income__row" key={link.incomeId}>
            <span>{t(incomeTypeKey(link.entryType))}</span>
            <b>{amountWithAsset(t, link.amount, link.asset)}</b>
            {link.occurredAt === null ? null : <span className="retrospect-trades__meta">
              {formatTime(link.occurredAt, 'minute')}
            </span>}
          </div>)}
        </div>}
    </section>

    {detail.unassignedIncome.length === 0
      ? null
      : <section className="retrospect-trade-income">
        <h4>{t('retrospect.trades.detail.unassignedHeading')}</h4>
        <p className="retrospect-trade-note">{t('retrospect.trades.unassigned.explain')}</p>
        <div className="retrospect-trade-income__list">
          {detail.unassignedIncome.map((entry) => {
            const reasonKey = `retrospect.trades.unassigned.reason.${entry.reasonCode}`
            const reasonText = t(reasonKey)
            return <div className="retrospect-trade-income__row" key={entry.id}>
              <span>{t(incomeTypeKey(entry.entryType))}</span>
              <b>{amountWithAsset(t, entry.amount, entry.asset)}</b>
              <span className="retrospect-trades__meta">{formatTime(entry.occurredAt, 'minute')}</span>
              <span className="retrospect-trades__meta">
                {reasonText === reasonKey ? t('retrospect.trades.unassigned.reason.unknown') : reasonText}
              </span>
            </div>
          })}
        </div>
      </section>}

    {isOpen
      ? <p className="retrospect-trade-note">{t('retrospect.trades.detail.reviewOpen')}</p>
      : null}
  </div>
}
