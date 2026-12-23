/**
 * 交易详情（B3-4）：事实、已实现/未实现分列、归属收入、成交时间线；需核对不给盈亏结论。
 * 早期成交不可取回的现货交易另给说明段，时间线只列可取回成交（读口只返回可取回执行）。
 * 数据截至取该连接快照时点（asOf），不用读取时刻；缺失字段写「不可用」并给原因。
 */
import type { ReactElement } from 'react'
import { useEffect, useRef } from 'react'

import { ChevronLeft } from 'lucide-react'

import { InlineNotice } from '@platform/ui/components/inline-notice'
import { StateView } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { TradeDetailView } from '../../contracts/tradeRead'
import { useRetrospectText } from '../../i18n'
import { formatCount, formatPrice, formatQuantity } from '../format/retrospectDisplayFormat'
import {
  amountWithAsset, directionKeyOf, durationText, executionSideKey, incomeTypeKey, isEarlySpotGap,
  marketLabelOf, needsReview, nonReviewReasonText, quantityWithAsset, reviewReasonKeyOf, signedMoney,
  statusKeyOf, statusToneOf, tradeActionKey
} from './tradeUiModel'

export type TradeDetailProps = Readonly<{
  detail: TradeDetailView
  exchangeName: string
  /** 该交易所属连接的账户快照时点；null 表示还没有成功同步。 */
  asOf: string | null
  onBack: () => void
}>

export function TradeDetail(props: TradeDetailProps): ReactElement {
  const { t } = useRetrospectText()
  const formatTime = useShellTimeFormat()
  const backRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => { backRef.current?.focus() }, [])
  const detail = props.detail
  const trade = detail.trade
  const back = <button className="retrospect-trade-back" onClick={props.onBack} ref={backRef} type="button">
    <ChevronLeft aria-hidden="true" size={14} />
    <span>{t('retrospect.trades.detail.back')}</span>
  </button>
  if (trade === null) {
    return <div className="retrospect-trade-detail">
      {back}
      <StateView
        productReason={{ key: 'retrospect.trades.detail.notFoundReason', resolve: (key) => t(key) }}
        productTitle={{ key: 'retrospect.trades.detail.notFoundTitle', resolve: (key) => t(key) }}
        reasonCode="unavailable"
        size="md"
        state="error" />
    </div>
  }
  const review = needsReview(trade)
  const isOpen = trade.closedAt === null
  const held = trade.closedAt === null ? null : durationText(t, trade.openedAt, trade.closedAt)
  const unavailable = t('retrospect.portfolio.unavailable')
  const base = detail.baseAsset ?? unavailable
  const priceText = (value: string | null): string => value === null ? unavailable : formatPrice(value)
  const nonReviewReason = nonReviewReasonText(t, trade)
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
    {back}
    <div className="retrospect-trade-detail__head">
      <span className="retrospect-pos-tag">{props.exchangeName}</span>
      <h3 tabIndex={-1}>{trade.nativeInstrumentId}</h3>
      <span>{t(directionKeyOf(trade))}</span>
      <span>{marketLabelOf(t, trade)}</span>
      <StatusPill labelKey={statusKeyOf(trade)} resolveText={t} tone={statusToneOf(trade)} />
    </div>
    <p className="retrospect-trades__meta">
      {props.asOf === null
        ? t('retrospect.trades.neverSynced')
        : t('retrospect.trades.detail.asOf', { time: formatTime(props.asOf, 'minute') })}
    </p>
    {review ? <InlineNotice resolveText={t} tone="caution" wrap>
      {t(reviewReasonKeyOf(trade))}
    </InlineNotice> : null}
    {review ? <p className="retrospect-trade-note">{t('retrospect.trades.detail.needsReview')}</p> : null}
    {nonReviewReason === null ? null : <p className="retrospect-trade-note">{nonReviewReason}</p>}
    {review && isEarlySpotGap(trade)
      ? <p className="retrospect-trade-note">{t('retrospect.trades.detail.historyUnavailable')}</p>
      : null}

    <section className="retrospect-trade-facts" aria-label={t('retrospect.trades.detail.factsHeading')}>
      {fact('retrospect.trades.detail.fact.opened', formatTime(trade.openedAt, 'minute'))}
      {trade.closedAt === null ? null
        : fact('retrospect.trades.detail.fact.closed', formatTime(trade.closedAt, 'minute'))}
      {held === null ? null : fact('retrospect.trades.detail.fact.held', held)}
      {fact('retrospect.trades.detail.fact.qtyOpened', quantityWithAsset(t, trade.quantities.opened, detail.baseAsset))}
      {trade.closedAt === null ? null : fact('retrospect.trades.detail.fact.qtyClosed',
        quantityWithAsset(t, trade.quantities.closed, detail.baseAsset))}
      {fact('retrospect.trades.detail.fact.remaining',
        quantityWithAsset(t, trade.quantities.remaining, detail.baseAsset))}
      {fact('retrospect.trades.detail.fact.avgEntry', priceText(trade.entryPrice))}
      {trade.closedAt === null ? null
        : fact('retrospect.trades.detail.fact.avgExit', priceText(trade.exitPrice))}
    </section>

    <section className="retrospect-trade-pnl" aria-label={t('retrospect.trades.detail.realized')}>
      <h4>{t('retrospect.trades.detail.realized')}</h4>
      {review
        ? <p className="retrospect-trade-note">{t('retrospect.trades.pnlWithheld')}</p>
        : trade.realizedPnl.availability !== 'available'
          ? <p className="retrospect-trade-note">{unavailable}</p>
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
              ? <p className="retrospect-trade-note">{unavailable}</p>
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
                  count: formatCount(execution.nativeQuantity),
                  face: execution.contractSize === null ? unavailable : formatQuantity(execution.contractSize),
                  base,
                  baseQty: execution.baseQuantity === null ? unavailable : formatQuantity(execution.baseQuantity)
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
                <span>{t('retrospect.trades.detail.fillPrice', { price: priceText(execution.price) })}</span>
                <span>{t('retrospect.trades.detail.fillQty', {
                  qty: quantityWithAsset(t, execution.baseQuantity, detail.baseAsset)
                })}</span>
              </div>
              {native}
              <div className="retrospect-trade-fill__line">
                <span>{t('retrospect.trades.detail.fillFee', {
                  fee: execution.fee === null ? unavailable
                    : amountWithAsset(t, execution.fee, execution.feeAsset ?? unavailable)
                })}</span>
                {review || execution.realizedPnl === null ? null
                  : <span>{t('retrospect.trades.detail.fillRealized', {
                    pnl: amountWithAsset(t, signedMoney(execution.realizedPnl),
                      execution.realizedPnlAsset ?? unavailable)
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

    {isOpen
      ? <p className="retrospect-trade-note">{t('retrospect.trades.detail.reviewOpen')}</p>
      : null}
  </div>
}
