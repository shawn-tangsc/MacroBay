/**
 * 未归属收入入口（B3-4/B3-6）：始终可达；每条显示来源、金额/资产、类型、时间、原生币对与人话原因；
 * 不计入任何一笔交易的盈亏，不提供手工归属，不跨所合计。
 */
import type { ReactElement } from 'react'

import { ChevronLeft } from 'lucide-react'

import { StateView } from '@platform/ui/components/state'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { UnassignedIncomeEntry } from '../../contracts/tradeLedger'
import { useRetrospectText } from '../../i18n'
import { amountWithAsset, unassignedReasonKey, unassignedTypeKey } from './tradeUiModel'

export type UnassignedIncomeViewProps = Readonly<{
  entries: readonly UnassignedIncomeEntry[]
  exchangeNameOf: (exchangeId: string) => string
  onBack: () => void
}>

export function UnassignedIncomeView(props: UnassignedIncomeViewProps): ReactElement {
  const { t } = useRetrospectText()
  const formatTime = useShellTimeFormat()
  const rows = props.entries.slice().sort((left, right) =>
    right.occurredAt.localeCompare(left.occurredAt) || left.id.localeCompare(right.id))
  return <div className="retrospect-unassigned-trades" data-unassigned-income="true">
    <button className="retrospect-trade-back" onClick={props.onBack} type="button">
      <ChevronLeft aria-hidden="true" size={14} />
      <span>{t('retrospect.trades.detail.back')}</span>
    </button>
    <div className="retrospect-trade-subhead">
      <h3>{t('retrospect.trades.unassigned.title')}</h3>
      <span>{t('retrospect.trades.unassigned.count', { n: rows.length })}</span>
    </div>
    <p className="retrospect-trades__meta">{t('retrospect.trades.unassigned.explain')}</p>
    {rows.length === 0
      ? <StateView
        productReason={{ key: 'retrospect.trades.unassigned.emptyReason', resolve: (key) => t(key) }}
        productTitle={{ key: 'retrospect.trades.unassigned.empty', resolve: (key) => t(key) }}
        reasonCode="nothing-in-window"
        size="md"
        state="empty" />
      : <div className="retrospect-unassigned-list">
        {rows.map((entry) => {
          const reasonKey = unassignedReasonKey(entry.reasonCode)
          const reasonText = t(reasonKey)
          return <div className="retrospect-unassigned-row" key={entry.id}>
            <div className="retrospect-unassigned-row__head">
              <span className="retrospect-pos-tag">{props.exchangeNameOf(entry.exchangeId)}</span>
              <span>{t(unassignedTypeKey(entry.entryType))}</span>
              <span className="retrospect-trades__meta">{formatTime(entry.occurredAt, 'minute')}</span>
              {entry.nativeInstrumentId === null
                ? null
                : <span className="retrospect-trades__meta">{entry.nativeInstrumentId}</span>}
            </div>
            <div className="retrospect-unassigned-row__amount">
              {amountWithAsset(t, entry.amount, entry.asset)}
            </div>
            <div className="retrospect-unassigned-row__reason">
              {reasonText === reasonKey ? t('retrospect.trades.unassigned.reason.unknown') : reasonText}
            </div>
          </div>
        })}
      </div>}
  </div>
}
