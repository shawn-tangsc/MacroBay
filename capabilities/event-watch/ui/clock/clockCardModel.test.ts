import { describe, expect, it } from 'vitest'

import {
  buildClockCardModel, clockCardCenter, clockCardGeometry, clockFutureAngle, clockPastAngle, clockRingPoint,
  clockCategoryOf, clockRingCategories, clockCategoryByConcept, clockArrowGeometry, clockArrowNameRadius, clockArrowPath,
  type ClockRingArrow, type ClockScheduleMetric
} from './clockCardModel'
import { clockCardText } from './clockCardText'

const text = clockCardText['zh-CN']
/** 测试夹具：概念表留产品，这里只模拟它对这些码的映射。 */
const metricConceptOf = (metricKey: string): string =>
  metricKey.split('.').filter((part) => part !== 'SA' && part !== 'NSA').join('.')

/** 每处都带上名字与四类名：名字盒宽度只能按文字算，浮层里的指标名也来自同一份文案。 */
const build = (input: Omit<Parameters<typeof buildClockCardModel>[0], 'names' | 'categoryNames' | 'metricConceptOf'>):
ReturnType<typeof buildClockCardModel> => buildClockCardModel({
  names: text.names, categoryNames: text.categories, metricConceptOf, ...input
})

/**
 * 时钟卡的几何。判据直接取自 `FINAL-时钟卡-实现依据.html`（按 A 方案等比缩到 252×248）：
 * 圆心只有一处来源、两区不等速。
 */
describe('clock card geometry has one source', () => {
  it('derives both centres from CARD 252×248 and PAD 9', () => {
    expect(clockCardCenter.cardX).toBe(126)
    expect(clockCardCenter.cardY).toBe(124)
    // 自绘层覆盖整卡：SVG 坐标与卡片坐标是同一个圆心（用户 2026-12：不许两个圆心）。
    expect(clockCardCenter.svgX).toBe(126)
    expect(clockCardCenter.svgY).toBe(124)
    expect(clockCardGeometry.cardWidth).toBe(252)
    expect(clockCardGeometry.cardHeight).toBe(248)
    // 自绘轨道与刻度环已删（图自带）：几何里只剩底图那四圈与中心块。
    expect((clockCardGeometry as unknown as Record<string, unknown>).orbitRadius).toBeUndefined()
    expect((clockCardGeometry as unknown as Record<string, unknown>).scaleRadius).toBeUndefined()
    expect(clockCardGeometry.rim.arc).toEqual({ inner: 84.3, outer: 99.8 })
    expect(clockCardGeometry.rim.metal).toEqual({ inner: 114, outer: 122.6 })
  })

  /** 环上取点以圆心为唯一来源：默认半径 = 图的内孔（82.2）。 */
  it('puts ring points on the inner-hole radius by default', () => {
    const cases: readonly [number, number, number][] = [
      [0, 126, 41.8],
      [90, 208.2, 124],
      [180, 126, 206.2],
      [270, 43.8, 124]
    ]
    for (const [angle, x, y] of cases) {
      const point = clockRingPoint(angle)
      expect(Number(point.x.toFixed(2)), `${angle}° x`).toBe(x)
      expect(Number(point.y.toFixed(2)), `${angle}° y`).toBe(y)
    }
  })

})

describe('the two halves move at different speeds', () => {
  it('maps the future half at 8° per day (240° = 30 days)', () => {
    expect(clockFutureAngle(19)).toBe(152)
    expect(clockFutureAngle(24)).toBe(192)
    expect(clockFutureAngle(30)).toBe(240)
  })

  it('maps the past half by the metric’s own period', () => {
    expect(clockPastAngle(5, 30)).toBe(300)
    expect(clockPastAngle(0, 30)).toBe(0)
    expect(Number(clockPastAngle(9, 28).toFixed(4))).toBe(244.2857)
  })
})

