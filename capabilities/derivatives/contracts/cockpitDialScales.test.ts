import { describe, expect, it } from 'vitest'

import { dialFraction, dialNeedleRotationDeg, dialValueAngleDeg } from '@platform/ui/dial/scale'
import { cockpitDialScales, riskDistance, volatility, volatilityEdges } from './cockpitDialScales'

/**
 * 值级基线（架构师裁定判据 3）：三只表搬进 derivatives 后，指针角度、刻度数字、越界钳位
 * 与搬前逐值相等——断言角度等于由 scale 算出的那个度数，不是「落在画布内」。
 */
describe('合约驾驶舱三只表的刻度与角度', () => {
  it('6.60% → 313.2°（中央表 135° 起、扫 270°）', () => {
    expect(dialValueAngleDeg(riskDistance, 6.6)).toBeCloseTo(313.2, 1)
    expect(dialFraction(riskDistance, 6.6)).toBeCloseTo(0.66, 6)
  })

  it('指针旋转角 = 值角 + 90°（位图针朝正上方）', () => {
    expect(dialNeedleRotationDeg(riskDistance, 0)).toBeCloseTo(225, 1)
    expect(dialNeedleRotationDeg(riskDistance, 10)).toBeCloseTo(135, 1)
    expect(dialNeedleRotationDeg(riskDistance, 6.6)).toBeCloseTo(43.2, 1)
  })

  it('越界钳在末端：指针不出界，数字另印真值', () => {
    expect(dialValueAngleDeg(volatility, 12)).toBeCloseTo(dialValueAngleDeg(volatility, 8), 6)
    expect(dialValueAngleDeg(volatility, -1)).toBeCloseTo(dialValueAngleDeg(volatility, 0), 6)
  })

  it('主刻度：中央 0/2/4/6/8/10，波动率 0/2/4/6/8 的角度逐值相等', () => {
    expect([0, 2, 4, 6, 8, 10].map((v) => Number(dialValueAngleDeg(riskDistance, v).toFixed(6))))
      .toEqual([135, 189, 243, 297, 351, 405])
    expect([0, 2, 4, 6, 8].map((v) => Number(dialValueAngleDeg(volatility, v).toFixed(6))))
      .toEqual([180, 225, 270, 315, 360])
  })

  it('波动率量程与服务侧口径同源（8% / 2% / 4%）', () => {
    expect(cockpitDialScales.volatilityEdges).toBe(volatilityEdges)
    expect(volatilityEdges.maximum).toBe(8)
    expect(volatilityEdges.zoneEdges).toEqual([2, 4])
  })
})
