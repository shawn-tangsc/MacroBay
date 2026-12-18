import type { DialScale } from '@platform/ui/dial/scale'

/**
 * 合约驾驶舱三只弧表的量程与刻度（架构师裁定：三只表归 derivatives）。
 *
 * 一份定义、两处读（服务侧口径检查与渲染侧画表）：一只表两套刻度会让指针与读数不同源。
 * 角度按 SVG 坐标量：0° = 三点钟方向，顺时针为正；针的旋转角 = 值角 + 90°。
 * 读数超出量程时钳在末端：数字另印真值，指针不越界。
 */
export const riskDistance: DialScale = Object.freeze({
  minimum: 0, maximum: 10, startDeg: 135, sweepDeg: 270, majorStep: 2, minorPerMajor: 4, digits: 0,
  bands: Object.freeze([
    Object.freeze({ from: 0, to: 2, tone: 'negative' as const, opacity: 0.8 }),
    Object.freeze({ from: 2, to: 5, tone: 'neutral' as const, opacity: 0.62 }),
    Object.freeze({ from: 5, to: 10, tone: 'positive' as const, opacity: 0.4 })
  ])
})

/** 左表：24 小时实现波动率（0–8%），分区 2% / 4%。 */
export const volatility: DialScale = Object.freeze({
  minimum: 0, maximum: 8, startDeg: 180, sweepDeg: 180, majorStep: 2, minorPerMajor: 4, digits: 0,
  bands: Object.freeze([
    Object.freeze({ from: 0, to: 2, tone: 'positive' as const, opacity: 0.42 }),
    Object.freeze({ from: 2, to: 4, tone: 'neutral' as const, opacity: 0.42 }),
    Object.freeze({ from: 4, to: 8, tone: 'negative' as const, opacity: 0.42 })
  ])
})

/** 波动率的量程与分区：服务侧 `volatilityPolicy` 从这里取，不另写一套。 */
export const volatilityEdges = Object.freeze({
  maximum: volatility.maximum,
  zoneEdges: Object.freeze([2, 4] as const)
})

/** 驾驶舱三只表（中央风险距离、左波动率、右情绪由 sentiment 能力提供，不在这里定义）。 */
export const cockpitDialScales = Object.freeze({
  riskDistance,
  volatility,
  volatilityEdges
})
