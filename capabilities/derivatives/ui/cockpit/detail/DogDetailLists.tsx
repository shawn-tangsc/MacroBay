import { Tooltip } from '@platform/ui/components/tooltip'

import { useDerivativesText } from '../../../i18n'
import { base } from '../cockpitExtrasFormat'
import { useDogDetail } from './DogDetailContext'
import { formatPrice, formatUsd } from './dogDetailModel'
import { DogDetailPanelHead } from './DogDetailPanelHead'
import { DogDetailSlot, slotKindOf } from './DogDetailSlot'

/** 实时爆仓列表（最近一批、单所样本）——固定外框、内部纵向滚动，行高不变。 */
export function DogDetailLiveList(): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const readings = useDogDetail()
  const state = readings.extras.liquidationOrders
  const kind = slotKindOf(state.state)
  return (
    <div className="panel left-list" id="m-live">
      <DogDetailPanelHead title={resolve('cockpitDrawer.anchorOrders')} />
      <div className="list-sub">{resolve('cockpitDrawer.ordersScope')}</div>
      {kind !== undefined || state.state !== 'available' ? (
        <div className="liq-list">
          <div className="zd-slot-state"><DogDetailSlot kind={kind ?? 'error'} onRetry={readings.reloadExtras} /></div>
        </div>
      ) : (
        <div className="liq-list" tabIndex={0} aria-label={resolve('cockpitDrawer.anchorOrders')}>
          {state.value.map((row, index) => (
            <div className="lr-row" key={`${row.createdAt}-${row.price}-${row.volUsd}-${row.cexname}-${index}`} data-order={row.createdAt}>
              <span className={row.side === 'long' ? 'side' : 'side short'}>
                {resolve(row.side === 'long' ? 'cockpitDrawer.sideLong' : 'cockpitDrawer.sideShort')}
              </span>
              <span className="amt">{formatUsd(row.volUsd)}</span>
              <span className="px">{formatPrice(row.price)}</span>
              <Tooltip resolveText={resolve} dataText={row.cexname}>
                <span className="ex">{row.cexname}</span>
              </Tooltip>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** 巨鲸持仓（仅 Hyperliquid 链上样本）：按价格档的仓位堆 + 同一批最大的几笔。 */
export function DogDetailWhaleList(): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const readings = useDogDetail()
  const { bands, top } = readings.extras.whale
  const bandsKind = slotKindOf(bands.state)
  const topKind = slotKindOf(top.state)
  const bandsReady = bands.state === 'available'
  const topReady = top.state === 'available'
  const body = bandsReady || topReady ? (
    <div className="whale" tabIndex={0} aria-label={resolve('cockpitDrawer.anchorWhale')}>
      {bandsReady ? bands.value.map((row, index) => (
        <div className={`wh-row ${row.direction === 'long' ? 'long' : 'short'}`} key={`band-${row.direction}-${row.priceBandLow}-${index}`}>
          <span className="sd">{resolve(row.direction === 'long' ? 'cockpitDrawer.sideLong' : 'cockpitDrawer.sideShort')}</span>
          <span>{formatPrice(row.priceBandLow)}</span>
          <span className="n">{String(row.positions)}</span>
          <span className="v">{formatUsd(row.positionUsd)}</span>
        </div>
      )) : null}
      {bandsReady && topReady ? <div className="wh-sep" /> : null}
      {topReady ? top.value.map((row, index) => (
        <div className={`wh-row ${row.direction === 'long' ? 'long' : 'short'}`} key={`top-${row.userId}-${row.entryPrice}-${index}`}>
          <span className="sd">{resolve(row.direction === 'long' ? 'cockpitDrawer.sideLong' : 'cockpitDrawer.sideShort')}</span>
          <span>{`${row.leverage.toFixed(0)}x`}</span>
          <span className="n">{`${base(row.sizeBase)} ${resolve('cockpitDrawer.baseUnit')}`}</span>
          <span className="v">{formatUsd(row.positionUsd)}</span>
        </div>
      )) : null}
    </div>
  ) : (
    <div className="whale">
      <div className="zd-slot-state">
        <DogDetailSlot kind={bandsKind === 'error' || topKind === 'error' ? 'error' : 'empty'} onRetry={readings.reloadExtras} />
      </div>
    </div>
  )
  return (
    <div className="panel left-list" id="m-whale">
      <DogDetailPanelHead title={resolve('cockpitDrawer.anchorWhale')} />
      <div className="list-sub">{resolve('cockpitDrawer.whaleScope')}</div>
      {body}
    </div>
  )
}
