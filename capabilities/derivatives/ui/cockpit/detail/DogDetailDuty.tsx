import { useDerivativesText } from '../../../i18n'
import { useDogDetail } from './DogDetailContext'
import { dogDetailSignalWord } from './DogDetailSignalText'
import {
  formatFundingRate, formatSignedPercent, latestFundingOf, positioningChangeOf,
  positioningSeriesOf, formatDashboardNotional
} from './dogDetailModel'

/**
 * 本职四格：资金费率 / 持仓名义额 / 钱在怎么动（同一个 h24Pct）/ 强平判定（positioning.signal 口径）。
 * 四格的值全部来自真实读口；缺数据写「未接」，不写 0、不编数。
 */
export function DogDetailDuty(): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const readings = useDogDetail()
  const asset = readings.asset
  const assetLabel = resolve(asset === 'eth' ? 'cockpit.assetEth' : 'cockpit.assetBtc')
  const notConnected = resolve('cockpit.notConnected')
  const funding = latestFundingOf(readings.funding, asset)
  const rate = formatFundingRate(funding?.ratePercent)
  const direction = funding === undefined ? '' : resolve(`positioning.paymentDirections.${funding.paymentDirection}`)
  const rateClass = funding === undefined ? undefined : funding.ratePercent > 0 ? 'bull' : funding.ratePercent < 0 ? 'bear' : undefined
  const lastPoint = positioningSeriesOf(readings.positioning, asset)?.at(-1)
  const change = positioningChangeOf(readings.positioning, asset)?.h24Pct
  const verdictWord = dogDetailSignalWord(readings.positioning, resolve)
  return (
    <div className="duty">
      <div className="duty-h">
        <span>{resolve('dogDetail.dutyTitle')}</span>
        <span className="duty-q">{resolve('dogDetail.dutyQuestion')}</span>
      </div>
      <div className="duty-grid">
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
          <em>{resolve('positioning.states.neutral')}</em>
        </div>
      </div>
    </div>
  )
}
