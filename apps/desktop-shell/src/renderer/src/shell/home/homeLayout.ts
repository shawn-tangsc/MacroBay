/**
 * 首页 constellation 的布局数学：环绕槽位、放大系数与自旋位置。
 *
 * 全部照设计稿 `app.js` 的 `applyOwnedLayout` / `applySpin` 转写（2026-12-17 版）：
 *  - **槽位表按顺序**给（中枢、对外频道、其后各岗位），壳不认角色键的字面含义；
 *  - 横竖两档用**同一套**环绕槽位（围绕中枢），按舞台宽高整体缩放，整盘 96s 慢转、节点保持直立；
 *  - 测量来自真实 DOM（头像边长、标签宽高），因此尺寸行为与设计稿一致——英文标签更长，`grow` 会随之变小，
 *    所以每次布局/换语言/改窗口都必须重新量，不许写常量；
 *  - 这里只算坐标，不碰 React 状态。
 */

/** 一整圈自旋的秒数（设计稿原值）。 */
export const ROT_PERIOD_SECONDS = 96

export type HomeLayoutMode = 'portrait' | 'landscape'

export type HomeNodeLike = {
  /** 槽位下标（= 快照里的顺序）。 */
  slot: number
  kind: 'lead' | 'external' | 'member'
  x: number
  y: number
  bx?: number
  by?: number
}

export type HomeNodeMetrics = Readonly<{ imgSize: number; labelHeight: number; labelWidth: number }>

/**
 * 环绕槽位（设计稿 `PORTRAIT_POS`，顺序：中枢、对外频道、12 个岗位）。
 * 横屏也用这张表：不再是三排铺开，而是同一圈星座整体缩放。
 */
const RING_POS: readonly (readonly [number, number])[] = Object.freeze([
  [0, 0],
  [142, -2],
  [160, 165],
  [40, 132],
  [-53, 174],
  [-108, 64],
  [-165, 155],
  [-204, 20],
  [-206, -103],
  [-107, -61],
  [-120, -199],
  [55, -200],
  [63, -98],
  [202, -117]
])

export const HOME_SLOT_COUNT = RING_POS.length

/** 视口宽高判定竖屏（设计稿：`innerHeight >= innerWidth * 8 / 7`，与 CSS 媒体查询同一条）。 */
export function homeLayoutModeOf(viewportWidth: number, viewportHeight: number): HomeLayoutMode {
  return viewportHeight >= (viewportWidth * 8) / 7 ? 'portrait' : 'landscape'
}

/** 竖屏放大系数：以 780×579 的舞台为 1，只会放大、不会缩小到 1 以下。 */
export function portraitScaleOf(stageWidth: number, stageHeight: number): number {
  return Math.max(1, Math.min(stageWidth / 780, stageHeight / 579))
}

export type OwnedLayoutResult = Readonly<{
  mode: HomeLayoutMode
  rotCX: number
  rotCY: number
  /** 竖屏放大系数；`> 1` 时调用方要挂上 `is-pscale`（CSS 用 `--ps` 同步缩放字号与间距）。 */
  portraitScale: number
}>

/**
 * 把节点放到环绕槽位并算出旋转中心。
 *
 * `measure` 在调用时读取真实尺寸（调用方负责先应用 `--ps`/`is-pscale`，与设计稿同序）。
 */
export function applyOwnedLayout(input: {
  nodes: readonly HomeNodeLike[]
  width: number
  height: number
  mode: HomeLayoutMode
  measure: (node: HomeNodeLike) => HomeNodeMetrics
}): OwnedLayoutResult {
  const { nodes, width, height, mode, measure } = input
  let top = 0
  let bottom = 0
  let side = 0
  for (const node of nodes) {
    const pos = RING_POS[node.slot]
    if (pos === undefined) continue
    const metrics = measure(node)
    const radius = metrics.imgSize / 2 + 6
    const distance = Math.hypot(pos[0], pos[1])
    top = Math.max(top, distance + radius + 12)
    bottom = Math.max(bottom, distance + radius + 6 + metrics.labelHeight + 8)
    side = Math.max(side, distance + Math.max(radius + 10, metrics.labelWidth / 2 + 16))
  }
  // 放大填充（大窗）或缩小到刚好放下（矮窗）——同一个式子，横竖都适用。
  const grow = Math.min((height - 8) / Math.max(top + bottom, 1), (width - 8) / Math.max(2 * side, 1))
  const rotCX = width / 2
  const rotCY = (height + top * grow - bottom * grow) / 2
  for (const node of nodes) {
    const pos = RING_POS[node.slot]
    if (pos === undefined) continue
    node.bx = rotCX + pos[0] * grow
    node.by = rotCY + pos[1] * grow
    node.x = node.bx
    node.y = node.by
  }
  const portraitScale = mode === 'portrait' ? portraitScaleOf(width, height) : 1
  return Object.freeze({ mode, rotCX, rotCY, portraitScale })
}

/**
 * 引擎实际使用的布局入口：**只**按环绕槽位放置（竖屏的自我缩放由 `applyOwnedLayout` 的 grow 负责）。
 *
 * 2026-12-17 修的那条缺陷：这里曾经在套完槽位之后再调一次 `fitSpinBounds`，它按最紧的上下边距
 * 把整张星座等比缩小（1600×420 下约 0.17），14 个节点缩成中心一团。原型里那次 fit 跑在旧坐标上、
 * 随后被 `applyOwnedLayout` 覆盖，等于从未生效——所以照原型的**生效结果**，这里不再缩。
 */
export function layoutHomeNodes(input: {
  nodes: readonly HomeNodeLike[]
  width: number
  height: number
  mode: HomeLayoutMode
  measure: (node: HomeNodeLike) => HomeNodeMetrics
}): OwnedLayoutResult {
  return applyOwnedLayout(input)
}

/**
 * 按时间算这一帧的节点位置：横竖两档都是整盘慢转、节点保持直立。
 * 返回自旋角（浮层定位要用）。
 */
export function spinPositions(input: {
  nodes: readonly HomeNodeLike[]
  seconds: number
  mode: HomeLayoutMode
  rotCX: number
  rotCY: number
}): number {
  const { nodes, seconds, rotCX, rotCY } = input
  const angle = (seconds / ROT_PERIOD_SECONDS) * Math.PI * 2
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  // 2026-12-17 版把横屏的「小范围漂移」删掉了：两档统一整盘慢转。
  for (const node of nodes) {
    const dx = (node.bx ?? node.x) - rotCX
    const dy = (node.by ?? node.y) - rotCY
    node.x = rotCX + dx * cos - dy * sin
    node.y = rotCY + dx * sin + dy * cos
  }
  return angle
}
