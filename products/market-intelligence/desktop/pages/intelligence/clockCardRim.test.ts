import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  buildClockCardModel, clockArrowGeometry, clockCardCenter, clockCardGeometry, type ClockScheduleMetric
} from './clockCardModel'

/**
 * 「以图为准」的 3D 外圈（用户 2026-12-08 拍板的设计图）。
 *
 * 底图是用户给的切图，**文件一个像素都不改**；类别色是**叠在图上画的**（`mix-blend-mode: color`
 * 只换色相/饱和度，保留原图的浮雕与高光）。下面几条把这几件事钉住。
 */
const ASSET = 'products/market-intelligence/desktop/pages/intelligence/assets/clock-rim.webp'
/** 用户原图（`以图为准@2x`，20668 字节）的 sha256：改一像素这条就红。 */
const ORIGINAL_SHA256 = '2d248c7c7e0a1e17915ebad931c2d6048a4963d7639b2072597271bf81dab71f'
const CSS = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
const CARD = readFileSync('products/market-intelligence/desktop/pages/intelligence/ClockCard.tsx', 'utf8')

describe('the rim is the user’s image, untouched', () => {
  it('keeps the committed asset byte-identical to the original cut', () => {
    const bytes = readFileSync(ASSET)
    expect(createHash('sha256').update(bytes).digest('hex'), '底图被改过（去色/调色/重切都不行）')
      .toBe(ORIGINAL_SHA256)
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP')
  })

  /** 混合模式**只能在弧段那一层**：它只换色相，别处用了就会把图或文字染色。 */
  it('blends a category colour only on the band layer', () => {
    const bandRule = /\.mi-clock__band \{([^}]*)\}/u.exec(CSS)?.[1] ?? ''
    expect(bandRule).toContain('mix-blend-mode: color')
    // 整份样式里只有这一处混合模式。
    expect(CSS.match(/mix-blend-mode/gu) ?? []).toHaveLength(1)
    // 深色主题的基础规则里不许有滤镜；只有浅色主题那条做反相去色。
    const baseRimRule = /^\.mi-clock__rim \{([^}]*)\}/mu.exec(CSS)?.[1] ?? ''
    expect(baseRimRule).not.toBe('')
    expect(baseRimRule).not.toContain('filter')
    expect(CSS).toMatch(/:root\[data-theme='light'\] \.mi-clock__rim \{[^}]*filter: invert\(1\) grayscale\(1\)/u)
  })

  /** 弧段画在图弧带里（84.3–99.8），外缘不许进刻度带（100 起）。 */
  it('draws the four category bands exactly over the image’s arc band', () => {
    expect(clockCardGeometry.categoryBands.radius).toBeCloseTo(92.05, 6)
    expect(clockCardGeometry.categoryBands.width).toBeCloseTo(15.5, 6)
    const inner = clockCardGeometry.categoryBands.radius - clockCardGeometry.categoryBands.width / 2
    const outer = clockCardGeometry.categoryBands.radius + clockCardGeometry.categoryBands.width / 2
    expect(inner).toBeCloseTo(clockCardGeometry.rim.arc.inner, 6)
    expect(outer).toBeCloseTo(clockCardGeometry.rim.arc.outer, 6)
    expect(outer).toBeLessThan(clockCardGeometry.rim.ticks.inner)
    const bandRule = /\.mi-clock__band \{([^}]*)\}/u.exec(CSS)?.[1] ?? ''
    expect(bandRule).toContain('stroke-width: 15.5')
  })

  /** 四类各有自己的 token，结构日取次级色——四段颜色必须互不相同。 */
  it('gives each of the four categories its own colour', () => {
    const strokes = ['rate', 'cpi', 'payrolls', 'pce'].map((category) => {
      const rule = new RegExp(`\\.mi-clock__band\\.is-${category} \\{([^}]*)\\}`, 'u').exec(CSS)?.[1] ?? ''
      return /stroke: (var\(--mi-clock-cat-[a-z]+\))/u.exec(rule)?.[1]
    })
    expect(strokes).toEqual([
      'var(--mi-clock-cat-rate)', 'var(--mi-clock-cat-cpi)',
      'var(--mi-clock-cat-payrolls)', 'var(--mi-clock-cat-pce)'
    ])
    expect(new Set(strokes).size).toBe(4)
  })

  /** 名字卡在**弧外侧的金属圈上**（r ≥ 100），两两不重叠、不压中心块。 */
  it('keeps every name card on the metal ring outside the arc', () => {
    const metrics: readonly ClockScheduleMetric[] = [
      { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy', nextRelease: { date: '2026-11-25', expected: '3.12%' } },
      { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', nextRelease: { date: '2026-12-04', expected: '+88K' } },
      { metricKey: 'US.TARGET_RATE.DECISION', nameKey: 'policyRate', nextRelease: { date: '2026-12-09', expected: '89.3%' } },
      { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', nextRelease: { date: '2026-12-10', expected: '3.7%' } }
    ]
    const model = buildClockCardModel({ today: '2026-11-24', names: {}, categoryNames: {
      rate: '利率', cpi: 'CPI', payrolls: '非农', pce: 'PCE' }, metrics })
    expect(clockArrowGeometry.nameRadius).toBe(110.5)
    const boxes = model.arrows.flatMap((arrow) => arrow.name === undefined ? [] : [arrow.name])
    expect(boxes).toHaveLength(4)
    for (const box of boxes) {
      const radius = Math.hypot(box.x - clockCardCenter.cardX, box.y - clockCardCenter.cardY)
      // 卡中心在金属圈上；内缘不低于刻度带内缘（100）——不再压在图弧上。
      expect(radius - clockArrowGeometry.nameHeight / 2, '卡内缘进了刻度带以内')
        .toBeGreaterThanOrEqual(clockCardGeometry.rim.ticks.inner)
    }
    for (let index = 0; index < boxes.length; index += 1) {
      for (let other = index + 1; other < boxes.length; other += 1) {
        const left = boxes[index]!
        const right = boxes[other]!
        const apartX = Math.abs(left.x - right.x) >= (left.width + right.width) / 2
        const apartY = Math.abs(left.y - right.y) >= clockArrowGeometry.nameHeight
        expect(apartX || apartY, '两张名字卡压在一起').toBe(true)
      }
    }
  })

  /** 我们自己**不画任何圆点**、不画刻度：图里自带光球、旋钮与刻度。 */
  it('draws no dot, no tick and no scale ring of its own', () => {
    expect(CARD).not.toContain('<circle')
    for (const gone of ['.mi-clock__nowmark', '.mi-clock__zoneend', '.mi-clock__zone-future', '.mi-clock__zone-past', '.mi-clock__ring']) {
      expect(CSS, `${gone} 该删了`).not.toContain(gone)
    }
  })
})

/**
 * 弧段语义 = 相邻两场发布之间的区间：从某场发布的角起、到下一场止，颜色取起点那一类。
 * 段长由数据决定，不足两场就一条都不画。
 */
describe('the category bands follow the data', () => {
  const cpi = (date: string): ClockScheduleMetric =>
    ({ metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', nextRelease: { date, expected: '3.7%' }, periodDays: 30 })

  it('spans each release to the next one, with a 1.5° gap and a 240° end', () => {
    const model = buildClockCardModel({ today: '2026-11-24', names: {}, categoryNames: {
      rate: '利率', cpi: 'CPI', payrolls: '非农', pce: 'PCE' },
    metrics: [
      { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', nextRelease: { date: '2026-12-04', expected: '+88K' }, periodDays: 28 },
      cpi('2026-12-10')
    ] })
    // 非农 10 天 = 80°、CPI 16 天 = 128°：第一段 80.75 → 127.25；最后一段收到 240°。
    expect(model.bands[0]).toMatchObject({ from: 80.75, to: 127.25, category: 'payrolls' })
    expect(model.bands.at(-1)).toMatchObject({ from: 128.75, to: 240, category: 'cpi' })
    // 改一个日期 → 段长跟着变（不是画死的等分弧）。
    const later = buildClockCardModel({ today: '2026-11-24', names: {}, categoryNames: {
      rate: '利率', cpi: 'CPI', payrolls: '非农', pce: 'PCE' },
    metrics: [
      { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', nextRelease: { date: '2026-12-14', expected: '+88K' }, periodDays: 28 },
      cpi('2026-12-10')
    ] })
    expect(later.bands[0]!.from).toBeGreaterThan(model.bands[0]!.from)
  })

  it('draws nothing when there is only one release to anchor on', () => {
    const model = buildClockCardModel({ today: '2026-11-24', names: {}, categoryNames: {
      rate: '利率', cpi: 'CPI', payrolls: '非农', pce: 'PCE' }, metrics: [cpi('2026-12-30')] })
    expect(model.bands).toEqual([])
  })
})
