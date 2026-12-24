import { Switch } from 'antd'

import { Tooltip } from '@platform/ui/components/tooltip'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import { useDerivativesText } from '../../../i18n'
import dogHero from '../../assets/dogDetailHero.png'
import { PositioningFootprintChart } from '../../positioning/PositioningFootprintChart'
import { footprintLiquidationBands } from '../../positioning/positioningFootprintModel'
import { PositioningRatioChart } from '../../positioning/PositioningRatioChart'
import { CockpitLiquidationBars } from '../CockpitLiquidationBars'
import { CockpitLiquidationMap } from '../CockpitDrawerExtras'
import { CockpitLiquidationHeatmapView } from '../CockpitLiquidationHeatmap'
import { usd } from '../cockpitExtrasFormat'
import { useDogDetail } from './DogDetailContext'
import { DogDetailDuty } from './DogDetailDuty'
import { DogDetailLatestAnalysis } from './DogDetailLatestAnalysis'
import { DogDetailLiveList, DogDetailWhaleList } from './DogDetailLists'
import { DogDetailOiPanel } from './DogDetailOiPanel'
import { DogDetailPanelHead } from './DogDetailPanelHead'
import {
  dogDetailHeatThresholds, dogDetailMapThresholds, dogDetailMapZones, dogDetailMoney,
  formatMovePct, formatPrice, formatUsd
} from './dogDetailModel'
import { DogDetailSlot, slotKindOf } from './DogDetailSlot'
import { dogDetailPanelTones } from './DogDetailTone'
import { DogDetailWorkLog } from './DogDetailWorkLog'

