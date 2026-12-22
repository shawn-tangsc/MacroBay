import { LoadingState } from '@platform/ui/components/loading'

import { useDerivativesText } from '../../../i18n'
import { useDogDetail } from './DogDetailContext'
import { dogDetailSignalWord } from './DogDetailSignalText'
import {
  formatDashboardNotional, formatFundingRate, formatSignedPercent, latestFundingOf,
  positioningChangeOf, positioningSeriesOf
} from './dogDetailModel'

/**
 * 本职四格：资金费率 / 持仓名义额 / 钱在怎么动（同一个 h24Pct）/ 强平判定（positioning.signal 口径）。
 *
 * 每一格各自挂它的数据源状态：加载走平台 inline LoadingState；确实没有写「—」+ 这段没有记录；
 * 读失败写「未接」。任何一路失败不把另一路已到的数顶掉。副标题按真实 signal 状态派生。
 */
export function DogDetailDuty(): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const readings = useDogDetail()
  const asset = readings.asset
  const assetLabel = resolve(asset === 'eth' ? 'cockpit.assetEth' : 'cockpit.assetBtc')
  const notConnected = resolve('cockpit.notConnected')
  const missingValue = resolve('positioning.missingValue')
  const noRecord = resolve('cockpitDrawer.extrasEmpty')
  const loadingNode = <LoadingState layout="inline" size="sm" label={resolve('dogDetail.loading')} />
  const fundingState = readings.funding.state
  const positioningState = readings.positioning.state

  // 资金费率那一格（只看 funding）
  let rateNode: React.JSX.Element
  let rateClass: string | undefined
  let fundingNote = ''
  if (fundingState === 'loading') {
    rateNode = loadingNode
  } else if (fundingState === 'unavailable') {
    rateNode = <>{notConnected}</>
  } else if (fundingState === 'empty') {
    rateNode = <>{missingValue}</>
    fundingNote = noRecord
  } else {
    const funding = latestFundingOf(readings.funding, asset)
    const rate = formatFundingRate(funding?.ratePercent)
    rateClass = funding === undefined ? undefined : funding.ratePercent > 0 ? 'bull' : funding.ratePercent < 0 ? 'bear' : undefined
    if (funding === undefined) {
      rateNode = <>{notConnected}</>
    } else {
      rateNode = <>{rate}</>
      fundingNote = resolve(`positioning.paymentDirections.${funding.paymentDirection}`)
    }
  }

  // 持仓那三格（只看 positioning）
  let notionalNode: React.JSX.Element
  let notionalNote = ''
  let flowNode: React.JSX.Element
  let flowNote = ''
  let verdictNode: React.JSX.Element = <>{notConnected}</>
  let signalNote = ''
  if (positioningState === 'loading') {
    notionalNode = loadingNode
    flowNode = loadingNode
    verdictNode = loadingNode
  } else if (positioningState === 'unavailable') {
    notionalNode = <>{notConnected}</>
    flowNode = <>{notConnected}</>
    verdictNode = <>{notConnected}</>
  } else if (positioningState === 'empty') {
    notionalNode = <>{missingValue}</>
    flowNode = <>{missingValue}</>
    notionalNote = noRecord
    flowNote = noRecord
    signalNote = noRecord
    verdictNode = <>{missingValue}</>
  } else {
    const lastPoint = positioningSeriesOf(readings.positioning, asset)?.at(-1)
    const change = positioningChangeOf(readings.positioning, asset)?.h24Pct
    notionalNode = <>{lastPoint === undefined ? notConnected : formatDashboardNotional(lastPoint.notionalUsd)}</>
    if (change !== undefined) notionalNote = resolve('dogDetail.dutyNotionalSub', { change: formatSignedPercent(change) })
    flowNode = <>{change === undefined ? notConnected : formatSignedPercent(change)}</>
    flowNote = resolve('dogDetail.dutyFlowSub')
    verdictNode = <>{dogDetailSignalWord(readings.positioning, resolve)}</>
    const signal = readings.positioning.signal
    if (signal.state === 'hidden') signalNote = resolve('positioning.states.neutral')
    else if (signal.state === 'alert') signalNote = resolve(signal.direction === 'short' ? 'dogDetail.dutySignalShort' : 'dogDetail.dutySignalLong')
  }
  return (
    <div className="duty">
      <div className="duty-h">
        <span>{resolve('dogDetail.dutyTitle')}</span>
        <span className="duty-q">{resolve('dogDetail.dutyQuestion')}</span>
      </div>
      <div className="duty-grid">
        <div className="dk">
          <span>{resolve('dogDetail.dutyFundingLabel', { asset: assetLabel })}</span>
          <b className={rateClass}>{rateNode}</b>
          <em>{fundingNote}</em>
        </div>
        <div className="dk">
          <span>{resolve('dogDetail.dutyNotionalLabel', { asset: assetLabel })}</span>
          <b>{notionalNode}</b>
          <em>{notionalNote}</em>
        </div>
        <div className="dk">
          <span>{resolve('dogDetail.dutyFlowLabel')}</span>
          <b>{flowNode}</b>
          <em>{flowNote}</em>
        </div>
        <div className="dk">
          <span>{resolve('dogDetail.dutyLiquidationLabel')}</span>
          <b className="ok">{verdictNode}</b>
          <em>{signalNote}</em>
        </div>
      </div>
    </div>
  )
}