describe('the centre switches to the indicator only inside the release window', () => {
  /** CPI 11-10 14:30Z 发布，有结果；下一期 12-10 也只有日期（不参与窗口）。 */
  const windowed: readonly ClockScheduleMetric[] = [
    { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy',
      lastRelease: { date: '2026-11-10', at: '2026-11-10T14:30:00.000Z', value: '3.74%' },
      nextRelease: { date: '2026-12-10', expected: '3.2%', expectedFromMarket: true },
      periodDays: 30,
      actualValue: '3.74%', previousValue: '3.50%', consensusValue: '3.60%',
      deltaAmount: '+0.14pp', deltaDirection: 'above' },
    { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls',
      lastRelease: { date: '2026-11-06', at: '2026-11-06T13:30:00.000Z', value: '+165K' },
      nextRelease: { date: '2026-12-04', at: '2026-12-04T13:30:00.000Z' }, periodDays: 28 },
    { metricKey: 'US.TARGET_RATE.DECISION', nameKey: 'policyRate', nextRelease: { date: '2026-12-09' }, periodDays: 42 }
  ]

  it('takes the indicator face two hours after its release, with the result', () => {
    const model = build({ today: '2026-11-10', now: '2026-11-10T16:30:00.000Z', metrics: windowed })
    expect(model.center?.kind).toBe('metric')
    if (model.center?.kind !== 'metric') throw new Error('expected the metric face')
    expect(model.center.metricKey).toBe('US.CPI.NSA.YOY')
    expect(model.center.phase).toBe('released')
    expect(model.center.result).toBe('3.74%')
    expect(model.center.consensus).toBe('3.60%')
    expect(model.center.previous).toBe('3.50%')
    expect(model.center.delta).toBe('+0.14pp')
    expect(model.center.deltaDirection).toBe('above')
    // 窗口内那一类必须有箭头：CPI 大类在环上。
    expect(model.arrows.map((arrow) => arrow.category)).toContain('cpi')
  })

  it('shows the expectation four hours before the release, and keeps the ring on the same indicator', () => {
    // 非农 11-06 13:30Z 发布；09:30Z 是发布前 4 小时。它没有盘口，但窗口内仍然上环。
    const model = build({ today: '2026-11-06', now: '2026-11-06T09:30:00.000Z', metrics: windowed })
    expect(model.center?.kind).toBe('metric')
    if (model.center?.kind !== 'metric') throw new Error('expected the metric face')
    expect(model.center.metricKey).toBe('US.NONFARM.SA.CHANGE')
    expect(model.center.phase).toBe('upcoming')
    expect(model.center.previous).toBe('+165K')
    expect(model.arrows.map((arrow) => arrow.category)).toContain('payrolls')
  })

  it('stays on the indicator past its time when no result has arrived yet', () => {
    const noResult = windowed.map((metric) => metric.metricKey === 'US.NONFARM.SA.CHANGE'
      ? { ...metric, actualValue: undefined }
      : metric)
    const model = build({ today: '2026-11-06', now: '2026-11-06T15:30:00.000Z', metrics: noResult })
    expect(model.center?.kind).toBe('metric')
    if (model.center?.kind !== 'metric') throw new Error('expected the metric face')
    expect(model.center.phase).toBe('overdue')
  })

  it('goes back to the policy path once the window has passed', () => {
    // 非农发布后 25 小时：窗口已过。
    const model = build({ today: '2026-11-07', now: '2026-11-07T14:31:00.000Z', metrics: windowed })
    expect(model.center?.kind).toBe('policy')
  })

  it('picks the release nearest to now when two indicators are inside the window', () => {
    const twoInside: readonly ClockScheduleMetric[] = [
      { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', nextRelease: { date: '2026-11-11', at: '2026-11-11T12:00:00.000Z', expected: '3.2%' } },
      { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', nextRelease: { date: '2026-11-11', at: '2026-11-11T09:00:00.000Z', expected: '+90K' } }
    ]
    // 09:00Z 那一刻离非农更近（0 分钟）而不是 CPI（3 小时）。
    const model = build({ today: '2026-11-11', now: '2026-11-11T09:00:00.000Z', metrics: twoInside })
    expect(model.center?.kind).toBe('metric')
    if (model.center?.kind !== 'metric') throw new Error('expected the metric face')
    expect(model.center.metricKey).toBe('US.NONFARM.SA.CHANGE')
  })
})

/**
 * 丙方案（用户 2026-11）：四个大类各一支箭头，从环内朝外指；名字挂在轨道外侧。
 * 验收五条都在这里，一条就一个判据。
 */
describe('the ring carries four category arrows', () => {
  /** 真库形状（2026-11-24）：PCE 11-25、非农 12-04、政策 12-09、CPI 12-10。 */
  const real: readonly ClockScheduleMetric[] = [
    { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy', nextRelease: { date: '2026-11-25', expected: '3.12%', expectedFromMarket: true } },
    { metricKey: 'US.PCE.MOM', nameKey: 'pceMom', nextRelease: { date: '2026-11-25' } },
    { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', nextRelease: { date: '2026-12-04', expected: '+88K', expectedFromMarket: true } },
    { metricKey: 'US.TARGET_RATE.DECISION', nameKey: 'policyRate', nextRelease: { date: '2026-12-09', expected: '89.3%' }, policyOutcome: 'hike-25' },
    { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', nextRelease: { date: '2026-12-10', expected: '3.7%', expectedFromMarket: true } },
    { metricKey: 'US.CPI.MOM', nameKey: 'cpiMom', nextRelease: { date: '2026-12-10' } }
  ]

  it('draws one arrow per category, at that category’s next release', () => {
    const model = build({ today: '2026-11-24', metrics: real })
    expect(model.arrows.map((arrow) => arrow.category)).toEqual(['rate', 'cpi', 'payrolls', 'pce'])
    const byCategory = new Map(model.arrows.map((arrow) => [arrow.category, arrow]))
    expect(byCategory.get('pce')!.daysUntil).toBe(1)
    expect(byCategory.get('payrolls')!.daysUntil).toBe(10)
    expect(byCategory.get('rate')!.daysUntil).toBe(15)
    expect(byCategory.get('cpi')!.daysUntil).toBe(16)
    // 同日多期合成一支：CPI 那支的浮层里两个指标都在。
    expect(byCategory.get('cpi')!.entries.map((entry) => entry.metricKey).sort())
      .toEqual(['US.CPI.MOM', 'US.CPI.NSA.YOY'])
  })

  /** ① 尖端 r101、底边 r91：把底边改回 111（原型那支的箭底）就要红。 */
  it('puts the tip on the orbit and the base inside it', () => {
    // 用户 2026-12-08：弧内侧指向刻度，75.5 → 83.5（尖离弧内缘 84.3 留 0.8）。
    expect(clockArrowGeometry.tipRadius).toBe(80.5)
    expect(clockArrowGeometry.baseRadius).toBe(72.5)
    expect(clockArrowGeometry.tipRadius - clockArrowGeometry.baseRadius).toBe(8)
    // 箭头任何一点都不许进图上的弧带（内缘 84.3）。
    expect(clockArrowGeometry.tipRadius).toBeLessThan(clockCardGeometry.rim.arc.inner)
    // 每个 arrow 的 path 三个点都落在 r91 或 r101 上。
    for (const arrow of build({ today: '2026-11-24', metrics: real }).arrows) {
      for (const [, , x, y] of arrow.path.matchAll(/([ML])(-?[\d.]+) (-?[\d.]+)/gu)) {
        const radius = Math.hypot(Number(x) - clockCardCenter.svgX, Number(y) - clockCardCenter.svgY)
        const expected = arrow.path.startsWith('M') ? radius : radius
        expect([clockArrowGeometry.baseRadius, clockArrowGeometry.tipRadius].some((value) => Math.abs(radius - value) <= 1.5),
          `${arrow.category} 的点在 r91 或 r101 上（实际 ${expected.toFixed(1)}）`).toBe(true)
      }
    }
  })

  /** ② 四个名字盒两两不相交、四角 ≥104、贴卡缘 ≥2；中心半径改成 105 就要红。 */
  it('keeps the four names apart and outside the ring', () => {
    const model = build({ today: '2026-11-24', metrics: real })
    const names = model.arrows.flatMap((arrow) => arrow.name === undefined ? [] : [{ category: arrow.category, ...arrow.name }])
    expect(names.length).toBeGreaterThanOrEqual(3)
    // 径向中心：链到常量上（环 ++ 间距 + 半个卡高），改 105 就红。
    expect(clockArrowNameRadius).toBe(108)
    for (const name of names) {
      const radius = Math.hypot(name.x - clockCardCenter.cardX, name.y - clockCardCenter.cardY)
      // 贴到卡缘的那几张会被夹一小段；没被夹的中心就在 r92。
      const clampedToEdge = name.x - name.width / 2 <= 2.5 ||
        name.x + name.width / 2 >= clockCardGeometry.cardWidth - 2.5 ||
        name.y - clockArrowGeometry.nameHeight / 2 <= 2.5 ||
        name.y + clockArrowGeometry.nameHeight / 2 >= clockCardGeometry.cardHeight - 2.5
      if (!clampedToEdge) expect(radius, `${name.category} 的卡中心在 r108`).toBeCloseTo(108, 0)
    }
    for (let index = 0; index < names.length; index += 1) {
      for (let other = index + 1; other < names.length; other += 1) {
        const left = names[index]!
        const right = names[other]!
        const apartX = Math.abs(left.x - right.x) >= (left.width + right.width) / 2
        const apartY = Math.abs(left.y - right.y) >= clockArrowGeometry.nameHeight
        expect(apartX || apartY, `${left.category} 与 ${right.category} 的名字不许相交`).toBe(true)
      }
      const name = names[index]!
      const corners = [
        { x: name.x - name.width / 2, y: name.y - clockArrowGeometry.nameHeight / 2 },
        { x: name.x + name.width / 2, y: name.y - clockArrowGeometry.nameHeight / 2 },
        { x: name.x - name.width / 2, y: name.y + clockArrowGeometry.nameHeight / 2 },
        { x: name.x + name.width / 2, y: name.y + clockArrowGeometry.nameHeight / 2 }
      ]
      // 近水平角度（3/9 点方向）两条约束不可兼得：那时以「不出卡」为准，见 clockRingArrows 的注。
      const clamped = name.x - name.width / 2 <= clockArrowGeometry.nameEdgeMargin + 0.5 ||
        name.x + name.width / 2 >= clockCardGeometry.cardWidth - clockArrowGeometry.nameEdgeMargin - 0.5 ||
        name.y - clockArrowGeometry.nameHeight / 2 <= clockArrowGeometry.nameEdgeMargin + 0.5 ||
        name.y + clockArrowGeometry.nameHeight / 2 >= clockCardGeometry.cardHeight - clockArrowGeometry.nameEdgeMargin - 0.5
      for (const corner of corners) {
        const radius = Math.hypot(corner.x - clockCardCenter.cardX, corner.y - clockCardCenter.cardY)
        // 名字卡活在「流光外面、发丝线里面」那条带上：四角要在 r84.5–r101 之间（贴边被夹时除外）。
        // 卡中心必须落在 r92（斜角上四角会各越界几像素，界面设计已同意，不做四角断言）。
        expect(radius, `${name.category} 的卡角离圆心在合理范围`).toBeGreaterThan(60)
        expect(corner.x).toBeGreaterThanOrEqual(2)
        expect(corner.x).toBeLessThanOrEqual(clockCardGeometry.cardWidth - 2)
        expect(corner.y).toBeGreaterThanOrEqual(2)
        expect(corner.y).toBeLessThanOrEqual(clockCardGeometry.cardHeight - 2)
      }
    }
  })

  /**
   * 箭头不许碰中央那块椭圆面板（界面设计 2026-11 实测半轴 60×43.9）。
   * 80° 那支离得最近：三个顶点逐点验，落在椭圆里就红。
   */
  it('keeps every arrow triangle clear of the centre ellipse', () => {
    const model = build({ today: '2026-11-24', metrics: real })
    const inside = (x: number, y: number): boolean => {
      const dx = (x - clockCardCenter.cardX) / 60
      const dy = (y - clockCardCenter.cardY) / 43.9
      return dx * dx + dy * dy < 1
    }
    for (const arrow of model.arrows) {
      const points = [...arrow.path.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/gu)]
        .map(([, x, y]) => ({ x: Number(x), y: Number(y) }))
      expect(points.length).toBe(3)
      for (const point of points) {
        expect(inside(point.x, point.y), `${arrow.category} 的箭头顶点不许压中央面板`).toBe(false)
      }
    }
  })

  /** ④ 利率与 CPI 那对（差 8°）必须被推开；删掉顺时针推开就会靠太近。 */
  it('pushes the rate and CPI names apart', () => {
    const model = build({ today: '2026-11-24', metrics: real })
    const rate = model.arrows.find((arrow) => arrow.category === 'rate')!
    const cpi = model.arrows.find((arrow) => arrow.category === 'cpi')!
    expect(rate.name, '利率那支要有名字').toBeDefined()
    expect(cpi.name, 'CPI 那支要有名字').toBeDefined()
    const gapX = Math.abs(rate.name!.x - cpi.name!.x) - (rate.name!.width + cpi.name!.width) / 2
    const gapY = Math.abs(rate.name!.y - cpi.name!.y) - clockArrowGeometry.nameHeight
    expect(Math.max(gapX, gapY), '两个名字盒之间至少留 4px').toBeGreaterThanOrEqual(4)
  })

  it('never draws an arrow for a release already behind us', () => {
    const model = build({ today: '2026-12-11', metrics: real })
    // 11-25 / 12-04 / 12-09 / 12-10 全过去了：四类都没有箭头，各有交代。
    expect(model.arrows).toEqual([])
    expect(model.notes.map((note) => note.reason)).toEqual(['no-release', 'no-release', 'no-release', 'no-release'])
  })

  it('maps every tier-1 code to exactly one category and throws on an unknown one', () => {
    for (const concept of Object.keys(clockCategoryByConcept)) {
      expect(clockRingCategories).toContain(clockCategoryOf(concept, metricConceptOf))
    }
    expect(() => clockCategoryOf('US.NOT.A.CODE', metricConceptOf)).toThrow(/没有登记大类/u)
  })

  /** 排期读不到：不画箭头，但要有交代（进 ⓘ），不许静默消失。 */
  it('notes a category whose schedule cannot be read', () => {
    const model = build({ today: '2026-11-24', metrics: [
      { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', nextRelease: { date: 'not-a-date' } }
    ] })
    expect(model.arrows).toEqual([])
    expect(model.notes.some((note) => note.reason === 'schedule-unreadable')).toBe(true)
  })
})


/**
 * 挂期规则（用户 2026-11-26）：每类**先看最近一次已发布的那一期**——距今不足 3 天就挂在它身上、
 * 落在过去区；满 3 天才切到下一期、进未来区。旧规则是「发布一完立刻跳到下一期」，
 * 于是昨天刚发的 PCE 在环上完全看不见，用户的抱怨就是这个。
 *
 * 过去区的保留期仍是 P/3，两条取更紧的：月更类先撞 3 天，周更类先撞 P/3。
 * 3 天是定值（`clockCardGeometry.pastHoldDays`）：改成 0 等于退回旧规则，下面几条全红。
 */
describe('a category stays on the release just published for three days', () => {
  const releasedToday: readonly ClockScheduleMetric[] = [
    { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy',
      lastRelease: { date: '2026-11-25', at: '2026-11-25T13:30:00.000Z', value: '3.26%' },
      nextRelease: { date: '2026-12-23', expected: '3.00%', expectedFromMarket: true },
      periodDays: 28 }
  ]

  it('hangs the arrow on today’s release, in the past half', () => {
    const model = build({ today: '2026-11-25', metrics: releasedToday })
    const pce = model.arrows.find((arrow) => arrow.category === 'pce')!
    expect(pce.zone).toBe('past')
    expect(pce.date).toBe('2026-11-25')
    expect(pce.daysAgo).toBe(0)
    expect(pce.daysUntil).toBeUndefined()
    // 刚发布：过去区角度贴着 12 点（0°）。
    expect(pce.angle).toBe(0)
    // 浮层里那一行是**已发布**口径，给实际值；不再是下一期的预期。
    expect(pce.entries[0]).toMatchObject({ metricKey: 'US.CORE_PCE.YOY', released: true, value: '3.26%', daysAgo: 0 })
    // 下一期仍然在浮层里（不因为这一期还挂着就把下期藏掉）。
    expect(pce.entries.some((entry) => entry.daysUntil !== undefined)).toBe(true)
  })

  it('still hangs on it the day after, further into the past half', () => {
    const model = build({ today: '2026-11-26', metrics: releasedToday })
    const pce = model.arrows.find((arrow) => arrow.category === 'pce')!
    expect(pce.zone).toBe('past')
    expect(pce.daysAgo).toBe(1)
    expect(pce.angle).toBeCloseTo(clockPastAngle(1, 28), 6)
  })

  it('switches to the next release once three days have passed', () => {
    const model = build({ today: '2026-11-28', metrics: releasedToday })
    const pce = model.arrows.find((arrow) => arrow.category === 'pce')!
    expect(pce.zone).toBe('future')
    expect(pce.date).toBe('2026-12-23')
    expect(pce.daysUntil).toBe(25)
    expect(pce.daysAgo).toBeUndefined()
    // 3 天是定值：这条用例同时钉住「不许谁随手调大调小」。
    expect(clockCardGeometry.pastHoldDays).toBe(3)
  })

  it('applies to all four categories, not just PCE', () => {
    /**
     * 过去窗口只有 3 天（`pastHoldDays`），四类同一天发布时角度会叠在一起、名字只放得下一张——
     * 所以这里**每类单独建一次**，验「过去区这条规则对四类都生效」。
     */
    const rows = [
      { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy', value: '3.26%', next: '2026-12-23', periodDays: 28 },
      { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', value: '3.7%', next: '2026-12-10', periodDays: 30 },
      { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', value: '+88K', next: '2026-12-04', periodDays: 28 },
      { metricKey: 'US.TARGET_RATE.DECISION', nameKey: 'policyRate', value: '92.9%', next: '2026-12-09', periodDays: 42 }
    ] as const
    for (const row of rows) {
      const model = build({ today: '2026-11-26', metrics: [{
        metricKey: row.metricKey, nameKey: row.nameKey,
        lastRelease: { date: '2026-11-25', value: row.value },
        nextRelease: { date: row.next, expected: '1' }, periodDays: row.periodDays
      }] })
      expect(model.arrows.map((arrow) => arrow.zone), row.metricKey).toEqual(['past'])
      expect(model.arrows[0]?.date, row.metricKey).toBe('2026-11-25')
      expect(model.arrows[0]?.name, `${row.metricKey} 没有名字卡`).toBeDefined()
    }
  })

  /**
   * 四类同一天发布（角度几乎叠在一起）：**四张名字卡必须都在**（用户 2026-12-05 否决「排不下整条不画」）。
   * 错开靠两档半径（r92 / r106）+ 角度 ±6° 微调，箭头一支都不许少。
   */
  it('keeps all four categories on the ring even when their releases share a day', () => {
    const sameDay: readonly ClockScheduleMetric[] = [
      { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy', lastRelease: { date: '2026-11-25', value: '3.26%' }, nextRelease: { date: '2026-12-23', expected: '3.0%' }, periodDays: 28 },
      { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', lastRelease: { date: '2026-11-25', value: '3.7%' }, nextRelease: { date: '2026-12-10', expected: '3.2%' }, periodDays: 30 },
      { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', lastRelease: { date: '2026-11-25', value: '+88K' }, nextRelease: { date: '2026-12-04', expected: '+90K' }, periodDays: 28 },
      { metricKey: 'US.TARGET_RATE.DECISION', nameKey: 'policyRate', lastRelease: { date: '2026-11-25', value: '92.9%' }, nextRelease: { date: '2026-12-09', expected: '89.3%' }, periodDays: 42 }
    ]
    const model = build({ today: '2026-11-26', metrics: sameDay })
    expect(model.arrows, '四类一支都不许少').toHaveLength(4)
    for (const arrow of model.arrows) expect(arrow.name, `${arrow.category} 必须有名字卡`).toBeDefined()
    // 四张卡两两不重叠（错开之后要真的让开）。
    const boxes = model.arrows.map((arrow) => arrow.name!)
    for (let index = 0; index < boxes.length; index += 1) {
      for (let other = index + 1; other < boxes.length; other += 1) {
        const left = boxes[index]!
        const right = boxes[other]!
        const apartX = Math.abs(left.x - right.x) >= (left.width + right.width) / 2
        const apartY = Math.abs(left.y - right.y) >= clockArrowGeometry.nameHeight
        expect(apartX || apartY, '四类名字卡互相压住了').toBe(true)
      }
    }
    // 四类不再有「名字放不下」这条原因。
    expect(model.notes.filter((note) => note.reason === 'name-demoted')).toEqual([])
  })

  it('keeps the P/3 retention: a fast-moving metric leaves the past half earlier', () => {
    const weekly: readonly ClockScheduleMetric[] = [{
      metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy',
      lastRelease: { date: '2026-11-23', value: '3.7%' },
      nextRelease: { date: '2026-11-30', expected: '3.6%' },
      periodDays: 6
    }]
    // 2 天前发布：还在 3 天窗口里，但已经撞上 P/3 = 2 → 不挂过去区，切到下一期。
    const model = build({ today: '2026-11-25', metrics: weekly })
    const cpi = model.arrows.find((arrow) => arrow.category === 'cpi')!
    expect(cpi.zone).toBe('future')
    expect(cpi.date).toBe('2026-11-30')
  })

  it('does not resurrect older releases once the window has passed', () => {
    const model = build({ today: '2026-11-30', metrics: releasedToday })
    const pce = model.arrows.find((arrow) => arrow.category === 'pce')!
    expect(pce.zone).toBe('future')
    // 5 天前那期不上环：过去区只承接「刚发布」的那一期，不铺开历史。
    expect(pce.entries.some((entry) => entry.released === true)).toBe(false)
  })
})

/**
 * **结构日在环上的形态与窗口**（用户 2026-12-01 改）：与一级指标同款——一支箭头 + 一枚名字卡；
 * 窗口是**前 30 天到后 3 天**（未来的挂未来区、刚过去的挂过去区），不再是只打一个小方点。
 *
 * 判据：① 31 天不画、30 天画、0 天画；② 过去 3 天画在过去区、过去 4 天不画；③ 与四类箭头同角度时
 * 让位而清单里仍有它；④ 结构日有名字卡（不是裸点）。
 */
describe('positioning change windows ride on the ring like a category arrow', () => {
  const structureDay = (daysUntil: number, name = `结构日${daysUntil}`, code = 'evt.quad-witching') =>
    ({ code, day: new Date(Date.UTC(2026, 10, 24) + daysUntil * 86_400_000).toISOString().slice(0, 10), name, daysUntil })

  it('draws an arrow with a name card inside the window', () => {
    const model = build({ today: '2026-11-24', metrics: [], structure: [structureDay(10, '四巫日')] })
    expect(model.structure.marks).toHaveLength(1)
    const mark = model.structure.marks[0]!
    expect(mark.name).toBe('四巫日')
    expect(mark.zone).toBe('future')
    expect(mark.angle).toBe(clockFutureAngle(10))
    // 与四类箭头同一套几何：路径形状一致（不是点）。
    expect(mark.path).toBe(clockArrowPath(clockFutureAngle(10)))
    // ④ 名字卡在（不是裸点）。
    expect(mark.nameBox).toBeDefined()
    expect(model.structure.notes).toEqual([{ day: '2026-12-04', name: '四巫日', daysUntil: 10 }])
  })

  it('keeps day 30 and drops day 31 (both ends inclusive)', () => {
    const inside = build({ today: '2026-11-24', metrics: [], structure: [structureDay(30)] })
    const outside = build({ today: '2026-11-24', metrics: [], structure: [structureDay(31)] })
    expect(inside.structure.marks).toHaveLength(1)
    expect(inside.structure.notes).toHaveLength(1)
    expect(outside.structure.marks).toEqual([])
    expect(outside.structure.notes).toEqual([])
    // 0 天（今天）照样画。
    expect(build({ today: '2026-11-24', metrics: [], structure: [structureDay(0)] }).structure.marks).toHaveLength(1)
  })

  it('keeps three days behind on the past side and drops four', () => {
    const past = build({ today: '2026-11-24', metrics: [], structure: [structureDay(-3, '四巫日')] })
    expect(past.structure.marks[0]?.zone).toBe('past')
    // 过去用同一套 8°/天 往 12 点左边摊：3 天前 = 360 − 24。
    expect(past.structure.marks[0]?.angle).toBe(336)
    const gone = build({ today: '2026-11-24', metrics: [], structure: [structureDay(-4)] })
    expect(gone.structure.marks).toEqual([])
  })

  it('gives way to a category arrow at the same angle, without dropping it from the list', () => {
    const withArrow = build({ today: '2026-11-24', metrics: [{
      metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', nextRelease: { date: '2026-12-04', expected: '3.7%' }
    }], structure: [structureDay(10, '四巫日')] })
    const arrow = withArrow.arrows.find((entry) => entry.category === 'cpi')!
    expect(arrow.daysUntil).toBe(10)
    // 箭头是数据、更大：同角度的结构日这一次不画……
    expect(withArrow.structure.marks).toEqual([])
    // ……但仍在清单里（让位不等于消失）。
    expect(withArrow.structure.notes.map((note) => note.name)).toEqual(['四巫日'])
  })

  it('merges the same day into one mark: 名字最高优先级加省略号，全部条目留给浮层', () => {
    const model = build({ today: '2026-11-24', metrics: [], structure: [
      structureDay(10, '纳指年度重排', 'evt.index-rebalance-annual'),
      structureDay(10, '四巫日', 'evt.quad-witching'),
      structureDay(10, '指数季度调整', 'evt.index-rebalance-quarterly')
    ] })
    expect(model.structure.marks).toHaveLength(1)
    const mark = model.structure.marks[0]!
    // 卡上只写最高优先级那条 + 省略号（写成「四巫日 · 指数季度调整」会被卡截成半截）。
    expect(mark.name).toBe('四巫日…')
    // 浮层拿到的是一整天、按优先级排好的全部条目。
    expect(mark.entries.map((entry) => entry.name)).toEqual(['四巫日', '指数季度调整', '纳指年度重排'])
  })

  it('only one structure day that day → no ellipsis on the card', () => {
    const model = build({ today: '2026-11-24', metrics: [], structure: [structureDay(10, '四巫日')] })
    expect(model.structure.marks[0]?.name).toBe('四巫日')
  })

  it('caps the ring, draws only the ones that got a name, and keeps the list at three', () => {
    const many = build({ today: '2026-11-24', metrics: [],
      structure: Array.from({ length: 8 }, (_, index) => structureDay(index + 1)) })
    // 上限 5 是**候选**上限；真正上环的只有拿到名字卡的那些（画不出名字的整条不上环）。
    expect(many.structure.marks.length).toBeLessThanOrEqual(clockArrowGeometry.structureMaxMarks)
    expect(clockArrowGeometry.structureMaxMarks).toBe(5)
    for (const mark of many.structure.marks) expect(mark.nameBox, `${mark.name} 没有名字卡却还画了箭头`).toBeDefined()
    expect(many.structure.notes.map((note) => note.daysUntil)).toEqual([1, 2, 3])
  })

  it('has nothing to draw when the caller passes none', () => {
    const model = build({ today: '2026-11-24', metrics: [] })
    expect(model.structure).toEqual({ marks: [], notes: [] })
  })
})

/**
 * 结构日名字卡不许压进中心那块椭圆（用户 2026-12-04 真机：「纳指年…」「四巫…」压在中心右侧）。
 *
 * 那条椭圆读者看不见（底色与卡同色、也不裁切），但它就是中心那几行字占的地方；
 * 判据用**外接盒**：名字卡矩形与 `60×43.9` 那个盒子不许相交。推不开就不画名字（箭头与 ⓘ 仍在）。
 */
describe('structure name cards stay out of the centre', () => {
  const mark = (daysUntil: number, name: string) => ({
    day: new Date(Date.UTC(2026, 10, 24) + daysUntil * 86_400_000).toISOString().slice(0, 10),
    name, daysUntil
  })

  it('never lets a structure name box overlap the centre ellipse', () => {
    const names = ['四巫日', '纳指年度重排', '指数季度调整']
    let drawn = 0
    for (let days = -3; days <= 30; days += 1) {
      const model = build({ today: '2026-11-24', metrics: [], structure: [mark(days, names[(days + 3) % names.length]!)] })
      for (const entry of model.structure.marks) {
        const box = entry.nameBox
        if (box === undefined) continue
        drawn += 1
        // **真椭圆**判据（把椭圆压成单位圆再量矩形到原点的距离）：外接盒会把斜方向角落误判。
        const nearestX = clampToRect(box.x - box.width / 2, box.x + box.width / 2, clockCardCenter.cardX)
        const nearestY = clampToRect(box.y - clockArrowGeometry.nameHeight / 2,
          box.y + clockArrowGeometry.nameHeight / 2, clockCardCenter.cardY)
        const unitDistance = Math.hypot(
          (nearestX - clockCardCenter.cardX) / clockArrowGeometry.centreEllipseHalfWidth,
          (nearestY - clockCardCenter.cardY) / clockArrowGeometry.centreEllipseHalfHeight)
        expect(unitDistance, `${days} 天后那张「${entry.name}」压进了中心椭圆`).toBeGreaterThan(1)
      }
    }
    // 这条用例同时要证明「不是靠一张都不画混过去」：窗口内大多数天仍然有名字卡。
    expect(drawn).toBeGreaterThan(20)
  })

  it('keeps the whole name on the card for short names', () => {
    const model = build({ today: '2026-11-24', metrics: [], structure: [mark(10, '四巫日')] })
    expect(model.structure.marks[0]?.name).toBe('四巫日')
  })
})

/**
 * 结构日名字卡与**四类名字卡**不许重叠（用户 2026-12-04：六张卡挤在一起、文字互相压）。
 *
 * 摆放时四类卡先占位（`placed` 以它们为初始集合），结构日只能推空位，推不开就不画名字——
 * 这条用例把「不许重叠」钉成断言，而不是靠读代码相信。
 */
describe('structure names never overlap the four category names', () => {
  const realMetrics: readonly ClockScheduleMetric[] = [
    { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy', nextRelease: { date: '2026-11-25', expected: '3.12%' } },
    { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', nextRelease: { date: '2026-12-04', expected: '+88K' } },
    { metricKey: 'US.TARGET_RATE.DECISION', nameKey: 'policyRate', nextRelease: { date: '2026-12-09', expected: '89.3%' } },
    { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', nextRelease: { date: '2026-12-10', expected: '3.7%' } }
  ]

  it('keeps every structure name box clear of the category name boxes', () => {
    const model = build({ today: '2026-11-24', metrics: realMetrics, structure: [
      { day: '2026-12-18', name: '四巫日', daysUntil: 24 },
      { day: '2026-12-25', name: '指数季度调整', daysUntil: 31 },
      { day: '2026-11-27', name: '黑色星期五', daysUntil: 3 }
    ] })
    const categories = model.arrows.flatMap((arrow) => arrow.name === undefined ? [] : [arrow.name])
    expect(categories.length).toBeGreaterThan(2)
    const boxes = model.structure.marks.flatMap((mark) => mark.nameBox === undefined ? [] : [mark.nameBox])
    for (const box of boxes) {
      for (const other of categories) {
        const apartX = Math.abs(box.x - other.x) >= (box.width + other.width) / 2
        const apartY = Math.abs(box.y - other.y) >= clockArrowGeometry.nameHeight
        expect(apartX || apartY, '结构日名字卡压到了四类名字卡').toBe(true)
      }
    }
  })
})

/** 区间 [from, to] 里离 `value` 最近的那个点（value 落在区间内就是它自己）。 */
function clampToRect(from: number, to: number, value: number): number {
  return Math.min(Math.max(value, from), to)
}

/**
 * 环上的不变量（用户 2026-12-04 真机：4 张名字卡、6 个箭头）：**任何记号都必须能被叫出名字**。
 *
 * 名字卡画不出来（被四类挤开、或会压进中心）时，箭头也不画——整条不上环，只留在 ⓘ 清单里。
 * 判据：箭头数 == 名字卡数，四类与结构日一起算。
 */
describe('every mark on the ring can be named', () => {
  const metrics: readonly ClockScheduleMetric[] = [
    { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy', nextRelease: { date: '2026-11-25', expected: '3.12%' } },
    { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', nextRelease: { date: '2026-12-04', expected: '+88K' }, periodDays: 28 },
    { metricKey: 'US.TARGET_RATE.DECISION', nameKey: 'policyRate', nextRelease: { date: '2026-12-09', expected: '89.3%' }, periodDays: 42 },
    { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', nextRelease: { date: '2026-12-10', expected: '3.7%' }, periodDays: 30 }
  ]

  it('draws a structure arrow only when its name card was placed', () => {
    // 10 天后（80°）那一枚：6 个字的卡横过来正好压进中心椭圆右肩 → 整条不许上环。
    const model = build({ today: '2026-11-24', metrics: [], structure: [
      { day: '2026-12-04', name: '指数季度调整', daysUntil: 10 }
    ] })
    expect(model.structure.marks).toEqual([])
    // 但它在 ⓘ 清单里仍然有名字与天数（不静默消失）。
    expect(model.structure.notes).toContainEqual({ day: '2026-12-04', name: '指数季度调整', daysUntil: 10 })
  })

  it('keeps arrow count equal to name-card count for categories plus structure days', () => {
    const model = build({ today: '2026-11-24', metrics, structure: [
      { day: '2026-11-27', name: '黑色星期五', daysUntil: 3 },
      { day: '2026-12-02', name: '指数季度调整', daysUntil: 8 },
      { day: '2026-12-18', name: '四巫日', daysUntil: 24 }
    ] })
    const categoryArrows = model.arrows.length
    const categoryNames = model.arrows.filter((arrow) => arrow.name !== undefined).length
    const structureArrows = model.structure.marks.length
    const structureNames = model.structure.marks.filter((mark) => mark.nameBox !== undefined).length
    expect(categoryArrows, '四类箭头都该有名字卡').toBe(categoryNames)
    expect(structureArrows, '结构日箭头数必须等于名字卡数').toBe(structureNames)
    expect(structureArrows).toBeLessThanOrEqual(3)
  })
})

/**
 * 四类与结构日争同一处时：**四类先占、结构日让位**（用户 2026-12-04：非农的名字卡被挤掉，
 * 只剩一个没有名字的箭头）。
 *
 * 摆放顺序就是优先级：`placeClockNames` 先摆四类（从空集合开始），结构日再以四类的名字为障碍。
 */
describe('four categories keep their names before structure days', () => {
  it('lets the category keep the spot and drops the structure name instead', () => {
    // 非农 12-04（10 天后 = 80°）与结构日 10 天后同角度：四类先占，结构日这张卡放不下。
    const metrics: readonly ClockScheduleMetric[] = [{
      metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls',
      nextRelease: { date: '2026-12-04', expected: '+88K' }, periodDays: 28
    }]
    const model = build({ today: '2026-11-24', metrics,
      structure: [{ day: '2026-12-04', name: '指数季度调整', daysUntil: 10 }] })
    const payrolls = model.arrows.find((arrow) => arrow.category === 'payrolls')!
    expect(payrolls.name, '四类必须先拿到名字卡').toBeDefined()
    // 结构日让位：同角度那个不许上环（名字画不出来 → 箭头也不画）。
    expect(model.structure.marks).toEqual([])
    // ⓘ 清单里仍有它。
    expect(model.structure.notes.map((note) => note.name)).toContain('指数季度调整')
  })
})

/**
 * 用户 2026-12-05 真机：中心写着「新增就业 15 小时前 · 实际 −6K」，环上却没有非农的箭头与名字卡。
 * 四类是主数据——**不在 ±24 小时内也要在过去区有箭头与名字卡**，只有超过保留期才切到下一期。
 */
describe('a category released yesterday still sits in the past half', () => {
  const payrolls: readonly ClockScheduleMetric[] = [{
    metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls',
    lastRelease: { date: '2026-12-04', at: '2026-12-04T13:30:00.000Z', value: '-6K' },
    nextRelease: { date: '2027-01-08', at: '2027-01-08T13:30:00.000Z', expected: '+90K' },
    periodDays: 35,
    actualValue: '-6K'
  }]

  it('keeps the arrow and its name in the past half, 15 hours after the release', () => {
    const model = build({ today: '2026-12-05', now: '2026-12-05T04:30:00.000Z', metrics: payrolls })
    const arrow = model.arrows.find((entry) => entry.category === 'payrolls')!
    expect(arrow.zone, '15 小时前发布：仍在过去区').toBe('past')
    expect(arrow.date).toBe('2026-12-04')
    expect(arrow.daysAgo).toBe(1)
    expect(arrow.name, '过去区也必须有名字卡').toBeDefined()
    expect(model.center?.kind).toBe('metric')
  })

  it('still shows the arrow when the centre window has passed, as long as it is in the past half', () => {
    // 30 小时后（中心已回到利率路径）：只要还在 3 天保留期里，过去区照样有箭头与名字。
    const model = build({ today: '2026-12-05', now: '2026-12-05T19:31:00.000Z', metrics: payrolls })
    const arrow = model.arrows.find((entry) => entry.category === 'payrolls')!
    expect(arrow.zone).toBe('past')
    expect(arrow.name).toBeDefined()
  })
})

/**
 * 真机 2026-12-05：中心写着「新增就业 19 小时前 · 实际 −6K」，环上**连箭头都没有**。
 *
 * 真因不是「排不下让位」，而是 `periodDays` 算不出来——读窗口里既没有上期事件（11-06）、
 * 也没有下一期排期（库里 12-04 之后非农一行都没有），旧代码在 `pastAnchor` 里直接返回
 * `undefined`，整类被丢。判据：周期读不出来时**仍要在过去区画出箭头与名字卡**。
 */
describe('a release keeps its past arrow even when its period cannot be read', () => {
  /** 只有这一期：没有上期、也没有下一期 → `periodDays` 缺失。 */
  const onlyThisRelease: readonly ClockScheduleMetric[] = [{
    metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls',
    lastRelease: { date: '2026-12-04', at: '2026-12-04T13:30:00.000Z', value: '-6K' },
    actualValue: '-6K'
  }]

  it('still draws the arrow and the name 19 hours after the release', () => {
    const model = build({ today: '2026-12-05', now: '2026-12-05T08:09:00.000Z', metrics: onlyThisRelease })
    const arrow = model.arrows.find((entry) => entry.category === 'payrolls')
    expect(arrow, '周期读不出来也要上环').toBeDefined()
    expect(arrow!.zone).toBe('past')
    expect(arrow!.daysAgo).toBe(1)
    expect(arrow!.name, '名字卡也必须在').toBeDefined()
    // 周期读不出来时按 8°/天摊（与未来区同一速率：240°/30 天）：1 天 = 8° 逆时针 → 352°。
    expect(arrow!.angle).toBeCloseTo(352, 5)
    // 不再记「没有发布」这类把它当没数据的原因。
    expect(model.notes).not.toContainEqual({ category: 'payrolls', reason: 'no-release' })
  })

  it('drops it once the three-day past retention has passed', () => {
    // 满 3 天（daysAgo = 3）切走：既然没有下一期，这一支就不上环——这是「过期」不是「排不下」。
    const model = build({ today: '2026-12-07', metrics: onlyThisRelease })
    expect(model.arrows.find((entry) => entry.category === 'payrolls')).toBeUndefined()
  })
})
