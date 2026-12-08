import { describe, expect, it } from 'vitest'

import { dialFraction, dialMajorTicks, dialNeedleRotationDeg, dialValueAngleDeg, cockpitDialScales } from './cockpitDialScale'
import { fearGreedSnapshotPolicy } from './intelligenceQueryContracts'

/**
 * 三只表的量程与角度（2026-12-08）。指针角度必须是**读数的函数**：
 * 6.60% 落在 0–10% 的 66%，即 135° + 178.2° = **313.2°**（技术文档 §7 的断言）。
 *
 * 反向验证：把 start 从 135 改掉、或把 sweep 从 270 改掉，这条立刻红。
 */
describe('表盘量程与指针角度', () => {
  it('6.60% → 313.2°（中央表 135° 起、扫 270°）', () => {
    const scale = cockpitDialScales.riskDistance
    expect(dialValueAngleDeg(scale, 6.6)).toBeCloseTo(313.2, 1)
    expect(dialFraction(scale, 6.6)).toBeCloseTo(0.66, 6)
  })

  it('指针旋转角 = 值角 + 90°（位图针朝正上方）', () => {
    const scale = cockpitDialScales.riskDistance
    expect(dialNeedleRotationDeg(scale, 0)).toBeCloseTo(225, 1)
    expect(dialNeedleRotationDeg(scale, 10)).toBeCloseTo(135, 1)
    expect(dialNeedleRotationDeg(scale, 6.6)).toBeCloseTo(43.2, 1)
  })

  it('越界钳在末端：指针不出界，数字另印真值', () => {
    const scale = cockpitDialScales.volatility
    expect(dialValueAngleDeg(scale, 12)).toBeCloseTo(dialValueAngleDeg(scale, 8), 6)
    expect(dialValueAngleDeg(scale, -1)).toBeCloseTo(dialValueAngleDeg(scale, 0), 6)
  })

  it('主刻度：中央 0/2/4/6/8/10，两侧各五个', () => {
    expect(dialMajorTicks(cockpitDialScales.riskDistance)).toEqual([0, 2, 4, 6, 8, 10])
    expect(dialMajorTicks(cockpitDialScales.volatility)).toEqual([0, 2, 4, 6, 8])
    expect(dialMajorTicks(cockpitDialScales.sentiment)).toEqual([0, 25, 50, 75, 100])
  })

  it('情绪五档边界只来自 fearGreedSnapshotPolicy', () => {
    const bands = cockpitDialScales.sentiment.bands
    expect(bands.map((band) => band.to)).toEqual(fearGreedSnapshotPolicy.buckets.map((bucket) => bucket.maximum))
    expect(bands.map((band) => band.from)).toEqual([0, ...fearGreedSnapshotPolicy.buckets.slice(0, -1).map((bucket) => bucket.maximum)])
  })

  it('波动率量程与服务侧口径同源（8% / 2% / 4%）', () => {
    expect(cockpitDialScales.volatilityEdges.maximum).toBe(8)
    expect(cockpitDialScales.volatilityEdges.zoneEdges).toEqual([2, 4])
  })
})
