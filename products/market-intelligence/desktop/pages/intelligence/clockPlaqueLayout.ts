/**
 * 宏观时钟卡的几何：**圆心、各环半径、角度换算，全仓库只有这一处。**
 *
 * 依据：用户 2026-12-08 拍板的原型 `时钟卡-3D外圈-原型.html`（A 版：底图原样铺、类别色只走
 * 箭头与光字牌描边、自绘圆点 0 个）。卡 252×248，圆心 (126,124)。
 *
 * 三条不能被改掉的口径：
 * 1. **圆心只有一处**：`center`。自绘层直接用卡片坐标画、覆盖整卡（SVG viewBox 就是整卡），
 *    所以 SVG 坐标 == 卡片坐标；底图绝对定位的 `left/top` 已扣掉卡片 1px 边框（`rim.left/top`），
 *    两套圆心因此都落在 (126,124)。**再写第二个圆心即判红**。
 * 2. **角度就是日期**：未来区 8°/天（240° = 30 天），过去区按各指标自己的周期 P 摊
 *    （`360 − 距上次发布天数 ÷ P × 360`）；周期读不出来时按同一 8°/天 摊。箭头不吸附刻度。
 * 3. **图上的东西不再自绘**：底图自带渐变弧（84.3–99.8）、密集刻度（100–114）、金属外圈；
 *    我们只留「内圈细刻度」与「流光」这两样自绘元素（用户 2026-12：原来那两样必须保留）。
 *    唯一的例外是浅色主题：那里不铺图（反相后的深色照片不是银白表圈），改用 `hairline` 那条 1px 线。
 */

export const clockCardGeometry = Object.freeze({
  /** 卡宽高：与原型 1:1。 */
  cardWidth: 252,
  cardHeight: 248,
  /** 圆心：唯一来源。 */
  center: Object.freeze({ x: 126, y: 124 }),
  /**
   * 底图：用户原图只等比缩放（cwebp `-Z 535` → 535×535，显示 267.4px），**一个像素都没改**。
   * `left/top` 已扣掉卡片 1px 边框——绝对定位从边框内侧起算，不扣会整体偏右下 (1,1)。
   */
  rim: Object.freeze({
    displaySize: 267.4,
    left: -8.7,
    top: -10.7,
    innerHoleRadius: 82.2,
    arc: Object.freeze({ inner: 84.3, outer: 99.8 }),
    ticks: Object.freeze({ inner: 100, outer: 114 }),
    metal: Object.freeze({ inner: 114, outer: 122.6 })
  }),
  /**
   * 浅色主题那条 **1px 发丝线**（用户 2026-12 定：浅色不铺底图，回到原来那条轨道线）。
   * 半径沿用原型的轨道 101；暗色主题**不画**——用户原图在同一位置（100–114）已有密集刻度，
   * 再画就是两层颜色。哪个主题画哪一层只在 `clockCard.css` 写一处。
   */
  hairline: Object.freeze({ radius: 101, strokeWidth: 1, opacity: 0.9 }),
  /** 中心块：106×80，四行 12/11/30/11，大数字仍取 30 那一档。 */
  core: Object.freeze({ width: 106, height: 80 }),
  /** 自绘的**内圈细刻度**：76 → 80.5，每 15° 一根，240°（8 点断口）那根不画。 */
  innerTicks: Object.freeze({
    inner: 76, outer: 80.5, stepDegrees: 15, skipDegrees: 240, strokeWidth: 2, opacity: 0.75
  }),
  /**
   * 流光（用户 2026-12 定的最简做法）：**一整个圆 + conic 渐变**，不再拼扇形。
   *
   * 头在起始角度那一侧、不透明度 1.0，沿 `rampDegrees`（90°）衰减到 0，之后到整圈结束全透明；
   * 整圈 8 秒转一圈。环带（`flowLine`）与 7–8 点断口（`flowBreakDegrees`）都靠遮罩裁，
   * 断口那层**不转**——这是它 2026-12 第一次实现时跟着转、看起来「又断」的那条教训。
   */
  flow: Object.freeze({
    /** 渐变的圆心半径（也是头端亮芯所在的那一圈）。 */
    radius: 82.3,
    /** 渐变的角长：头 0° → 90° 衰减到 0，90° 之后全程透明。 */
    rampDegrees: 90,
    /** 整圈起始朝向：头先落在 −45°（10:30 方向），再整体转。 */
    startDegrees: -45,
    /** 头端亮芯占的头几度：这一段混白，比尾巴更亮。 */
    headCoreDegrees: 10,
    periodSeconds: 8
  }),
  /**
   * 柔光层：**允许外溢**（只此一层）——80.5–85.0，blur 2.5、opacity .35；
   * 硬边（2px 芯线）仍严格限定在 81.3–83.3，压到图上的只有这层柔光。
   */
  flowGlow: Object.freeze({ inner: 80.5, outer: 85, blur: 2.5, opacity: 0.35 }),
  /** 流光占的环带（81.3–83.3）：不许压内圈刻度（80.5 以下）、也不许进弧带（84.3 以上）。 */
  flowLine: Object.freeze({ inner: 81.3, outer: 83.3 }),
  /** 流光**断开**的角度区间（用户 2026-12）：7–8 点，正好对着图上两个旋钮与 8 点断口。 */
  flowBreakDegrees: Object.freeze([210, 240] as const),
  /** 光字牌（名字卡）：中心 r108（100–116），高 16。 */
  name: Object.freeze({ radius: 108, height: 16 }),
  /** 未来区：240° 对应 30 天。 */
  futureArcDegrees: 240,
  futureHorizonDays: 30,
  /**
   * **四类在过去区的保留期：3 天**。与中心那张面不是一件事：中心 ±24 小时只管谁占视觉中心，
   * 过了 24 小时箭头照样在过去区，直到满 3 天才切到下一期。发布当天算第 1 天。
   */
  pastHoldDays: 3,
  /** 过去区保留上限 = P/3，与 3 天同时生效、取更紧的。 */
  pastRetentionRatio: 1 / 3,
  /** 周期的合理区间：小于 1 天或大于一年都算读不出可信周期。 */
  periodDaysRange: Object.freeze({ min: 1, max: 366 })
})

