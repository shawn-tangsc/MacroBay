import { clockCardGeometry, clockRingPointSvg } from './clockPlaqueLayout'

/**
 * 时钟卡自绘层的**形状**：内圈细刻度、流光弧。几何数字全部来自 `clockCardGeometry`，
 * 这里只把它们变成 SVG 的坐标/路径——组件里不写任何一个半径。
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

/** 一段圆弧路径（流光用）：半径与起止角由调用方按几何常量给。 */
export function clockArcPath(fromDegrees: number, toDegrees: number, radius: number): string {
  const start = clockRingPointSvg(fromDegrees, radius)
  const end = clockRingPointSvg(toDegrees, radius)
  const largeArc = Math.abs(toDegrees - fromDegrees) > 180 ? 1 : 0
  return `M ${round(start.x)} ${round(start.y)} A ${radius} ${radius} 0 ${largeArc} 1 ${round(end.x)} ${round(end.y)}`
}

/**
 * 流光的渐变 stop（尾 → 头）：**指数衰减的彗星形**（用户 2026-12 否掉对称渐变）。
 *
 * 对称渐变（0/.5/.9/.5/0）看起来是一条均匀光条；彗星是「头最亮、尾巴几乎看不见」：
 * 尾部透明度 0，前段缓慢抬起，最后 12% 冲到 1.0。转动方向是顺时针，头在 **+36° 那一端**。
 */
export const clockFlowGradientStops: readonly Readonly<{ offset: number; opacity: number }>[] = Object.freeze([
  { offset: 0, opacity: 0 },
  { offset: 0.4, opacity: 0.06 },
  { offset: 0.7, opacity: 0.18 },
  { offset: 0.88, opacity: 0.45 },
  { offset: 0.96, opacity: 0.8 },
  { offset: 1, opacity: 1 }
])

/** 流光那一小段（±spanDegrees/2）：它是一段局部高光，不是整圈霓虹。 */
export function clockFlowPath(): string {
  const half = clockCardGeometry.flow.spanDegrees / 2
  return clockArcPath(-half, half, clockCardGeometry.flow.radius)
}

/**
 * 流光的**扇形切片**（用户 2026-12 说明的老做法：mask 下面是一个渐变的扇形）。
 *
 * 头在前进方向（+36°）、尾在后方（−36°）。沿角度按 `clockFlowGradientStops` 衰减：
 * 每片一个扇形、透明度取该片中点的插值——这就是「角向渐变」的近似，避免 SVG 里没有 conic。
 * 扇形半径画到弧内缘 84.3；上层 mask 再把它裁成 81.3–83.3 那一圈。
 */
export function clockFlowWedges(slices = 18): readonly Readonly<{ d: string; opacity: number }>[] {
  // 楔片画到**柔光外缘** 85.0：硬边与柔光各自的 mask 会在自己那一圈裁开。
  const radius = clockCardGeometry.flowGlow.outer
  const half = clockCardGeometry.flow.spanDegrees / 2
  const out: Array<Readonly<{ d: string; opacity: number }>> = []
  for (let index = 0; index < slices; index += 1) {
    const from = -half + (index / slices) * half * 2
    const to = -half + ((index + 1) / slices) * half * 2
    // 用**该片的前缘**取样：最后一片正好落在头上（1.0），尾片几乎为 0。
    const position = (to + half) / (half * 2)
    const start = clockRingPointSvg(from, radius)
    const end = clockRingPointSvg(to, radius)
    out.push(Object.freeze({
      d: `M ${round(clockCardGeometry.center.x)} ${round(clockCardGeometry.center.y)} `
        + `L ${round(start.x)} ${round(start.y)} A ${radius} ${radius} 0 0 1 ${round(end.x)} ${round(end.y)} Z`,
      opacity: flowOpacityAt(position)
    }))
  }
  return Object.freeze(out)
}

/**
 * 环带遮罩：把扇形裁成 81.3–83.3 那一圈，**并在 210°–240° 挖空**（用户 2026-12）。
 *
 * 7–8 点那 30° 要**断**（不是变暗）：正好是图上两个金属旋钮与 8 点断口的位置，
 * 光带在那里完全不透，边缘是硬边。
 */
