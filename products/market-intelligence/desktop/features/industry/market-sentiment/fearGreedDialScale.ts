import type { CockpitDialScale } from '../../../../contracts/cockpitDialScale'

/**
 * 恐惧贪婪那只弧表的量程（用户 2026-12-08 换金属拟物仪表）。
 *
 * **角度是从切图量出来的，不是目测的半圆。**
 *
 * 量法：把 `fear-greed-arc.png` 的原始切图（1728×1296）按不透明边界做最小二乘圆拟合，
 * 圆心 (873.8, 831.5)、外半径 800.6；再在色带中环（r 505…640）上按色相分三段，
 * 得到三段的端点（数学角，0° = 三点钟、逆时针为正）：
 *
 * | 段 | 端点 |
 * |---|---|
 * | 青（贪婪侧） | −19.5° … 58.6° |
 * | 灰（中性侧） | 59.0° … 121.1° |
 * | 红（恐惧侧） | 121.6° … 197.5° |
 *
 * 所以整条弧是 **−19.5° … 197.5°，跨度 217°**（不是 180°：切图两端向下垂过了水平线）。
 *
 * 换算到 `CockpitDialScale` 的坐标系（SVG：0° = 三点钟、**顺时针**为正）：
 * 左端（0 分，恐惧）＝ 360 − 197.5 = **162.5°**，右端（100 分，贪婪）＝ **19.5°**；
 * 从 0 分走到 100 分是**顺时针增加**，中途经过弧顶（270° = 正上），所以 `sweepDeg` 是 **+217**。
 *
 * 两条自检（有用例钉着）：
 * - 0 分 → 针转 252.5°（左偏下），6 分 → 265.5°（仍在左侧）；
 * - 50 分 → 针转 1°（几乎正上）——**不许出现「6 分指在中间」**。
 */
export const fearGreedDialScale: CockpitDialScale = Object.freeze({
  minimum: 0,
  maximum: 100,
  startDeg: 162.5,
  sweepDeg: 217,
  /** 装饰刻度：这张表的刻度印在切图上，矢量刻度不画，主刻度只用在读屏名里。 */
  majorStep: 25,
  minorPerMajor: 5,
  digits: 0,
  /** 色带由切图自带（红／灰／青三段），这里不给分档着色。 */
  bands: Object.freeze([])
})

/**
 * 切图与指针的几何（相对 184×168 的图位，CSS px）。
 *
 * 弧：切图裁到内容框后是 4:3（368×247 @2x），显示 184 宽、高 123.5，垂直居中；
 * 圆心落在 (92.2, 114.2)、外半径 92——这些数由上面那次拟合与裁剪缩放进位算出，
 * 换切图必须重新量，不许沿用。
 *
 * 针：**本卡自己的** `assets/fear-greed-needle.png`（用户 2026-12-08 给的素材，1024 画布）。
 * 实测：不透明区 113×800，尖端朝上（y=112）、根部 y=911、轴心 x=510。显示长 68，
 * 略过色带中环（64），针尖压在刻度上。
 * **不许跨 feature 借素材**：驾驶舱那套目录今天被删过一次，借它的文件就等于让这张卡跟着红。
 */
export const fearGreedDialGeometry = Object.freeze({
  arcWidth: 184,
  arcHeight: 123.5,
  /** 弧在图位里的上边距：(168 − 123.5) / 2。 */
  arcTop: 22.25,
  centerX: 92.2,
  centerY: 114.2,
  needleLength: 68,
  needleCanvas: 1024,
  needleOpaqueHeight: 779,
  needleAxisX: 510,
  needleRootY: 911,
  /** 中央旋钮直径（显示 px）。 */
  knobSize: 34,
  /** 分数那一行的上边：旋钮下缘再让 4（用户对照图里数字在盘下方居中，不在盘里）。 */
  scoreTop: 114.2 + 17 + 4,
  /** 图位高度（与 `--mi-defensive-premium-chart-height` 同值；刻度环的 viewBox 用它）。 */
  chartHeight: 168,
  /*
   * 刻度环的四圈半径（图位坐标，圆心在上面的 centerX/centerY）。
   * 实测参考图与切图后定：色带内沿约 58，所以刻度全部落在 58 以内，不压色带；
   * 旋钮半径 17，内圈光环收在 44 以外，别糊在旋钮上。
   */
  minorTickInner: 52,
  minorTickOuter: 57,
  majorTickInner: 50,
  innerTickInner: 44,
  innerTickOuter: 47,
  /** 0 / 50 / 100 三个数字的半径：落在刻度环以里、旋钮以外。 */
  tickLabelRadius: 38
})
