import { clockCardGeometry, clockRingPointSvg } from './clockPlaqueLayout'

/**
 * 时钟卡自绘层的**形状**：内圈细刻度、流光的 conic 渐变。几何数字全部来自 `clockCardGeometry`，
 * 这里只把它们变成 SVG 坐标或 CSS 角度——组件里不写任何一个半径。
 *
 * 自绘层覆盖整卡：SVG 的 viewBox 就是 `0 0 252 248`，圆心 (126,124)，与卡片坐标同一套。
 */

/** 一根内圈细刻度：`clockCardGeometry.innerTicks` 给内外半径，角度给方位。 */
export type ClockTickLine = Readonly<{ angle: number; x1: number; y1: number; x2: number; y2: number }>

/**
 * 内圈细刻度（用户 2026-12：原来那几样自绘元素要保留）。
 *
 * 每 15° 一根、从 0° 起；**240° 那根不画**（8 点断口，那里是过去与未来的分界）。
 */
export function clockTickLines(): readonly ClockTickLine[] {
  const { inner, outer, stepDegrees, skipDegrees } = clockCardGeometry.innerTicks
  const lines: ClockTickLine[] = []
  for (let angle = 0; angle < 360; angle += stepDegrees) {
    if (angle === skipDegrees) continue
    const from = clockRingPointSvg(angle, inner)
    const to = clockRingPointSvg(angle, outer)
    lines.push(Object.freeze({ angle, x1: from.x, y1: from.y, x2: to.x, y2: to.y }))
  }
  return Object.freeze(lines)
}

/**
 * 流光的渐变 stop（尾 → 头）：**指数衰减的彗星形**（用户 2026-12 否掉对称渐变）。
 *
 * 对称渐变（0/.5/.9/.5/0）看起来是一条均匀光条；彗星是「头最亮、尾巴几乎看不见」：
 * 尾部透明度 0，前段缓慢抬起，最后 12% 冲到 1.0。圆整圈顺时针转，头在前进方向那一端。
 */
export const clockFlowGradientStops: readonly Readonly<{ offset: number; opacity: number }>[] = Object.freeze([
  { offset: 0, opacity: 0 },
  { offset: 0.4, opacity: 0.06 },
  { offset: 0.7, opacity: 0.18 },
  { offset: 0.88, opacity: 0.45 },
  { offset: 0.96, opacity: 0.8 },
  { offset: 1, opacity: 1 }
])

/**
 * 流光的**减半渐变**（用户 2026-12：整个圆做一次渐变就行——一半亮、一半透明，整圈转）。
 *
 * 全圆只铺一条线性渐变：尾巴一端全透明，沿直径渐亮，头那一端最亮并混一点白。
 * 它是连续的，不按角度采样，所以放到 3 倍看也不会出现「一段一段」的边。
 * 形状由外层环带遮罩裁成那一圈 2px；7–8 点那刀挂在**不转**的层上，位置钉死。
 */
export function clockFlowRampGradient(): string {
  const color = (opacity: number): string =>
    `color-mix(in srgb, var(--mi-clock-flow) ${Math.round(opacity * 100)}%, transparent)`
  const stops: string[] = []
  for (const stop of clockFlowGradientStops) {
    if (stop.offset === 0) {
      stops.push('transparent 0%')
      continue
    }
    if (stop.offset === 1) {
      stops.push('color-mix(in srgb, var(--mi-clock-flow) 78%, white) 100%')
      continue
    }
    stops.push(`${color(stop.opacity)} ${Math.round(stop.offset * 100)}%`)
  }
  return `linear-gradient(180deg, ${stops.join(', ')})`
}

/** 某个角度是否落在流光断口里（210°–240°）：读侧/用例共用这一条判据。 */
export function isAngleInFlowBreak(angle: number): boolean {
  const [from, to] = clockCardGeometry.flowBreakDegrees
  return angle >= from && angle <= to
}

/**
 * 流光那两层要用的 CSS 变量（渐变、两条环带、断口角、柔光参数）。
 *
 * **几何只从这里出去**：样式表里全是 `var(--mi-clock-flow-…)`，不写第二个 px。
 * 组件把它们挂到卡根上，两个 `.mi-clock__orbit` 各自取自己那一套。
 */
export function clockFlowStyleVars(): Readonly<Record<string, string>> {
  const { flowLine, flowGlow, flowBreakDegrees } = clockCardGeometry
  return Object.freeze({
    '--mi-clock-flow-gradient': clockFlowRampGradient(),
    '--mi-clock-flow-in': `${flowLine.inner}px`,
    '--mi-clock-flow-out': `${flowLine.outer}px`,
    '--mi-clock-flow-break-from': `${flowBreakDegrees[0]}deg`,
    '--mi-clock-flow-break-to': `${flowBreakDegrees[1]}deg`,
    '--mi-clock-glow-in': `${flowGlow.inner}px`,
    '--mi-clock-glow-out': `${flowGlow.outer}px`,
    '--mi-clock-glow-blur': `${flowGlow.blur}px`,
    '--mi-clock-glow-opacity': `${flowGlow.opacity}`
  })
}

/** 坐标保留两位：路径字符串不该带一长串浮点尾巴。 */
function round(value: number): number {
  return Number(value.toFixed(2))
}