export function clockFlowRingMaskPath(band: Readonly<{ inner: number; outer: number }> = clockCardGeometry.flowLine): string {
  const { inner, outer } = band
  const { x, y } = clockCardGeometry.center
  const circle = (radius: number): string =>
    `M ${round(x - radius)} ${round(y)} A ${radius} ${radius} 0 1 0 ${round(x + radius)} ${round(y)} `
    + `A ${radius} ${radius} 0 1 0 ${round(x - radius)} ${round(y)} Z`
  const hole = clockFlowBreakSegmentPath(band)
  return `${circle(outer)} ${circle(inner)} ${hole}`
}

/** 遮罩上那段**镂空**：环带内 210°–240° 的一小段（evenodd 下就是挖掉）。 */
export function clockFlowBreakSegmentPath(band: Readonly<{ inner: number; outer: number }> = clockCardGeometry.flowLine): string {
  const { inner, outer } = band
  const [from, to] = clockCardGeometry.flowBreakDegrees
  const outerFrom = clockRingPointSvg(from, outer)
  const outerTo = clockRingPointSvg(to, outer)
  const innerTo = clockRingPointSvg(to, inner)
  const innerFrom = clockRingPointSvg(from, inner)
  return `M ${round(outerFrom.x)} ${round(outerFrom.y)} `
    + `A ${outer} ${outer} 0 0 1 ${round(outerTo.x)} ${round(outerTo.y)} `
    + `L ${round(innerTo.x)} ${round(innerTo.y)} `
    + `A ${inner} ${inner} 0 0 0 ${round(innerFrom.x)} ${round(innerFrom.y)} Z`
}

/** 某个角度是否落在流光断口里（210°–240°）：读侧/用例共用这一条判据。 */
export function isAngleInFlowBreak(angle: number): boolean {
  const [from, to] = clockCardGeometry.flowBreakDegrees
  return angle >= from && angle <= to
}

/** 角度位置（0=尾、1=头）处的透明度：按 stop 表线性插值。 */
function flowOpacityAt(position: number): number {
  const stops = clockFlowGradientStops
  if (position <= stops[0]!.offset) return stops[0]!.opacity
  for (let index = 1; index < stops.length; index += 1) {
    const previous = stops[index - 1]!
    const current = stops[index]!
    if (position <= current.offset) {
      const span = current.offset - previous.offset
      const ratio = span === 0 ? 1 : (position - previous.offset) / span
      return Number((previous.opacity + (current.opacity - previous.opacity) * ratio).toFixed(3))
    }
  }
  return stops[stops.length - 1]!.opacity
}

/**
 * 头部**亮芯**：头端 `headCoreDegrees` 那一小段，填白混色（不改图、只在该段加亮）。
 * 它也在硬边环带内，所以同样被 mask 裁到 81.3–83.3、同样避开 7–8 点的断口。
 */
export function clockFlowHeadCorePath(): string {
  const { spanDegrees, headCoreDegrees } = clockCardGeometry.flow
  const half = spanDegrees / 2
  const { inner, outer } = clockCardGeometry.flowLine
  const from = half - headCoreDegrees
  const start = clockRingPointSvg(from, outer)
  const end = clockRingPointSvg(half, outer)
  const backTo = clockRingPointSvg(half, inner)
  const backFrom = clockRingPointSvg(from, inner)
  return `M ${round(start.x)} ${round(start.y)} A ${outer} ${outer} 0 0 1 ${round(end.x)} ${round(end.y)} `
    + `L ${round(backTo.x)} ${round(backTo.y)} A ${inner} ${inner} 0 0 0 ${round(backFrom.x)} ${round(backFrom.y)} Z`
}

/** 头部光斑的位置（+span/2 那一端，也就是转动方向的前方）。 */
export function clockFlowHeadPoint(): Readonly<{ x: number; y: number }> {
  return clockRingPointSvg(clockCardGeometry.flow.spanDegrees / 2, clockCardGeometry.flow.radius)
}

/** 坐标保留两位：路径字符串不该带一长串浮点尾巴。 */
function round(value: number): number {
  return Number(value.toFixed(2))
}
