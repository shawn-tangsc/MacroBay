import { describe, expect, it } from 'vitest'

import {
  clockFlowGradientStops, clockFlowPath, clockFlowRingMaskPath, clockFlowWedges, clockTickLines,
  isAngleInFlowBreak, clockArcPath
} from './clockCardSvg'
import { clockCardCenter, clockCardGeometry } from './clockPlaqueLayout'

/**
 * 自绘层的形状：内圈细刻度、流光弧。数字全来自 `clockCardGeometry`，
 * 这里断的是「几何常量真的被用上了」——改常量该红，在组件里写死数字也该红。
 */
describe('the shapes we draw', () => {
  it('spreads the inner ticks every 15° and skips the 8 o’clock gap', () => {
    const lines = clockTickLines()
    const step = clockCardGeometry.innerTicks.stepDegrees
    expect(step).toBe(15)
    expect(lines.map((line) => line.angle)).toEqual(
      Array.from({ length: 24 }, (_, index) => index * step).filter((angle) => angle !== 240))
    for (const line of lines) {
      const radians = line.angle * Math.PI / 180
      expect(line.x1).toBeCloseTo(clockCardCenter.svgX + clockCardGeometry.innerTicks.inner * Math.sin(radians), 2)
      expect(line.y1).toBeCloseTo(clockCardCenter.svgY - clockCardGeometry.innerTicks.inner * Math.cos(radians), 2)
    }
  })

  it('draws the flow as one short arc on the ring it declares', () => {
    const path = clockFlowPath()
    const radius = clockCardGeometry.flow.radius
    const half = clockCardGeometry.flow.spanDegrees / 2
    const start = {
      x: clockCardCenter.svgX + radius * Math.sin(-half * Math.PI / 180),
      y: clockCardCenter.svgY - radius * Math.cos(-half * Math.PI / 180)
    }
    expect(path.startsWith(`M ${Number(start.x.toFixed(2))} ${Number(start.y.toFixed(2))}`)).toBe(true)
    expect(path).toContain(`A ${radius} ${radius} 0 0 1`)
    // 用户 2026-12：流光加长（100° → 140°，用户「扇形大一点」），头在前进方向。
    expect(clockCardGeometry.flow.spanDegrees).toBe(140)
  })

  it('flags a large arc only when the sweep passes half a circle', () => {
    expect(clockArcPath(0, 90, 82.3)).toContain('A 82.3 82.3 0 0 1')
    expect(clockArcPath(0, 200, 82.3)).toContain('A 82.3 82.3 0 1 1')
  })
})

/**
 * 流光 = 渐变扇形 + 环带 mask（用户 2026-12 说明的老做法）：头亮尾淡，7–8 点断开。
 */
describe('the flow is a wedge seen through a ring mask', () => {
  it('fades monotonically from tail to head and ends at full opacity', () => {
    const stops = clockFlowGradientStops
    expect(stops[0]!.opacity).toBe(0)
    expect(stops.at(-1)!.opacity).toBe(1)
    for (let index = 1; index < stops.length; index += 1) {
      expect(stops[index]!.opacity, `第 ${index} 个 stop 比前一个暗了`).toBeGreaterThan(stops[index - 1]!.opacity)
    }
    // 楔片按同一张表取透明度：单调不减，最后一片最亮。
    const wedges = clockFlowWedges()
    expect(wedges.length).toBeGreaterThan(8)
    for (let index = 1; index < wedges.length; index += 1) {
      expect(wedges[index]!.opacity).toBeGreaterThanOrEqual(wedges[index - 1]!.opacity)
    }
    expect(wedges.at(-1)!.opacity).toBe(1)
    // 尾片取的是它自己前缘的插值，接近 0（视觉上就是透明）。
    expect(wedges[0]!.opacity).toBeLessThanOrEqual(0.02)
  })

  it('reaches the arc inner edge so the mask does the cropping', () => {
    // 扇形画到 84.3（掩住弧内缘），可见的那一圈靠 mask 裁到 81.3–83.3。
    for (const wedge of clockFlowWedges()) {
      const radii = [...wedge.d.matchAll(/-?[\d.]+ -?[\d.]+/gu)].map(([pair]) => {
        const [x, y] = pair.split(' ').map(Number)
        return Math.hypot((x ?? 0) - 126, (y ?? 0) - 124)
      })
      expect(Math.max(...radii)).toBeGreaterThan(83.3)
    }
    expect(clockFlowRingMaskPath()).toContain('A 83.3 83.3')
    expect(clockFlowRingMaskPath()).toContain('A 81.3 81.3')
  })

  it('is cut open between 7 and 8 o’clock', () => {
    expect(clockCardGeometry.flowBreakDegrees).toEqual([210, 240])
    for (const angle of [210, 225, 240]) expect(isAngleInFlowBreak(angle), `${angle}° 该是断的`).toBe(true)
    for (const angle of [209, 241, 300]) expect(isAngleInFlowBreak(angle), `${angle}° 不该断`).toBe(false)
  })
})

/** 每一根刻度都必须严格径向：两端点相对圆心的方位角差 ≤0.2°。 */
describe('every tick is radial', () => {
  it('keeps both endpoints on the same radius line', () => {
    for (const line of clockTickLines()) {
      const angleOf = (x: number, y: number): number => Math.atan2(x - 126, 124 - y) * 180 / Math.PI
      const delta = Math.abs(angleOf(line.x1, line.y1) - angleOf(line.x2, line.y2))
      expect(delta, `${line.angle}° 那根刻度歪了（差 ${delta.toFixed(2)}°）`).toBeLessThanOrEqual(0.2)
    }
  })
})
