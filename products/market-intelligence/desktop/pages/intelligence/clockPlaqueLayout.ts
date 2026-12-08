/**
 * 宏观时钟卡的几何：圆心、角度、环上的点。**只有这一处算坐标。**
 *
 * 依据：`FINAL-时钟卡-实现依据.html`，按用户 2026-11 拍板的 A 方案等比缩到 252×248。
 *
 * 两条不能被改掉的口径：
 * 1. **圆心只有一处来源**：卡 252×248、内距 9 → 卡圆心 (126,124)、SVG 圆心 (117,115)；
 *    环、刻度、箭头、名字卡全由这两个常量算，不许各自写死。
 * 2. **角度就是日期**：未来区 8°/天（240° = 30 天），过去区按各指标自己的周期 P
 *    （`360 − 距上次发布天数 ÷ P × 360`）。**箭头不吸附到 30° 的刻度上**——
 *    今天四类落在 8°/80°/120°/128°，本来就在两根刻度线之间，那正是「指针指向真实日期」的样子。
 *
 * 牌子（宽度上限、重叠、错开、叠放层级）在用户 2026-11 换四类箭头时整套删除了，别在这里复活。
 */

export const clockCardGeometry = Object.freeze({
  /** 卡宽高与内距：圆心的唯一来源。 */
  cardWidth: 252,
  cardHeight: 248,
  pad: 9,
  /** SVG 画布：卡扣掉两侧内距（234×230），圆心由它和 pad 一起决定。 */
  svgWidth: 252 - 2 * 9,
  svgHeight: 248 - 2 * 9,
  /**
   * **底图自带的四圈**（用户 2026-12-08；界面设计量）。卡里铺一张用户给的金属表圈切图：
   * 内孔 ≤82.2，内孔外依次是粉蓝渐变弧 84.3–99.8、密集刻度 100–114、金属外圈 114–122.6。
   * 因此自绘的刻度环、色带、区域底色与 r101 发丝线**全部删除**——图上已经有了。
   */
  rim: Object.freeze({
    /** 1x 显示边长（2048 画布 × s=0.1305）。 */
    displaySize: 267,
    innerHoleRadius: 82.2,
    arc: Object.freeze({ inner: 84.3, outer: 99.8 }),
    ticks: Object.freeze({ inner: 100, outer: 114 }),
    metal: Object.freeze({ inner: 114, outer: 122.6 })
  }),
  /** 中心块：名字卡仍在 r92 带里，内孔可用到 r≈72 → 110×84，英雄数字保持 30。 */
  core: Object.freeze({ width: 110, height: 84 }),
  /**
   * **类别色只画一条 2px 细线，压在弧内缘内侧**（用户 2026-12-08：不许动他的图，也不叠加混合）。
   *
   * 段语义由数据决定：从某场发布的角度起、到下一场为止，段间 1.5° 断口，最后一段收到 240°。
   * 线中心 83.3、宽 2 → 覆盖 82.3–84.3，碰不到 84.3 以外的图。
   */
  categoryBands: Object.freeze({
    /** 弧带中心半径 = (84.3 + 99.8) / 2；线宽 = 带厚。 */
    radius: (84.3 + 99.8) / 2,
    width: 99.8 - 84.3,
    gapDegrees: 1.5,
    maxDegrees: 240
  }),
  /** 未来区：240° 对应 30 天。 */
  futureArcDegrees: 240,
  futureHorizonDays: 30,
  /**
   * **四类在过去区的保留期：3 天**（用户 2026-11-26 立、2026-12-05 重申）。
   *
   * 它是四类箭头的口径，与中心那张面**不是一件事**：中心的 ±24 小时窗口只决定「谁占据视觉中心」，
   * 过了 24 小时中心回到利率路径，**箭头照样在过去区**，直到满这 3 天才切到下一期、进未来区。
   *
   * 每类**先看最近一次已发布的那一期**，距今 3 天内箭头就挂在它身上、落在过去区；满 3 天之后才切到
   * 下一期、进未来区。
   *
   * 「发布当天」算第 1 天，所以窗口是发布日 + 2 天共 3 天；`daysSince < pastHoldDays` 就挂过去。
   * 这是定值，不是可调参数——调它等于改「这一期还在不在环上」，用例钉住了边界（3 天整切走）。
   */
  pastHoldDays: 3,
  /**
   * 过去区的保留上限 = P/3（P = 同一指标相邻两次发布间隔，从日程算，不写死天数）。
   * 与 `pastHoldDays` 同时生效、取更紧的那条：月更类（P≈30）先撞 3 天，周更类（P≈7）先撞 P/3。
   * 这条是旧牌时代的规则，换箭头形态时被一起删掉过，2026-11-26 按用户口径补回来。
   */
  pastRetentionRatio: 1 / 3,
  /**
   * 周期的合理区间：小于 1 天或大于一年都算读不出可信周期。这种指标不上过去区——
   * 拿一个坏周期去摊 360° 会把箭头摆到随机的角度上。
   */
  periodDaysRange: Object.freeze({ min: 1, max: 366 })
})

