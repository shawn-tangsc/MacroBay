/**
 * 交易行（B3-4）：来源标签 + 原生符号 + 方向 + 市场名 + 状态药丸；右侧已实现/未实现。
 * 需核对不给盈亏结论；进行中现货未实现写「未估值」；缺字段写「不可用」并给原因；不补 0。
 */
import type { ReactElement } from 'react'

import { StatusPill } from '@platform/ui/components/status-pill'

import type { Trade } from '../../contracts/tradeLedger'
import { useRetrospectText } from '../../i18n'
import {
  amountWithAsset, directionKeyOf, durationText, formatAssetNumber, lastActivityIso, marketLabelOf, needsReview,
  nonReviewReasonText, quantityWithAsset, reviewReasonKeyOf, signedMoney, statusKeyOf, statusToneOf
} from './tradeUiModel'
import { formatPrice } from '../format/retrospectDisplayFormat'

export type TradeRowProps = Readonly<{
  trade: Trade
  baseAsset: string | null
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
    // 列表行显示已实现盈亏（毛）；净额只在详情/复盘展示，gross 缺失时不回退 net、不写 0。
    if (trade.realizedPnl.availability !== 'available' || trade.realizedPnl.gross === null) {
      return t('retrospect.portfolio.unavailable')
    }
    return amountWithAsset(t, signedMoney(trade.realizedPnl.gross), trade.realizedPnl.asset)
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
  const feeText = formatAssetNumber(trade.realizedPnl.fees, trade.realizedPnl.asset)
    ?? t('retrospect.portfolio.unavailable')
  const fundingText = formatAssetNumber(
    trade.realizedPnl.funding === null ? null : signedMoney(trade.realizedPnl.funding),
    trade.realizedPnl.asset
  ) ?? t('retrospect.portfolio.unavailable')
  const costs = trade.marketKind === 'spot'
    ? t('retrospect.trades.row.costsSpot', { fees: feeText })
    : t('retrospect.trades.row.costs', { fees: feeText, funding: fundingText })
  const reason = review
    ? t(reviewReasonKeyOf(trade))
    : nonReviewReasonText(t, trade)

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
    {reason === null
      ? null
      : <span className="retrospect-trade-row__reason">{reason}</span>}
    <span className="retrospect-trade-row__metas">
      {isOpen
        ? <>
          <span>{t('retrospect.trades.row.openLine', {
            open: props.formatTime(trade.openedAt, 'minute'),
            remaining: quantityWithAsset(t, trade.quantities.remaining, props.baseAsset),
            entry: trade.entryPrice === null
              ? t('retrospect.portfolio.unavailable') : formatPrice(trade.entryPrice)
          })}</span>
          <span>{costs} · {t('retrospect.trades.row.updated', {
            time: props.formatTime(lastActivityIso(trade), 'minute')
          })}</span>
        </>
        : <>
          <span>{t('retrospect.trades.row.closedLine', {
            open: props.formatTime(trade.openedAt, 'minute'),
            close: props.formatTime(trade.closedAt!, 'minute'),
            held: held ?? t('retrospect.portfolio.unavailable')
          })}</span>
          <span>{t('retrospect.trades.row.avgLine', {
            entry: trade.entryPrice === null
              ? t('retrospect.portfolio.unavailable') : formatPrice(trade.entryPrice),
            exit: trade.exitPrice === null
              ? t('retrospect.portfolio.unavailable') : formatPrice(trade.exitPrice)
          })}</span>
          <span>{costs}</span>
        </>}
    </span>
  </button>
}
