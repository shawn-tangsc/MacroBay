import { Tooltip } from '@platform/ui/components/tooltip'

import { useDerivativesText } from '../../../i18n'
import { base } from '../cockpitExtrasFormat'
import { useDogDetail } from './DogDetailContext'
import { formatPrice, formatUsd } from './dogDetailModel'
import { DogDetailPanelHead } from './DogDetailPanelHead'
import { DogDetailSlot, slotKindOf } from './DogDetailSlot'
import { dogDetailPanelTones } from './DogDetailTone'

/** 实时爆仓列表（最近一批、单所样本）——固定外框、内部纵向滚动，行高不变。空与读失败分开。 */
export function DogDetailLiveList(): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const readings = useDogDetail()
  const tones = dogDetailPanelTones(readings)
  const loading = readings.extrasLoading
  const state = readings.extras.liquidationOrders
  const rows = loading ? undefined : state.state === 'available' && state.value.length > 0 ? state.value : undefined
  const kind = loading ? 'loading' : rows === undefined
    ? (state.state === 'empty' || state.state === 'available' ? 'empty' : slotKindOf(state.state) ?? 'error')
    : undefined
  return (
    <div className="panel left-list" id="m-live">
      <DogDetailPanelHead title={resolve('cockpitDrawer.anchorOrders')} tone={tones.orders} />
      <div className="list-sub">{resolve('cockpitDrawer.ordersScope')}</div>
      {rows === undefined ? (
        <div className="liq-list">
          <div className="zd-slot-state"><DogDetailSlot kind={kind ?? 'error'} onRetry={readings.reloadExtras} /></div>
        </div>
      ) : (
        <div className="liq-list" tabIndex={0} aria-label={resolve('cockpitDrawer.anchorOrders')}>
          {rows.map((row, index) => (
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

/**
 * 巨鲸持仓（仅 Hyperliquid 链上样本）：按价格档的仓位堆 + 同一批最大的几笔。
 * bands 与 top 各自有加载/空/错态：一侧缺了只在该半侧显示状态，另一侧照常出数。
 */
export function DogDetailWhaleList(): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const readings = useDogDetail()
  const tones = dogDetailPanelTones(readings)
  const loading = readings.extrasLoading
  const { bands, top } = readings.extras.whale
  const bandsRows = loading ? undefined : bands.state === 'available' && bands.value.length > 0 ? bands.value : undefined
  const topRows = loading ? undefined : top.state === 'available' && top.value.length > 0 ? top.value : undefined
  const halfKind = (state: { state: string }): 'empty' | 'error' =>
    state.state === 'empty' || state.state === 'available' ? 'empty' : 'error'
  const hasRows = bandsRows !== undefined || topRows !== undefined
  return (
    <div className="panel left-list" id="m-whale">
      <DogDetailPanelHead title={resolve('cockpitDrawer.anchorWhale')} tone={tones.whales} />
      <div className="list-sub">{resolve('cockpitDrawer.whaleScope')}</div>
      <div className="whale" {...(hasRows ? { tabIndex: 0 } : {})} aria-label={resolve('cockpitDrawer.anchorWhale')}>
        {loading ? (
          <div className="zd-slot-state"><DogDetailSlot kind="loading" /></div>
        ) : bandsRows === undefined ? (
          <div className="zd-slot-state zd-slot-state--half">
            <DogDetailSlot kind={halfKind(bands)} onRetry={readings.reloadExtras} />
          </div>
        ) : bandsRows.map((row, index) => (
          <div className={`wh-row ${row.direction === 'long' ? 'long' : 'short'}`} key={`band-${row.direction}-${row.priceBandLow}-${index}`}>
            <span className="sd">{resolve(row.direction === 'long' ? 'cockpitDrawer.sideLong' : 'cockpitDrawer.sideShort')}</span>
            <span>{formatPrice(row.priceBandLow)}</span>
            <span className="n">{String(row.positions)}</span>
            <span className="v">{formatUsd(row.positionUsd)}</span>
          </div>
        ))}
        {loading ? null : <div className="wh-sep" />}
        {loading ? null : topRows === undefined ? (
          <div className="zd-slot-state zd-slot-state--half">
            <DogDetailSlot kind={halfKind(top)} onRetry={readings.reloadExtras} />
          </div>
        ) : topRows.map((row, index) => (
          <div className={`wh-row ${row.direction === 'long' ? 'long' : 'short'}`} key={`top-${row.userId}-${row.entryPrice}-${index}`}>
            <span className="sd">{resolve(row.direction === 'long' ? 'cockpitDrawer.sideLong' : 'cockpitDrawer.sideShort')}</span>
            <span>{`${row.leverage.toFixed(0)}x`}</span>
            <span className="n">{`${base(row.sizeBase)} ${resolve('cockpitDrawer.baseUnit')}`}</span>
            <span className="v">{formatUsd(row.positionUsd)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