/** 周期够不够信：过去区的角度按它摊开，坏周期不摊（同上 `periodDaysRange`）。 */
export function clockPeriodIsUsable(periodDays: number | undefined): periodDays is number {
  return periodDays !== undefined && Number.isFinite(periodDays) &&
    periodDays >= clockCardGeometry.periodDaysRange.min &&
    periodDays <= clockCardGeometry.periodDaysRange.max
}

/**
 * 原型那张卡的轨道半径（336×330、SVG 圆心 (156,153)、r135）。
 * A 方案等比缩小时**以它为分母**算系数，SVG 里的弧与刻度都照这个系数重算。
 */
export const prototypeOrbitRadius = 135

/** 等比重算系数：这张卡的轨道 ÷ 原型轨道（252 宽时 = 101 / 135 ≈ 0.748）。 */
/** 原型 → 这张卡的等比系数：自绘轨道删掉后改用画布比（原型 312 宽 → 卡 234 宽）。 */
export const clockCardSvgScale = clockCardGeometry.svgWidth / (336 - 2 * 12)

/** 卡圆心：只有这一处算它（原型 (168,165) 与 SVG (156,153) 都由 CARD/PAD 得出）。 */
export const clockCardCenter = Object.freeze({
  cardX: clockCardGeometry.cardWidth / 2,
  cardY: clockCardGeometry.cardHeight / 2,
  svgX: clockCardGeometry.cardWidth / 2 - clockCardGeometry.pad,
  svgY: clockCardGeometry.cardHeight / 2 - clockCardGeometry.pad
})

/**
 * 中央窗口在两条指标都进窗口时按这个优先级挑一条（PCE→CPI→非农）。
 * 环上不再用「同一天代表」那套（四类箭头后作废），只有中央这一处还在用。
 */
export const clockRingRepresentativeConcepts = Object.freeze([
  'US.CORE_PCE.YOY', 'US.CPI.YOY', 'US.NONFARM.CHANGE'
] as const)

/** 政策利率不是一级指标：它归「利率」这一类，也参与四支箭头里的一支。 */
export const POLICY_METRIC_KEY = 'US.TARGET_RATE.DECISION'

export function clockDayGap(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00.000Z`)
  const end = Date.parse(`${to}T00:00:00.000Z`)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return Number.NaN
  return Math.round((end - start) / 86_400_000)
}

/** 未来区角度：天数 ÷ 30 × 240（投影口径，1 天 8°）。 */
export function clockFutureAngle(daysUntil: number): number {
  return clampDays(daysUntil) / clockCardGeometry.futureHorizonDays * clockCardGeometry.futureArcDegrees
}

/** 过去区角度：`360 − 距上次发布天数 ÷ P × 360`（速率 360/P °/天）。 */
export function clockPastAngle(daysSince: number, periodDays: number): number {
  if (!(periodDays > 0)) return Number.NaN
  return normalizeAngle(360 - daysSince / periodDays * 360)
}

/**
 * 过去区的角度：**周期读不出来时**按与未来区同一速率摊（8°/天，`clockFutureAngle(1)`）。
 *
 * 为什么需要这一档：真机 2026-12-05 那次，非农刚发布 19 小时，但读窗口里既没有上期事件、
 * 也没有下一期排期 → `periodDays` 算不出来。旧代码在这里直接返回 `undefined`，整类被丢：
 * 环上既没有箭头也没有名字卡，而中心明明写着「新增就业 19 小时前 · 实际 −6K」。
 *
 * **方向必须有，但周期不能编**：8°/天是未来区已经在用的速率（「角度就是日期」那条口径），
 * 不是给这个指标编一个周期。周期一旦读出来，仍走 `clockPastAngle`（按 P 摊满 360°）。
 */
export function clockPastAngleFor(daysSince: number, periodDays: number | undefined): number {
  if (clockPeriodIsUsable(periodDays)) return clockPastAngle(daysSince, periodDays)
  return normalizeAngle(-daysSince * clockFutureAngle(1))
}

/**
 * 角度 → 卡片坐标（相对 12 点顺时针，半径默认发丝线 101）。
 * 原型那四个点按同一比例缩到这张卡上就是判据（见 `clockCardModel.test.ts`）。
 */
export function clockRingPoint(angle: number, radius: number = clockCardGeometry.rim.innerHoleRadius):
Readonly<{ x: number; y: number }> {
  const radians = angle * Math.PI / 180
  return {
    x: clockCardCenter.svgX + radius * Math.sin(radians) + clockCardGeometry.pad,
    y: clockCardCenter.svgY - radius * Math.cos(radians) + clockCardGeometry.pad
  }
}

/** 角度 → **SVG 用户坐标**（不加卡内距）：SVG 里的箭头按这个画。 */
export function clockRingPointSvg(angle: number, radius: number): Readonly<{ x: number; y: number }> {
  const radians = angle * Math.PI / 180
  return {
    x: clockCardCenter.svgX + radius * Math.sin(radians),
    y: clockCardCenter.svgY - radius * Math.cos(radians)
  }
}

/** 角度归一到 [0, 360)：过去区算出来可能是负数或 ≥360。 */
export function normalizeAngle(angle: number): number {
  const normalized = angle % 360
  return normalized < 0 ? normalized + 360 : normalized
}

function clampDays(days: number): number {
  return Number.isFinite(days) && days > 0 ? days : 0
}
