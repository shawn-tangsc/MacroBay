import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'

import { cockpitDrawerTones, type CockpitDrawerSectionId, type CockpitDrawerToneInput } from '../cockpitSectionTone'
import type { DogDetailReadings } from './DogDetailContext'

/**
 * 详情页每块面板头的状态灯（用户 2026-12-23）。
 *
 * 判据只有一份：直接复用旧抽屉的 `cockpitDrawerTones`（按数据 state：正常 ok、旧数据/降级 warn、
 * 读失败 bad、空/未启用/加载 muted），详情页不再另造一套，也不写死绿灯。
 * extras 首次/换资产读取中按 `loading` 算 muted，不把还没回来的一帧误报成读失败。
 */
export type DogDetailToneMap = Readonly<Record<CockpitDrawerSectionId, CardStatusLightTone>>

export function dogDetailPanelTones(readings: DogDetailReadings): DogDetailToneMap {
  const loading = readings.extrasLoading
  const heatmap = loading ? { state: 'loading' } : readings.extras.liquidationHeatmap
  const input: CockpitDrawerToneInput = {
    positioning: readings.positioning,
    funding: readings.funding,
    ratio: readings.ratio,
    footprint: readings.footprint,
    liquidation: { state: readings.liquidation.state, enabled: readings.liquidationLayerOn },
    liquidationRead: { state: readings.liquidation.state },
    extras: {
      liquidationBars: loading ? { state: 'loading' } : readings.extras.liquidationBars,
      liquidationOrders: loading ? { state: 'loading' } : readings.extras.liquidationOrders,
      ...(heatmap === undefined ? {} : { liquidationHeatmap: heatmap }),
      whale: {
        bands: loading ? { state: 'loading' } : readings.extras.whale.bands,
        top: loading ? { state: 'loading' } : readings.extras.whale.top
      }
    }
  }
  return cockpitDrawerTones(input)
}
