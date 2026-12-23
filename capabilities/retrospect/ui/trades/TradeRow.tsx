/**
 * 交易行（B3-4）：来源标签 + 原生符号 + 方向 + 市场名 + 状态药丸；右侧已实现/未实现。
 * 需核对不给盈亏结论；进行中现货未实现写「未估值」；不造假、不补 0。
 */
import type { ReactElement } from 'react'

import { StatusPill } from '@platform/ui/components/status-pill'

import type { Trade } from '../../contracts/tradeLedger'
import { useRetrospectText } from '../../i18n'
import {
  amountWithAsset, directionKeyOf, durationText, lastActivityIso, marketLabelOf, needsReview,
  reviewReasonKeyOf, signedMoney, statusKeyOf, statusToneOf
} from './tradeUiModel'

export type TradeRowProps = Readonly<{
  trade: Trade
  exchangeName: string
  formatTime: (iso: string, style: 'minute') => string
  onOpen: (tradeId: string) => void
}>

export function TradeRow(props: TradeRowProps): ReactElement {
  const { t } = useRetrospectText()
  const trade = props.trade
  const review = needsReview(trade)
  const isOpen = trade.closedAt === null
  const realized = () => {
    if (review) return t('retrospect.trades.pnlWithheld')
    if (trade.realizedPnl.availability !== 'available') return t('retrospect.portfolio.unavailable')
    const amount = trade.realizedPnl.net ?? trade.realizedPnl.gross
    return amountWithAsset(t, signedMoney(amount), trade.realizedPnl.asset)
  }
  const unrealized = (): string | null => {
    if (!isOpen || review) return null
    if (trade.marketKind === 'spot') return t('retrospect.portfolio.spotNotValued')
    if (trade.unrealizedPnl.availability !== 'available' || trade.unrealizedPnl.amount === null) {
      return t('retrospect.portfolio.unavailable')
    }
    return amountWithAsset(t, signedMoney(trade.unrealizedPnl.amount), trade.unrealizedPnl.asset)
  }
  const held = trade.closedAt === null ? null : durationText(t, trade.openedAt, trade.closedAt)
  const costs = trade.marketKind === 'spot'
    ? t('retrospect.trades.row.costsSpot', { fees: trade.realizedPnl.fees ?? t('retrospect.portfolio.unavailable') })
    : t('retrospect.trades.row.costs', {
      fees: trade.realizedPnl.fees ?? t('retrospect.portfolio.unavailable'),
      funding: signedMoney(trade.realizedPnl.funding) ?? t('retrospect.portfolio.unavailable')
    })

  return <button
    className="retrospect-trade-row"
    data-market={trade.marketKind}
    data-trade-id={trade.tradeId}
    onClick={() => { props.onOpen(trade.tradeId) }}
    type="button">
    <span className="retrospect-trade-row__head">
      <span className="retrospect-trade-row__title">
        <span className="retrospect-pos-tag">{props.exchangeName}</span>
        <span>{trade.nativeInstrumentId}</span>
        <span className="retrospect-trade-row__sub">{t(directionKeyOf(trade))}</span>
        <span className="retrospect-trade-row__sub">{marketLabelOf(t, trade)}</span>
        <StatusPill
          labelKey={statusKeyOf(trade)}
          resolveText={t}
          tone={statusToneOf(trade)} />
      </span>
      <span className="retrospect-trade-row__pnls">
        <span className="retrospect-trade-row__pnl">
          <span>{t('retrospect.trades.realized')}</span>
          <b>{realized()}</b>
        </span>
        {unrealized() === null ? null : <span className="retrospect-trade-row__pnl">
          <span>{t('retrospect.trades.unrealized')}</span>
          <b>{unrealized()}</b>
        </span>}
      </span>
    </span>
    {review
      ? <span className="retrospect-trade-row__reason">{t(reviewReasonKeyOf(trade))}</span>
      : null}
    <span className="retrospect-trade-row__metas">
      {isOpen
        ? <>
          <span>{t('retrospect.trades.row.openLine', {
            open: props.formatTime(trade.openedAt, 'minute'),
            remaining: trade.quantities.remaining ?? t('retrospect.portfolio.unavailable'),
            entry: trade.entryPrice ?? t('retrospect.trades.detail.unknown')
          })}</span>
          <span>{costs} · {t('retrospect.trades.row.updated', {
            time: props.formatTime(lastActivityIso(trade), 'minute')
          })}</span>
        </>
        : <>
          <span>{t('retrospect.trades.row.closedLine', {
            open: props.formatTime(trade.openedAt, 'minute'),
            close: props.formatTime(trade.closedAt!, 'minute'),
            held: held ?? t('retrospect.trades.detail.unknown')
          })}</span>
          <span>{t('retrospect.trades.row.avgLine', {
            entry: trade.entryPrice ?? t('retrospect.trades.detail.unknown'),
            exit: trade.exitPrice ?? t('retrospect.trades.detail.unknown')
          })}</span>
          <span>{costs}</span>
        </>}
    </span>
  </button>
}