/** 自绘层覆盖整卡：SVG 坐标 == 卡片坐标，圆心就是 `center`。 */
export const clockCardCenter = Object.freeze({
  cardX: clockCardGeometry.center.x,
  cardY: clockCardGeometry.center.y,
  svgX: clockCardGeometry.center.x,
  svgY: clockCardGeometry.center.y
})

/**
 * 底图与原型的等比系数：2048 画布 → 267.4px 显示（`0.1305`）。
 * 只是底图的缩放说明；我们的几何不再由它推导。
 */
export const prototypeOrbitRadius = 135
export const clockCardSvgScale = clockCardGeometry.rim.displaySize / 2048

/** 中央窗口按这个优先级挑一条（PCE→CPI→非农）。 */
export const clockRingRepresentativeConcepts = Object.freeze([
  'US.CORE_PCE.YOY', 'US.CPI.YOY', 'US.NONFARM.CHANGE'
] as const)

/** 政策利率不是一级指标：它归「利率」这一类。 */
export const POLICY_METRIC_KEY = 'US.TARGET_RATE.DECISION'

export function clockDayGap(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00.000Z`)
  const end = Date.parse(`${to}T00:00:00.000Z`)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return Number.NaN
  return Math.round((end - start) / 86_400_000)
}

/** 未来区角度：天数 ÷ 30 × 240（1 天 8°）。 */
export function clockFutureAngle(daysUntil: number): number {
  return clampDays(daysUntil) / clockCardGeometry.futureHorizonDays * clockCardGeometry.futureArcDegrees
}

/** 过去区角度：`360 − 距上次发布天数 ÷ P × 360`（速率 360/P °/天）。 */
export function clockPastAngle(daysSince: number, periodDays: number): number {
  if (!(periodDays > 0)) return Number.NaN
  return normalizeAngle(360 - daysSince / periodDays * 360)
}

/** 周期读不出来时按与未来区同一速率摊（8°/天）：方向必须有，但周期不能编。 */
export function clockPastAngleFor(daysSince: number, periodDays: number | undefined): number {
  if (clockPeriodIsUsable(periodDays)) return clockPastAngle(daysSince, periodDays)
  return normalizeAngle(-daysSince * clockFutureAngle(1))
}

/** 角度 → 卡片坐标（相对 12 点顺时针）。默认半径取图的内孔。 */
export function clockRingPoint(angle: number, radius: number = clockCardGeometry.rim.innerHoleRadius):
Readonly<{ x: number; y: number }> {
  const radians = angle * Math.PI / 180
  return {
    x: clockCardGeometry.center.x + radius * Math.sin(radians),
    y: clockCardGeometry.center.y - radius * Math.cos(radians)
  }
}

/** 同上，但坐标给 SVG 用——自绘层覆盖整卡，两者本来就相同（保留别名让调用点读起来清楚）。 */
export function clockRingPointSvg(angle: number, radius: number = clockCardGeometry.rim.innerHoleRadius):
Readonly<{ x: number; y: number }> {
  return clockRingPoint(angle, radius)
}

/** 角度归一到 [0, 360)：过去区算出来可能是负数或 ≥360。 */
export function normalizeAngle(angle: number): number {
  const normalized = angle % 360
  return normalized < 0 ? normalized + 360 : normalized
}

/** 未来区只画到 30 天：更远的天数按 30 天算（不把箭头甩出 240°）。 */
function clampDays(daysUntil: number): number {
  if (!Number.isFinite(daysUntil)) return 0
  return Math.min(Math.max(daysUntil, 0), clockCardGeometry.futureHorizonDays)
}

/** 周期够不够信：过去区的角度按它摊开，坏周期不摊。 */
export function clockPeriodIsUsable(periodDays: number | undefined): periodDays is number {
  return periodDays !== undefined && Number.isFinite(periodDays) &&
    periodDays >= clockCardGeometry.periodDaysRange.min &&
    periodDays <= clockCardGeometry.periodDaysRange.max
}