/** 戌狗详情主体：左舞台（场景 / 值班 / 本职 / 成交密集带）+ 右驾驶舱 + 两列名单。 */
export function DogDetailMain(): React.JSX.Element {
  const { resolve, text: copy } = useDerivativesText()
  const formatTime = useShellTimeFormat()
  const readings = useDogDetail()
  const tones = dogDetailPanelTones(readings)
  const runtime = readings.runtime
  const runtimeRunning = runtime?.running === true
  const statusText = runtime === undefined
    ? resolve('cockpit.notConnected')
    : runtimeRunning ? resolve('dogDetail.onDuty') : resolve('dogDetail.statusIdle')
  const mapState = readings.liquidation.state
  const mapPrice = mapState.state === 'available' ? (readings.quote?.price ?? mapState.result.lastPrice) : undefined
  const chartQuote = mapPrice !== undefined && Number.isFinite(mapPrice) && mapPrice > 0 ? { price: mapPrice } : undefined
  const zones = mapState.state === 'available' && mapPrice !== undefined && mapPrice > 0
    ? dogDetailMapZones(mapState.result.levels, mapPrice)
    : undefined
  const mapThresholds = mapState.state === 'available' ? dogDetailMapThresholds(mapState.result.levels) : undefined
  const heatState = readings.extras.liquidationHeatmap
  const heatThresholds = heatState?.state === 'available' ? dogDetailHeatThresholds(heatState.value.cells) : undefined
  const barsState = readings.extras.liquidationBars
  const bars = barsState.state === 'available' ? [...barsState.value].sort((left, right) => Date.parse(left.bucketAt) - Date.parse(right.bucketAt)) : undefined
  const barsPeak = bars === undefined || bars.length === 0
    ? undefined
    : Math.max(...bars.map((row) => Math.max(row.longUsd, row.shortUsd)))
  const canLayer = readings.footprint.state.state === 'available' && mapState.state === 'available'
  const layerLabel = resolve('positioning.liquidationToggle')
  const layerReason = resolve('dogDetail.liquidationLayerUnavailable')
  const layerSwitch = (
    <Switch
      className="zd-switch"
      size="small"
      checked={readings.liquidationLayerOn && canLayer}
      disabled={!canLayer}
      onChange={(checked) => { readings.setLiquidationLayerOn(checked) }}
      aria-label={canLayer ? layerLabel : `${layerLabel} · ${layerReason}`} />
  )
  const footprintState = readings.footprint.state
  const ratioState = readings.ratio.state
  return (
    <div className="main">
      <aside className="stage-panel">
        <div className="scene" id="scene">
          <img className="hero" src={dogHero} alt={resolve('dogDetail.dogAlt')} />
          <div className="scene-fade" />
          <div className="scan" aria-hidden="true" />
          <div className="holo" aria-hidden="true">
            <i className="ring r1" /><i className="ring r2" /><i className="ring r3" /><i className="sweep" />
          </div>
          <div className="lantern" aria-hidden="true" />
          <div className="scene-tag"><span className="dot" />{resolve(runtimeRunning ? 'dogDetail.sceneTagDuty' : 'dogDetail.sceneTag')}</div>
          <DogDetailWorkLog />
        </div>
        <div className="dog-status">
          <span className="dot" /><span className="who-mini">{resolve('dogDetail.dogName')}</span>
          <span id="dogStatus">{statusText}</span>
        </div>
        <DogDetailDuty />
        <div className="side-lists">
          <div className="panel" id="m-vp">
            <DogDetailPanelHead
              title={resolve('positioning.footprintTitle')}
              tone={tones.footprint}
              action={canLayer ? (
                <label className="toggle"><span>{layerLabel}</span>{layerSwitch}</label>
              ) : (
                <Tooltip labelKey="dogDetail.liquidationLayerUnavailable" resolveText={resolve}>
                  <label className="toggle" tabIndex={0} aria-label={layerReason}><span>{layerLabel}</span>{layerSwitch}</label>
                </Tooltip>
              )} />
            <div className="chart" id="vpChart">
              {(() => {
                const kind = slotKindOf(footprintState.state)
                if (kind !== undefined) {
                  return <div className="zd-slot-state"><DogDetailSlot kind={kind} onRetry={readings.footprint.reload} /></div>
                }
                if (footprintState.state !== 'available') return null
                if (footprintState.result.bands[readings.asset].length === 0) {
                  return <div className="zd-slot-state"><DogDetailSlot kind="empty" /></div>
                }
                const bands = readings.liquidationLayerOn && mapState.state === 'available'
                  ? footprintLiquidationBands(mapState.result, readings.asset)
                  : []
                return (
                  <PositioningFootprintChart
                    result={footprintState.result}
                    asset={readings.asset}
                    text={copy.positioning}
                    liquidationBands={bands} />
                )
              })()}
            </div>
          </div>
        </div>
        <div className="right-lists">
          <DogDetailLiveList />
          <DogDetailWhaleList />
        </div>
      </aside>
      <section className="cockpit" id="cockpit">
        <DogDetailLatestAnalysis />
        <DogDetailOiPanel />
        <div className="panel" id="m-hist">
          <DogDetailPanelHead title={resolve('cockpitDrawer.anchorLiquidationBars')} tone={tones.liquidations} />
          <div className="chart">
            {(() => {
              if (readings.extrasLoading) return <div className="zd-slot-state"><DogDetailSlot kind="loading" /></div>
              if (barsState.state !== 'available') {
                return (
                  <div className="zd-slot-state">
                    <DogDetailSlot kind={barsState.state === 'empty' ? 'empty' : 'error'} onRetry={readings.reloadExtras} />
                  </div>
                )
              }
              if (barsState.value.length === 0) return <div className="zd-slot-state"><DogDetailSlot kind="empty" /></div>
              return <CockpitLiquidationBars extras={readings.extras} text={copy.cockpitDrawer} formatTime={formatTime} caption={false} fillHeight />
            })()}
          </div>
          {bars !== undefined && bars.length > 0 && barsPeak !== undefined ? (
            <div className="note">
              {resolve('dogDetail.barsCaption', {
                value: formatUsd(barsPeak),
                count: String(bars.length),
                from: formatTime(bars[0]!.bucketAt, 'minute'),
                to: formatTime(bars[bars.length - 1]!.bucketAt, 'minute')
              })}
            </div>
          ) : null}
        </div>
        <div className="panel" id="m-lsr">
          <DogDetailPanelHead title={resolve('positioning.ratioTitle')} tone={tones.ratios} />
          <div className="chart">
            {(() => {
              const kind = slotKindOf(ratioState.state)
              if (kind !== undefined) {
                return <div className="zd-slot-state"><DogDetailSlot kind={kind} onRetry={readings.ratio.reload} /></div>
              }
              if (ratioState.state !== 'available') return null
              return (
                <PositioningRatioChart
                  result={ratioState.result}
                  text={copy.positioning}
                  asset={readings.asset}
                  onAssetChange={(next) => { readings.setAsset(next) }}
                  compact />
              )
            })()}
          </div>
        </div>
        <div className="panel" id="m-liqmap">
          <DogDetailPanelHead title={resolve('cockpitDrawer.anchorMap')} meta={resolve('cockpitDrawer.heatmapEstimate')} tone={tones.map} />
          {zones !== undefined && mapPrice !== undefined ? (
            <div className="liq-top">
              {zones.below === undefined ? <span /> : (
                <div className="liq-tag long">
                  <i />{resolve('cockpitDrawer.mapZoneBelow')} · <b>{dogDetailMoney(zones.below.notionalUsd, resolve('cockpitDrawer.unitWan'), resolve('cockpitDrawer.unitYi'))}</b>
                  {' / '}{formatPrice(Math.round(zones.below.price))} <em>{formatMovePct(zones.below.movePct)}</em>
                </div>
              )}
              {zones.above === undefined ? <span /> : (
                <div className="liq-tag short">
                  <i />{resolve('cockpitDrawer.mapZoneAbove')} · <b>{dogDetailMoney(zones.above.notionalUsd, resolve('cockpitDrawer.unitWan'), resolve('cockpitDrawer.unitYi'))}</b>
                  {' / '}{formatPrice(Math.round(zones.above.price))} <em>{formatMovePct(zones.above.movePct)}</em>
                </div>
              )}
            </div>
          ) : null}
          <div className="chart">
            {(() => {
              const kind = slotKindOf(mapState.state)
              if (kind !== undefined) {
                return <div className="zd-slot-state"><DogDetailSlot kind={kind} onRetry={readings.liquidation.reload} /></div>
              }
              if (mapState.state !== 'available') return null
              if (mapPrice === undefined || mapState.result.levels.length === 0) {
                return <div className="zd-slot-state"><DogDetailSlot kind="empty" /></div>
              }
              return (
                <CockpitLiquidationMap
                  levels={mapState.result.levels}
                  lastPrice={mapPrice}
                  text={copy.cockpitDrawer}
                  chrome={false}
                  fillHeight />
              )
            })()}
          </div>
          <div className="legend">
            {mapThresholds === undefined ? null : (
              <>
                <span><i className="sw s1" />{`${resolve('cockpitDrawer.mapBarLow')} ≤${dogDetailMoney(mapThresholds.low, resolve('cockpitDrawer.unitWan'), resolve('cockpitDrawer.unitYi'))}`}</span>
                <span><i className="sw s2" />{`${resolve('cockpitDrawer.mapBarMid')} ≤${dogDetailMoney(mapThresholds.high, resolve('cockpitDrawer.unitWan'), resolve('cockpitDrawer.unitYi'))}`}</span>
                <span><i className="sw s3" />{`${resolve('cockpitDrawer.mapBarHigh')} >${dogDetailMoney(mapThresholds.high, resolve('cockpitDrawer.unitWan'), resolve('cockpitDrawer.unitYi'))}`}</span>
              </>
            )}
            <span><i className="ln lg" />{resolve('cockpitDrawer.mapLegendLong')}</span>
            <span><i className="ln lr" />{resolve('cockpitDrawer.mapLegendShort')}</span>
            <span className="muted">{resolve('dogDetail.mapLeverage')}</span>
          </div>
          <div className="note">{resolve('dogDetail.mapCaption')}</div>
        </div>
        <div className="panel" id="m-heat">
          <DogDetailPanelHead title={resolve('cockpitDrawer.anchorHeatmap')} meta={resolve('cockpitDrawer.heatmapEstimate')} tone={tones.heatmap} />
          <div className="chart">
            {(() => {
              if (readings.extrasLoading) return <div className="zd-slot-state"><DogDetailSlot kind="loading" /></div>
              if (heatState === undefined || heatState.state === 'unavailable' || heatState.state === 'not-configured') {
                return <div className="zd-slot-state"><DogDetailSlot kind="error" onRetry={readings.reloadExtras} /></div>
              }
              if (heatState.state === 'empty') return <div className="zd-slot-state"><DogDetailSlot kind="empty" /></div>
              return (
                <CockpitLiquidationHeatmapView
                  extras={readings.extras}
                  text={copy.cockpitDrawer}
                  formatTime={formatTime}
                  {...(chartQuote === undefined ? {} : { quote: chartQuote })}
                  chrome={false}
                  fillHeight />
              )
            })()}
          </div>
          <div className="legend">
            <span className="muted">{resolve('cockpitDrawer.heatmapLegendPrefix')}</span>
            {heatThresholds === undefined ? null : (
              <>
                <span><i className="sw h1" />{resolve('dogDetail.heatBandLow', { value: usd(heatThresholds.low) })}</span>
                <span><i className="sw h2" />{resolve('dogDetail.heatBandMid', { low: usd(heatThresholds.low), high: usd(heatThresholds.high) })}</span>
                <span><i className="sw h3" />{resolve('dogDetail.heatBandHigh', { value: usd(heatThresholds.high) })}</span>
              </>
            )}
            <span className="muted">{resolve('cockpitDrawer.heatmapLegendBrighter')}</span>
            <span className="muted">{resolve('cockpitDrawer.heatmapLegendEmpty')}</span>
          </div>
        </div>
      </section>
    </div>
  )
}
