import { describe, expect, it } from 'vitest'

import {
  clockFlowConicGradient, clockFlowGradientStops, clockFlowStyleVars, clockTickLines, isAngleInFlowBreak
} from './clockCardSvg'
import { clockCardCenter, clockCardGeometry } from './clockPlaqueLayout'

/**
 * 自绘层的形状：内圈细刻度、流光的 conic 渐变。数字全来自 `clockCardGeometry`，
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
 * 流光（用户 2026-12 定的最简做法）：**画一整个圆，conic 渐变从 0° 到 90°，90° 之后完全透明，整圈转**。
 * 不再切片、也不沿弧描边——所以边缘不可能有折线。
 */
describe('the flow is one circle filled by a conic gradient', () => {
  /** 把 `conic-gradient(...)` 拆成 `{ 角度, 值 }` 的停靠点，按角度升序。 */
  const stopsOf = (gradient: string): Readonly<{ angle: number; value: string }>[] => {
    const body = gradient.slice(gradient.indexOf('(') + 1, gradient.lastIndexOf(')'))
    return [...body.matchAll(/(?:^|,)\s*(.+?)\s(\d+(?:\.\d+)?)deg(?![\w-])/gu)]
      .map((match) => ({ value: match[1]!.trim(), angle: Number(match[2]) }))
  }

  it('runs 0° → 90° and stays transparent after the ramp', () => {
    const gradient = clockFlowConicGradient()
    expect(gradient.startsWith('conic-gradient(from -45deg,')).toBe(true)
    expect(clockCardGeometry.flow.rampDegrees).toBe(90)
    expect(clockCardGeometry.flow.headCoreDegrees).toBe(10)

    const stops = stopsOf(gradient)
    // 头那一端最亮：0° 是混白的亮芯（不透明），不是透明的起点。
    expect(stops[0]!.angle).toBe(0)
    expect(stops[0]!.value).toContain('78%, white')
    // 衰减段按角度递增、透明度单调下降（改回对称渐变即红）。
    const ramp = stops.filter((stop) => stop.angle > 0 && stop.angle < 90)
    expect(ramp.length).toBeGreaterThanOrEqual(3)
    const opacities = ramp.map((stop) => Number(/ (\d+)%/u.exec(stop.value)?.[1] ?? 'NaN'))
    for (let index = 1; index < opacities.length; index += 1) {
      expect(opacities[index]!, `第 ${index} 个停靠点比前一个亮了`).toBeLessThan(opacities[index - 1]!)
    }
    // 90° 与整圈结束都是透明——「90 度后面完全透明」。
    for (const stop of stops.filter((entry) => entry.angle >= 90)) {
      expect(stop.value, `${stop.angle}° 之后必须完全透明`).toBe('transparent')
    }
    expect(stops.at(-1)!.angle).toBe(360)
  })

  it('takes its decay curve from the one stop table', () => {
    expect(clockFlowGradientStops.map((stop) => stop.opacity)).toEqual([0, 0.06, 0.18, 0.45, 0.8, 1])
    // 表里每个过了亮芯、又还没到尾巴的停靠点都在渐变里出现一次
    // （头的 1.0 换成上面那条混白；尾巴的 0 就是那条 `transparent`）。
    const gradient = clockFlowConicGradient()
    for (const stop of clockFlowGradientStops) {
      if (stop.offset === 0 || stop.offset === 1) continue
      const angle = Number(((1 - stop.offset) * clockCardGeometry.flow.rampDegrees).toFixed(2))
      if (angle <= clockCardGeometry.flow.headCoreDegrees) continue
      expect(gradient, `${angle}° 那档缺了`).toContain(`${Math.round(stop.opacity * 100)}%, transparent) ${angle}deg`)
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
    expect(vars['--mi-clock-flow-gradient']).toBe(clockFlowConicGradient())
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
