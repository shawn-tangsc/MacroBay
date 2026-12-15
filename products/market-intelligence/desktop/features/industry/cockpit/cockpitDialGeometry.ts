/**
 * 三只表的**形状**（2026-12-09，界面设计拒签第 6 条）。
 *
 * 卡面是冻结的美术层（PNG 针 + SVG 环，用户定了 1:1，一行不动），抽屉是手写 SVG——两套画法
 * 必须同一个形状，否则同一个读数在两处停在不同角度上。所以这三个数**从美术层量出来**，
 * 抽屉读这里，用例回头拿美术层再量一次对账（常量被改就红）。
 *
 * 量法（美术层 `assets/perp-cockpit-v13-artwork.svg`，中表中心 (481,330)）：
 * - **缺口角 90°**：`#c_ticks` 的 76 条刻度按角度排序后最大空隙恰 90°，中心落在 90°（正下方），
 *   即弧从左下 45° 扫到右下 45°、共 270°；
 * - **弧半径 232**：`#c_ticks` 里 76 条径向刻度外端距中心 **232.0–242.6**（中表中心 (481,327)），
 *   内端 206–225；**取内缘 232** 当弧半径——刻度带是往外画的一圈，入环的是内缘；
 * - **针长 233.7**：指针图 `perp-needle-cut.png` 从中表中心往上顶到 y=−233.7；
 * - **轴盖半径 15.6**：`#f_capG` 的 `<circle r="15.6">`。
 *
 * 抽屉的**尺寸**是自己的选择（Ø150），形状由这里给：半径/针长/轴盖都是半径的比例。
 */
export const cockpitDialGeometry = Object.freeze({
  /** 弧覆盖的角度：360 − 缺口。 */
  arcSpanDeg: 270,
  /** 缺口角度（正下方对称）。 */
  notchAngleDeg: 90,
  /** 美术层实测：刻度带外缘半径。 */
  artworkRadius: 232,
  /** 美术层实测：针长（中心到针尖）。 */
  artworkNeedleLength: 233.7,
  /** 美术层实测：轴盖半径。 */
  artworkHubRadius: 15.6,
  /** 抽屉自己的画布与半径（尺寸选择，不是形状）。 */
  boxPx: 180,
  radiusPx: 75
})

/** 针长 / 弧半径：233.7 / 232 ≈ 1.007（针尖刚好出弧一点点，与美术层一致）。 */
export const DIAL_NEEDLE_RATIO = cockpitDialGeometry.artworkNeedleLength / cockpitDialGeometry.artworkRadius

/** 轴盖半径 / 弧半径：15.6 / 232。 */
export const DIAL_HUB_RATIO = cockpitDialGeometry.artworkHubRadius / cockpitDialGeometry.artworkRadius

/** 缺口一半：指针的可用角度是 ±(弧跨度/2)。 */
export const DIAL_HALF_SPAN_DEG = cockpitDialGeometry.arcSpanDeg / 2

/** 抽屉里的针长与轴盖半径（都由半径推出来，不许各写一个数）。 */
export const DIAL_NEEDLE_PX = Math.round(cockpitDialGeometry.radiusPx * DIAL_NEEDLE_RATIO * 10) / 10
export const DIAL_HUB_PX = Math.round(cockpitDialGeometry.radiusPx * DIAL_HUB_RATIO * 10) / 10
