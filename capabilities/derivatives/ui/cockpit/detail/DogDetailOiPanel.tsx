import { LoadingState } from '@platform/ui/components/loading'
import { Segmented } from '@platform/ui/components/segmented'

import { useDerivativesText } from '../../../i18n'
import { positioningStateFor } from '../../../model/dashboardOpenInterestModel'
import { useDogDetail } from './DogDetailContext'
import {
  formatDashboardNotional, formatFundingRate, formatSignedPercent, fundingSeriesOf,
  latestFundingOf, positioningChangeOf, positioningSeriesOf
} from './dogDetailModel'
import { PositioningChartBody } from '../../positioning/PositioningChart'
import { DogDetailPanelHead } from './DogDetailPanelHead'
import { DogDetailSlot } from './DogDetailSlot'
import { dogDetailSignalWord } from './DogDetailSignalText'
import { dogDetailPanelTones } from './DogDetailTone'
import { positioningStateLabelKeys } from '../../positioning/positioningAsset'

/**
 * 持仓名义额与资金费率：BTC/ETH 两张卡同时列；7天/24小时真换图表窗口。
 * 资金费率与持仓/强平各自挂自己的状态：任一路加载/空/失败只影响对应行，不把另一路已到的数顶掉。
 */
export function DogDetailOiPanel(): React.JSX.Element {
  const { resolve, text: copy } = useDerivativesText()
  const readings = useDogDetail()
  const tones = dogDetailPanelTones(readings)
  const notConnected = resolve('cockpit.notConnected')
  const missingValue = resolve('positioning.missingValue')
  const noRecord = resolve('cockpitDrawer.extrasEmpty')
  const upArrow = resolve('positioning.changeArrows.up')
  const downArrow = resolve('positioning.changeArrows.down')
  const loadingNode = <LoadingState layout="inline" size="sm" label={resolve('dogDetail.loading')} />
  const fundingState = readings.funding.state
  const positioningState = readings.positioning.state
  const judgeNode: React.JSX.Element = positioningState === 'loading'
    ? loadingNode
    : positioningState === 'unavailable'
      ? <>{notConnected}</>
      : positioningState === 'empty'
        ? <>{missingValue}</>
        : <>{dogDetailSignalWord(readings.positioning, resolve)}</>
  return (
    <div className="panel" id="m-oi">
      <DogDetailPanelHead
        title={resolve('cockpitDrawer.sectionSeries')}
        tone={tones.series}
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
        <div className="oi-cards">
          {(['btc', 'eth'] as const).map((side) => {
            const sideLabel = resolve(side === 'eth' ? 'cockpit.assetEth' : 'cockpit.assetBtc')
            const funding = latestFundingOf(readings.funding, side)
            const fundingSeries = fundingSeriesOf(readings.funding, side)
            const change = positioningChangeOf(readings.positioning, side)
            const positioningReady = positioningState === 'available'
            const fundingReady = fundingState === 'available' || fundingState === 'partial'
            const series = positioningReady ? positioningSeriesOf(readings.positioning, side) : undefined
            const last = series?.at(-1)
            const previous = series?.at(-2)
            const arrow = last === undefined ? '' : previous !== undefined && last.notionalUsd < previous.notionalUsd ? downArrow : upArrow
            const rateArrow = funding === undefined || !fundingReady ? '' : (fundingSeries?.at(-2) !== undefined && funding.ratePercent < fundingSeries.at(-2)!.ratePercent) ? downArrow : upArrow
            const state = positioningReady && fundingReady ? positioningStateFor(readings.positioning, fundingSeries, change) : undefined
            const stateWord = state === undefined ? undefined : resolve(positioningStateLabelKeys[state])
            const changeText = (value: number | undefined): string => positioningReady ? (value === undefined ? '—' : formatSignedPercent(value)) : '—'
            const changeClass = (value: number | undefined): string | undefined =>
              !positioningReady || value === undefined || value === 0 ? undefined : value > 0 ? 'bull' : 'bear'
            let fundingValue: React.JSX.Element
            let fundingNote = ''
            let fundingClass: string | undefined
            if (fundingState === 'loading') {
              fundingValue = loadingNode
            } else if (fundingState === 'unavailable') {
              fundingValue = <>{notConnected}</>
            } else if (fundingState === 'empty') {
              fundingValue = <>{missingValue}</>
              fundingNote = noRecord
            } else if (funding === undefined) {
              fundingValue = <>{notConnected}</>
            } else {
              fundingValue = <>{formatFundingRate(funding.ratePercent) ?? notConnected}</>
              fundingNote = resolve(`positioning.paymentDirections.${funding.paymentDirection}`)
              fundingClass = funding.ratePercent > 0 ? 'bull' : funding.ratePercent < 0 ? 'bear' : undefined
            }
            let notionalValue: React.JSX.Element
            if (positioningState === 'loading') notionalValue = loadingNode
            else if (positioningState === 'unavailable') notionalValue = <>{notConnected}</>
            else if (positioningState === 'empty') notionalValue = <>{missingValue}</>
            else notionalValue = <>{last === undefined ? notConnected : formatDashboardNotional(last.notionalUsd)}</>
            return (
              <div className={`oi-card ${side}`} key={side}>
                <div className="oi-sym">{sideLabel}</div>
                <div className="oi-fr">
                  <b className={fundingClass}>{fundingValue}</b>
                  {rateArrow === '' ? null : <span className="arr">{rateArrow}</span>}
                  <em>{fundingNote}</em>
                  {stateWord === undefined ? null : <span className="tag">{resolve('dogDetail.stateTag', { state: stateWord })}</span>}
                </div>
                <div className="oi-row">
                  <span>{resolve('positioning.notional')}</span>
                  <b>{notionalValue}</b>
                  {arrow === '' ? null : <span className="arr">{arrow}</span>}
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
            <b>{judgeNode}</b>
          </div>
        </div>
        <div className="oi-charts">
          <div className="chart">
            {(() => {
              const chartPositioning = positioningState === 'available' ? readings.positioning : undefined
              const chartFunding = fundingState === 'available' || fundingState === 'partial' ? readings.funding : undefined
              if (chartPositioning !== undefined || chartFunding !== undefined) {
                return (
                  <PositioningChartBody
                    {...(chartPositioning === undefined ? {} : { positioning: chartPositioning })}
                    {...(chartFunding === undefined ? {} : { funding: chartFunding })}
                    text={copy.positioning}
                    fundingNote="" />
                )
              }
              if (positioningState === 'loading' || fundingState === 'loading') {
                return <div className="zd-slot-state"><DogDetailSlot kind="loading" /></div>
              }
              if (positioningState === 'unavailable' || fundingState === 'unavailable') {
                return (
                  <div className="zd-slot-state">
                    <DogDetailSlot kind="error" onRetry={() => {
                      if (readings.positioning.state === 'unavailable') readings.positioning.onReload()
                      else readings.reloadFunding()
                    }} />
                  </div>
                )
              }
              return <div className="zd-slot-state"><DogDetailSlot kind="empty" /></div>
            })()}
          </div>
        </div>
      </div>
    </div>
  )
}
