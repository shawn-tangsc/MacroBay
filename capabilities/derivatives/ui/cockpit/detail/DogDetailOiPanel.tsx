import { useDerivativesText } from '../../../i18n'
import { useDogDetail } from './DogDetailContext'
import {
  formatDashboardNotional, formatFundingRate, formatSignedPercent, fundingSeriesOf,
  latestFundingOf, positioningChangeOf, positioningSeriesOf
} from './dogDetailModel'
import { DogDetailFundingChart, DogDetailOiChart } from './DogDetailOiCharts'
import { DogDetailPanelHead } from './DogDetailPanelHead'
import { dogDetailSignalWord } from './DogDetailSignalText'

/** 持仓名义额与资金费率：BTC/ETH 两张卡同时列；7天/24小时真换图表窗口。 */
export function DogDetailOiPanel(): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const readings = useDogDetail()
  const notConnected = resolve('cockpit.notConnected')
  const upArrow = resolve('positioning.changeArrows.up')
  const downArrow = resolve('positioning.changeArrows.down')
  const cards = (['btc', 'eth'] as const).map((side) => {
    const sideLabel = resolve(side === 'eth' ? 'cockpit.assetEth' : 'cockpit.assetBtc')
    const series = positioningSeriesOf(readings.positioning, side)
    const last = series?.at(-1)
    const previous = series?.at(-2)
    const arrow = last === undefined ? '' : previous !== undefined && last.notionalUsd < previous.notionalUsd ? downArrow : upArrow
    const funding = latestFundingOf(readings.funding, side)
    const fundingPrevious = fundingSeriesOf(readings.funding, side)?.at(-2)
    const rate = formatFundingRate(funding?.ratePercent)
    const rateArrow = funding === undefined ? '' : fundingPrevious !== undefined && funding.ratePercent < fundingPrevious.ratePercent ? downArrow : upArrow
    const direction = funding === undefined ? '' : resolve(`positioning.paymentDirections.${funding.paymentDirection}`)
    const change = positioningChangeOf(readings.positioning, side)
    const changeText = (value: number | undefined): string => value === undefined ? '—' : formatSignedPercent(value)
    const changeClass = (value: number | undefined): string | undefined => value === undefined || value === 0 ? undefined : value > 0 ? 'bull' : 'bear'
    return (
      <div className={`oi-card ${side}`} key={side}>
        <div className="oi-sym">{sideLabel}</div>
        <div className="oi-fr">
          <b className={funding === undefined ? undefined : funding.ratePercent > 0 ? 'bull' : funding.ratePercent < 0 ? 'bear' : undefined}>
            {rate ?? notConnected}
          </b>
          <span className="arr">{rateArrow}</span>
          <em>{direction}</em>
          <span className="tag">{resolve('dogDetail.neutralTag')}</span>
        </div>
        <div className="oi-row">
          <span>{resolve('positioning.notional')}</span>
          <b>{last === undefined ? notConnected : formatDashboardNotional(last.notionalUsd)}</b>
          <span className="arr">{arrow}</span>
        </div>
        <div className="oi-row sub">
          <span />
          <span>{resolve('positioning.change1h')} <b className={changeClass(change?.h1Pct)}>{changeText(change?.h1Pct)}</b></span>
          <span>{resolve('positioning.change24h')} <b className={changeClass(change?.h24Pct)}>{changeText(change?.h24Pct)}</b></span>
        </div>
      </div>
    )
  })
  return (
    <div className="panel" id="m-oi">
      <DogDetailPanelHead
        title={resolve('cockpitDrawer.sectionSeries')}
        action={(
          <div className="seg small" id="rangeSeg" role="group" aria-label={resolve('positioning.windowGroup')}>
            <button type="button" className={readings.window === '7d' ? 'on' : undefined} aria-pressed={readings.window === '7d'}
              onClick={() => { readings.setWindow('7d') }}>{resolve('dogDetail.range7d')}</button>
            <button type="button" className={readings.window === '24h' ? 'on' : undefined} aria-pressed={readings.window === '24h'}
              onClick={() => { readings.setWindow('24h') }}>{resolve('dogDetail.range24h')}</button>
          </div>
        )} />
      <div className="oi-wrap">
        <div className="oi-cards">
          {cards}
          <div className="oi-judge">
            <span>{resolve('dogDetail.judgeLabel')}</span>
            <b>{dogDetailSignalWord(readings.positioning, resolve)}</b>
          </div>
        </div>
        <div className="oi-charts">
          <div className="mini-t">{resolve('positioning.notional')}</div>
          <DogDetailOiChart positioning={readings.positioning} />
          <div className="mini-t">{resolve('positioning.rateLabel')}</div>
          <DogDetailFundingChart funding={readings.funding} window={readings.window} />
        </div>
      </div>
    </div>
  )
}
