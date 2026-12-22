import { LoadingState } from '@platform/ui/components/loading'

import { useDerivativesText } from '../../../i18n'
import { useDogDetail } from './DogDetailContext'
import { DogDetailSlot } from './DogDetailSlot'
import { dogDetailSignalWord } from './DogDetailSignalText'
import {
  formatDashboardNotional, formatFundingRate, formatSignedPercent, latestFundingOf,
  positioningChangeOf, positioningSeriesOf
} from './dogDetailModel'

/**
 * 本职四格：资金费率 / 持仓名义额 / 钱在怎么动（同一个 h24Pct）/ 强平判定（positioning.signal 口径）。
 * 加载、空、读失败各自走平台的加载 / 空 / 错形态；四格副标题按真实 signal 状态派生（没有命中=中性，
 * 命中=方向词），不再恒写「中性」。
 */
export function DogDetailDuty(): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const readings = useDogDetail()
  const asset = readings.asset
  const assetLabel = resolve(asset === 'eth' ? 'cockpit.assetEth' : 'cockpit.assetBtc')
  const notConnected = resolve('cockpit.notConnected')
  const positioningState = readings.positioning.state
  const fundingState = readings.funding.state
  const loading = positioningState === 'loading' || fundingState === 'loading'
  const unavailable = positioningState === 'unavailable' || fundingState === 'unavailable'
  const empty = positioningState === 'empty' || fundingState === 'empty'
  const retry = (): void => {
    if (readings.positioning.state === 'unavailable' || readings.positioning.state === 'empty') readings.positioning.onReload()
    else readings.reloadFunding()
  }
  let content: React.JSX.Element
  if (loading) {
    content = (
      <div className="zd-slot-state zd-slot-state--duty">
        <LoadingState fill label={resolve('dogDetail.loading')} />
      </div>
    )
  } else if (unavailable) {
    content = <div className="zd-slot-state zd-slot-state--duty"><DogDetailSlot kind="error" onRetry={retry} /></div>
  } else if (empty) {
    content = <div className="zd-slot-state zd-slot-state--duty"><DogDetailSlot kind="empty" /></div>
  } else {
    const funding = latestFundingOf(readings.funding, asset)
    const rate = formatFundingRate(funding?.ratePercent)
    const direction = funding === undefined ? '' : resolve(`positioning.paymentDirections.${funding.paymentDirection}`)
    const rateClass = funding === undefined ? undefined : funding.ratePercent > 0 ? 'bull' : funding.ratePercent < 0 ? 'bear' : undefined
    const lastPoint = positioningSeriesOf(readings.positioning, asset)?.at(-1)
    const change = positioningChangeOf(readings.positioning, asset)?.h24Pct
    const verdictWord = dogDetailSignalWord(readings.positioning, resolve)
    let signalNote = ''
    if (readings.positioning.state === 'available') {
      const signal = readings.positioning.signal
      if (signal.state === 'hidden') signalNote = resolve('positioning.states.neutral')
      else if (signal.state === 'alert') signalNote = resolve(signal.direction === 'short' ? 'dogDetail.dutySignalShort' : 'dogDetail.dutySignalLong')
    }
    content = (
      <>
        <div className="dk">
          <span>{resolve('dogDetail.dutyFundingLabel', { asset: assetLabel })}</span>
          <b className={rateClass}>{rate ?? notConnected}</b>
          <em>{direction}</em>
        </div>
        <div className="dk">
          <span>{resolve('dogDetail.dutyNotionalLabel', { asset: assetLabel })}</span>
          <b>{lastPoint === undefined ? notConnected : formatDashboardNotional(lastPoint.notionalUsd)}</b>
          <em>{change === undefined ? '' : resolve('dogDetail.dutyNotionalSub', { change: formatSignedPercent(change) })}</em>
        </div>
        <div className="dk">
          <span>{resolve('dogDetail.dutyFlowLabel')}</span>
          <b>{change === undefined ? notConnected : formatSignedPercent(change)}</b>
          <em>{resolve('dogDetail.dutyFlowSub')}</em>
        </div>
        <div className="dk">
          <span>{resolve('dogDetail.dutyLiquidationLabel')}</span>
          <b className="ok">{verdictWord}</b>
          <em>{signalNote}</em>
        </div>
      </>
    )
  }
  return (
    <div className="duty">
      <div className="duty-h">
        <span>{resolve('dogDetail.dutyTitle')}</span>
        <span className="duty-q">{resolve('dogDetail.dutyQuestion')}</span>
      </div>
      <div className="duty-grid">{content}</div>
    </div>
  )
}
