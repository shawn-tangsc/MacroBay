import type { DashboardPositioningViewState } from '../../model/dashboardOpenInterestModel'
import type { DashboardFundingRateHistoryState } from '../../model/dashboardFundingRateHistoryModel'
import type { PositioningCells } from '../../model/dashboardPositioningSourceState'
import type { OpenInterestWindow } from '../../contracts/openInterestHistory'
import { useDerivativesText } from '../../i18n'
import { PositioningPanel } from '../positioning/PositioningPanel'
import { WindowTabs } from '../positioning/positioningWindowTabs'
import { positioningSeriesCardStatusTone } from '../positioning/positioningCardStatusTone'

import { CockpitCard } from './CockpitCard'

import './cockpitCard.css'

/**
 * 合约驾驶舱卡挂载点（2026-12-22）：保留原卡骨架（卡头徽记/卡名/状态灯/ⓘ/入口、列宽与高度占位），
 * 卡头以下只换内容：`PositioningPanel variant="embedded"` 的正文（BTC/ETH 两行读数 + 持仓名义额曲线
 * 与资金费率 8h 柱），数据直接复用页面已有状态，不新开读口。
 *
 * 旧三表盘 / 费率小图 / 多空比 / 价位尺 / OBS 行已从这张卡撤掉，只在抽屉的仪表盘段保留。
 */
export type CockpitCardSlotProps = Readonly<{
  positioning: DashboardPositioningViewState
  funding: DashboardFundingRateHistoryState
  /** 7天/24小时窗口；与抽屉共用同一份状态。 */
  window: OpenInterestWindow
  onWindowChange: (window: OpenInterestWindow) => void
  /** 两格的源可用性（页面用 `projectPositioningCells` 判过），原样交给 `PositioningPanel`。 */
  cells?: PositioningCells
  /** 未配置 / 未启用时的去启用入口（产品注入现有数据源抽屉）；不传则整颗不渲染。 */
  onOpenSources?: () => void
  /** 打开抽屉；入口在卡头右槽，ref 由宿主拿着用于关闭后回焦。 */
  onOpen?: () => void
  entryRef?: React.RefObject<HTMLButtonElement | null>
}>

export function CockpitCardSlot(props: CockpitCardSlotProps): React.JSX.Element {
  const { text: copy } = useDerivativesText()
  const tone = positioningSeriesCardStatusTone({
    positioning: props.positioning,
    funding: props.funding,
    ...(props.cells === undefined ? {} : { cells: props.cells })
  })
  return (
    <div className="mi-cockpit-card-slot" data-cockpit-window={props.window}>
      <CockpitCard
        info={copy.cockpitDrawer.sectionSeriesHow}
        controls={<WindowTabs window={props.window} onWindowChange={props.onWindowChange} text={copy.positioning} />}
        tone={tone}
        {...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })}
        {...(props.entryRef === undefined ? {} : { entryRef: props.entryRef })}
      >
        <PositioningPanel
          variant="embedded"
          positioning={props.positioning}
          funding={props.funding}
          window={props.window}
          onWindowChange={props.onWindowChange}
          {...(props.cells === undefined ? {} : { cells: props.cells })}
          {...(props.onOpenSources === undefined ? {} : { onOpenSources: props.onOpenSources })}
        />
      </CockpitCard>
    </div>
  )
}
