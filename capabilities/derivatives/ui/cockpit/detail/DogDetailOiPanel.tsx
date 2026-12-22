import { LoadingState } from '@platform/ui/components/loading'
import { Segmented } from '@platform/ui/components/segmented'

import { useDerivativesText } from '../../../i18n'
import { positioningStateFor } from '../../../model/dashboardOpenInterestModel'
import { useDogDetail } from './DogDetailContext'
import {
  formatDashboardNotional, formatFundingRate, formatSignedPercent, fundingSeriesOf,
  latestFundingOf, positioningChangeOf, positioningSeriesOf
} from './dogDetailModel'
import { DogDetailFundingChart, DogDetailOiChart } from './DogDetailOiCharts'
import { DogDetailPanelHead } from './DogDetailPanelHead'
import { DogDetailSlot } from './DogDetailSlot'
import { dogDetailSignalWord } from './DogDetailSignalText'
import { positioningStateLabelKeys } from '../../positioning/positioningAsset'

/** 持仓名义额与资金费率：BTC/ETH 两张卡同时列；7天/24小时真换图表窗口。 */
export function DogDetailOiPanel(): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const readings = useDogDetail()
  const notConnected = resolve('cockpit.notConnected')
  const upArrow = resolve('positioning.changeArrows.up')
  const downArrow = resolve('positioning.changeArrows.down')
  const positioningState = readings.positioning.state
  const fundingState = readings.funding.state
  const loading = positioningState === 'loading' || fundingState === 'loading'
  const unavailable = positioningState === 'unavailable' || fundingState === 'unavailable'
  const empty = positioningState === 'empty' || fundingState === 'empty'
  const retry = (): void => {
    if (readings.positioning.state === 'unavailable' || readings.positioning.state === 'empty') readings.positioning.onReload()
    else readings.reloadFunding()
  }
  let cardsBody: React.JSX.Element
  if (loading) {
    cardsBody = <div className="zd-slot-state zd-slot-state--cards"><LoadingState fill label={resolve('dogDetail.loading')} /></div>
  } else if (unavailable) {
    cardsBody = <div className="zd-slot-state zd-slot-state--cards"><DogDetailSlot kind="error" onRetry={retry} /></div>
  } else if (empty) {
    cardsBody = <div className="zd-slot-state zd-slot-state--cards"><DogDetailSlot kind="empty" /></div>
  } else {
    cardsBody = (
      <>
        {(['btc', 'eth'] as const).map((side) => {
          const sideLabel = resolve(side === 'eth' ? 'cockpit.assetEth' : 'cockpit.assetBtc')
          const series = positioningSeriesOf(readings.positioning, side)
          const last = series?.at(-1)
          const previous = series?.at(-2)
          const arrow = last === undefined ? '' : previous !== undefined && last.notionalUsd < previous.notionalUsd ? downArrow : upArrow
          const funding = latestFundingOf(readings.funding, side)
          const fundingSeries = fundingSeriesOf(readings.funding, side)
          const fundingPrevious = fundingSeries?.at(-2)
          const rate = formatFundingRate(funding?.ratePercent)
          const rateArrow = funding === undefined ? '' : fundingPrevious !== undefined && funding.ratePercent < fundingPrevious.ratePercent ? downArrow : upArrow
          const direction = funding === undefined ? '' : resolve(`positioning.paymentDirections.${funding.paymentDirection}`)
          const change = positioningChangeOf(readings.positioning, side)
          const changeText = (value: number | undefined): string => value === undefined ? '—' : formatSignedPercent(value)
          const changeClass = (value: number | undefined): string | undefined => value === undefined || value === 0 ? undefined : value > 0 ? 'bull' : 'bear'
          const state = positioningStateFor(readings.positioning, fundingSeries, change)
          const stateWord = state === undefined ? undefined : resolve(positioningStateLabelKeys[state])
          return (
            <div className={`oi-card ${side}`} key={side}>
              <div className="oi-sym">{sideLabel}</div>
              <div className="oi-fr">
                <b className={funding === undefined ? undefined : funding.ratePercent > 0 ? 'bull' : funding.ratePercent < 0 ? 'bear' : undefined}>
                  {rate ?? notConnected}
                </b>
                <span className="arr">{rateArrow}</span>
                <em>{direction}</em>
                {stateWord === undefined ? null : <span className="tag">{resolve('dogDetail.stateTag', { state: stateWord })}</span>}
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
        })}
        <div className="oi-judge">
          <span>{resolve('dogDetail.judgeLabel')}</span>
          <b>{dogDetailSignalWord(readings.positioning, resolve)}</b>
        </div>
      </>
    )
  }
  return (
    <div className="panel" id="m-oi">
      <DogDetailPanelHead
        title={resolve('cockpitDrawer.sectionSeries')}
        action={(
          <span id="rangeSeg" className="zd-seg-anchor zd-seg-small">
            <Segmented
              items={[{ value: '7d', labelKey: 'dogDetail.range7d' }, { value: '24h', labelKey: 'dogDetail.range24h' }]}
              value={readings.window}
              onChange={(next) => { readings.setWindow(next === '7d' ? '7d' : '24h') }}
              ariaLabelKey="positioning.windowGroup"
              resolveText={resolve} />
          </span>
        )} />
      <div className="oi-wrap">
        <div className="oi-cards">{cardsBody}</div>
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
