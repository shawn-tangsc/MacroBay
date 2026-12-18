import {
  dialFraction,
  dialNeedleRotationDeg,
  dialValueAngleDeg,
  type DialBand,
  type DialScale,
  type DialTone
} from '@platform/ui/dial/scale'

import { fearGreedSnapshotPolicy } from './intelligenceQueryContracts'

/**
 * 驾驶舱三只弧表的**量程与刻度**（2026-12-08）。
 *
 * 一份定义、两处读（服务侧的口径检查与渲染侧的画表），原因是这条真出过问题：
 * 一只表两套刻度会让指针与读数不同源——读 6.60% 的针停在 8% 的位置。
 *
 * 角度按 SVG 坐标量：**0° = 三点钟方向，顺时针为正**。中央表 135° 起、扫 270°，缺口朝下；
 * 两侧表 180° 起、扫 180°，只画上半圈。针的旋转角 = 值角 + 90°（位图针朝正上方）。
 *
 * 读数超出量程时**钳在末端**：数字另印真值，指针不越界，量程也不跟着数据伸缩。
 */
/**
 * 量程类型与三只角度函数**由平台提供**（`platform/ui/components/dial/scale.ts`）：
 * 合约三只表、情绪表与别处弧表共用同一份几何，谁也不许再留一份。
 * 这里保留旧名（`Cockpit*`），产品侧调用点一行不改。
 */
export type CockpitDialTone = DialTone

export type CockpitDialBand = DialBand

export type CockpitDialScale = DialScale

export { dialFraction, dialNeedleRotationDeg, dialValueAngleDeg }

/** 中央表：现价到最近清算带的距离（0–10%）。越远越安全，所以 0–2 是危险档。 */
const riskDistance: CockpitDialScale = Object.freeze({
  minimum: 0, maximum: 10, startDeg: 135, sweepDeg: 270, majorStep: 2, minorPerMajor: 4, digits: 0,
  bands: Object.freeze([
    Object.freeze({ from: 0, to: 2, tone: 'negative' as const, opacity: 0.8 }),
    Object.freeze({ from: 2, to: 5, tone: 'neutral' as const, opacity: 0.62 }),
    Object.freeze({ from: 5, to: 10, tone: 'positive' as const, opacity: 0.4 })
  ])
})

/** 左表：24 小时实现波动率（0–8%），分区 2% / 4%——数字只在这里出现一次。 */
const volatility: CockpitDialScale = Object.freeze({
  minimum: 0, maximum: 8, startDeg: 180, sweepDeg: 180, majorStep: 2, minorPerMajor: 4, digits: 0,
  bands: Object.freeze([
    Object.freeze({ from: 0, to: 2, tone: 'positive' as const, opacity: 0.42 }),
    Object.freeze({ from: 2, to: 4, tone: 'neutral' as const, opacity: 0.42 }),
    Object.freeze({ from: 4, to: 8, tone: 'negative' as const, opacity: 0.42 })
  ])
})

/** 右表：情绪 0–100。五档边界**只从 `fearGreedSnapshotPolicy.buckets` 派生**，这里不写 24/49/50/74/100。 */
const sentiment: CockpitDialScale = Object.freeze({
  minimum: 0, maximum: 100, startDeg: 180, sweepDeg: 180, majorStep: 25, minorPerMajor: 5, digits: 0,
  bands: ((): readonly CockpitDialBand[] => {
    const tone: Readonly<Record<'down' | 'flat' | 'up', CockpitDialTone>> = { down: 'negative', flat: 'neutral', up: 'positive' }
    let from = 0
    return Object.freeze(fearGreedSnapshotPolicy.buckets.map((bucket) => {
      const band = Object.freeze({
        from, to: bucket.maximum, tone: tone[bucket.tone],
        // 中性档要看得见，其余压淡：五段同亮度会让表盘变成一条彩带。
        opacity: bucket.key === 'neutral' ? 0.9 : 0.4
      })
      from = bucket.maximum
      return band
    }))
  })()
})

export const cockpitDialScales = Object.freeze({
  riskDistance,
  volatility,
  /** 波动率的量程与分区：服务侧 `volatilityPolicy` 从这里取，不另写一套。 */
  volatilityEdges: Object.freeze({ maximum: volatility.maximum, zoneEdges: Object.freeze([2, 4] as const) }),
  sentiment
})

/** 主刻度值列表（含两端）。 */
export function dialMajorTicks(scale: CockpitDialScale): readonly number[] {
  const ticks: number[] = []
  const step = scale.majorStep
  if (!(step > 0)) return []
  for (let value = scale.minimum; value <= scale.maximum + 1e-9; value += step) {
    ticks.push(Math.round(value * 1e6) / 1e6)
  }
  return ticks
}
