import { describe, expect, it } from 'vitest'

import {
  clockFlowGradientStops, clockFlowRampGradient, clockFlowStyleVars, clockTickLines, isAngleInFlowBreak
} from './clockCardSvg'
import { clockCardCenter, clockCardGeometry } from './clockPlaqueLayout'

/**
 * 自绘层的形状：内圈细刻度、流光的减半渐变。数字全来自 `clockCardGeometry`，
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
})

/**
 * 流光（用户 2026-12）：**整个圆做一次减半渐变**——尾巴全透明、沿直径渐亮、头最亮带白芯；
 * 整圈转，形状由环带遮罩裁成 2px。不再切片、也不用按角度采样，所以放大看也连续。
 */
describe('the flow is one circle filled by a half ramp gradient', () => {
  it('fades from a transparent tail to a bright head across the diameter', () => {
    const gradient = clockFlowRampGradient()
    expect(gradient.startsWith('linear-gradient(180deg, transparent 0%,')).toBe(true)
    // 头那一端最亮，且是混白的亮芯（不是另一种颜色）。
    expect(gradient.endsWith('78%, white) 100%)')).toBe(true)

    // 中间每一档按 stop 表单调变亮（改回两头透明、中间最亮即红）。
    const ramp = clockFlowGradientStops.filter((stop) => stop.offset > 0 && stop.offset < 1)
    expect(ramp.length).toBeGreaterThanOrEqual(3)
    for (let index = 1; index < ramp.length; index += 1) {
      expect(ramp[index]!.opacity, `第 ${index} 档比前一档暗了`).toBeGreaterThan(ramp[index - 1]!.opacity)
    }
    for (const stop of ramp) {
      expect(gradient).toContain(`${Math.round(stop.opacity * 100)}%, transparent) ${Math.round(stop.offset * 100)}%`)
    }
  })

  it('takes its decay curve from the one stop table', () => {
    expect(clockFlowGradientStops.map((stop) => stop.opacity)).toEqual([0, 0.06, 0.18, 0.45, 0.8, 1])
    const gradient = clockFlowRampGradient()
    for (const stop of clockFlowGradientStops) {
      if (stop.offset === 0 || stop.offset === 1) continue
      const percent = Math.round(stop.offset * 100)
      expect(gradient, `${percent}% 那档缺了`).toContain(`${Math.round(stop.opacity * 100)}%, transparent) ${percent}%`)
    }
  })

  it('gives the layers their geometry as variables instead of px in the stylesheet', () => {
    const vars = clockFlowStyleVars()
    expect(vars['--mi-clock-flow-in']).toBe('81.3px')
    expect(vars['--mi-clock-flow-out']).toBe('83.3px')
    expect(vars['--mi-clock-glow-in']).toBe('80.5px')
    expect(vars['--mi-clock-glow-out']).toBe('85px')
    expect(vars['--mi-clock-flow-break-from']).toBe('210deg')
    expect(vars['--mi-clock-flow-break-to']).toBe('240deg')
    expect(vars['--mi-clock-glow-blur']).toBe('2.5px')
    expect(vars['--mi-clock-glow-opacity']).toBe('0.35')
    expect(vars['--mi-clock-flow-gradient']).toBe(clockFlowRampGradient())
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
