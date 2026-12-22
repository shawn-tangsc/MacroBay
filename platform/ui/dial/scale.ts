/**
 * 弧表（表盘）的通用几何：量程、色带与三只角度函数。
 *
 * 一份定义、多处读（服务侧的口径检查与渲染侧的画表）。这条真出过问题：一只表两套刻度，
 * 会让指针与读数不同源——读 6.60% 的针停在 8% 的位置。
 *
 * 角度按 SVG 坐标量：**0° = 三点钟方向，顺时针为正**。
 * 针的旋转角 = 值角 + 90°（位图针朝正上方）。
 *
 * 读数超出量程时**钳在末端**：数字另印真值，指针不越界，量程也不跟着数据伸缩。
 */
export type DialTone = 'negative' | 'neutral' | 'positive'

export type DialBand = Readonly<{ from: number; to: number; tone: DialTone; opacity: number }>

export type DialScale = Readonly<{
  minimum: number
  maximum: number
  startDeg: number
  sweepDeg: number
  /** 主刻度间隔（数字只打在主刻度上）。 */
  majorStep: number
  /** 两根主刻度之间再画几根短刻。 */
  minorPerMajor: number
  /** 弧上色带：只作显示，不构成任何判定。 */
  bands: readonly DialBand[]
  /** 刻度数字保留几位小数。 */
  digits: number
}>

/** 读数在量程里的位置（0..1），越界钳在两端。 */
export function dialFraction(scale: DialScale, value: number): number {
  if (!Number.isFinite(value)) return 0
  const span = scale.maximum - scale.minimum
  if (!(span > 0)) return 0
  return Math.min(1, Math.max(0, (value - scale.minimum) / span))
}

/** 值角（度，0° = 三点钟、顺时针）：`start + t × sweep`。 */
export function dialValueAngleDeg(scale: DialScale, value: number): number {
  return scale.startDeg + dialFraction(scale, value) * scale.sweepDeg
}

/** 指针旋转角：位图针朝正上方，所以值角再加 90°，并折回 [0,360)。 */
export function dialNeedleRotationDeg(scale: DialScale, value: number): number {
  const rotation = (dialValueAngleDeg(scale, value) + 90) % 360
  return rotation < 0 ? rotation + 360 : rotation
}
