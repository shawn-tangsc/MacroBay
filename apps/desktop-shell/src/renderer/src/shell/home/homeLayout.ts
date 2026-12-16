/**
 * 首页 constellation 的布局数学：槽位表、竖屏放大系数、旋转边界与自旋位置。
 *
 * 全部照设计稿 `app.js` 的 `applyOwnedLayout` / `fitSpinBounds` / `applySpin` 转写：
 *  - **槽位表按顺序**给（中枢、对外频道、其后各岗位），壳不认角色键的字面含义；
 *  - 测量来自真实 DOM（头像边长、标签宽高），因此尺寸行为与设计稿一致；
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

/** 竖屏槽位（设计稿 PORTRAIT_POS，顺序：中枢、对外频道、12 个岗位）。 */
const PORTRAIT_POS: readonly (readonly [number, number])[] = Object.freeze([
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

/** 横屏槽位（设计稿 LAND_POS，按同一槽位顺序换算成比例）。 */
const LANDSCAPE_POS: readonly (readonly [number, number])[] = Object.freeze([
  [0.573, 0.467],
  [0.861, 0.178],
  [0.292, 0.178],
  [0.479, 0.178],
  [0.104, 0.178],
  [0.385, 0.467],
  [0.667, 0.178],
  [0.76, 0.467],
  [0.292, 0.752],
  [0.104, 0.752],
  [0.479, 0.752],
  [0.938, 0.467],
  [0.198, 0.467],
  [0.667, 0.752]
])

export const HOME_SLOT_COUNT = PORTRAIT_POS.length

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
 * 把节点放到槽位并算出旋转中心。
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
  let rotCX = width / 2
  let rotCY = height / 2
  let portraitScale = 1

  if (mode === 'portrait') {
    portraitScale = portraitScaleOf(width, height)
    let top = 0
    let bottom = 0
    let side = 0
    for (const node of nodes) {
      const pos = PORTRAIT_POS[node.slot]
      if (pos === undefined) continue
      const metrics = measure(node)
      const radius = metrics.imgSize / 2 + 6
      const distance = Math.hypot(pos[0], pos[1])
      top = Math.max(top, distance + radius + 12)
      bottom = Math.max(bottom, distance + radius + 6 + metrics.labelHeight + 8)
      side = Math.max(side, distance + Math.max(radius + 10, metrics.labelWidth / 2 + 16))
    }
    // 放大填充（高窗）或缩小到刚好放下（矮窗）——设计稿同一个式子。
    const grow = Math.min((height - 8) / Math.max(top + bottom, 1), (width - 8) / Math.max(2 * side, 1))
    rotCX = width / 2
    rotCY = (height + top * grow - bottom * grow) / 2
    for (const node of nodes) {
      const pos = PORTRAIT_POS[node.slot]
      if (pos === undefined) continue
      node.bx = rotCX + pos[0] * grow
      node.by = rotCY + pos[1] * grow
      node.x = node.bx
      node.y = node.by
    }
  } else {
    rotCX = width / 2
    rotCY = height / 2
    for (const node of nodes) {
      const pos = LANDSCAPE_POS[node.slot]
      if (pos === undefined) continue
      node.bx = pos[0] * width
      node.by = pos[1] * height
      node.x = node.bx
      node.y = node.by
    }
  }

  return Object.freeze({ mode, rotCX, rotCY, portraitScale })
}

/**
 * 把整圈再缩一次，保证转到任何角度、节点带着标签都在舞台内（设计稿 `fitSpinBounds`）。
 */
export function fitSpinBounds(input: {
  nodes: readonly HomeNodeLike[]
  width: number
  height: number
  rotCX: number
  rotCY: number
  measure: (node: HomeNodeLike) => HomeNodeMetrics
}): void {
  const { nodes, width, height, rotCX, rotCY, measure } = input
  const mSide = 8
  const mTop = 6
  const mBot = 8
  let worst = 0
  for (const node of nodes) {
    const metrics = measure(node)
    const radius = metrics.imgSize / 2 + 6
    const halfX = Math.max(radius + 6, metrics.labelWidth / 2 + 2)
    const down = radius + 6 + metrics.labelHeight + 4
    const up = radius + 10
    const centerX = node.bx ?? node.x
    const centerY = node.by ?? node.y
    const distance = Math.hypot(centerX - rotCX, centerY - rotCY)
    const availTop = rotCY - mTop - up
    const availBottom = height - rotCY - mBot - down
    const availSide = Math.min(rotCX, width - rotCX) - mSide - halfX
    const avail = Math.min(availTop, availBottom, availSide)
    if (avail > 0) worst = Math.max(worst, distance / avail)
  }
  if (worst > 0 && Math.abs(worst - 1) > 0.005) {
    const shrink = 1 / worst
    for (const node of nodes) {
      node.bx = rotCX + ((node.bx ?? node.x) - rotCX) * shrink
      node.by = rotCY + ((node.by ?? node.y) - rotCY) * shrink
    }
  }
}

/**
 * 按时间算这一帧的节点位置（横屏是小范围漂移，竖屏是整圈慢转）。
 * 返回自旋角（浮层定位要用）。
 */
export function spinPositions(input: {
  nodes: readonly HomeNodeLike[]
  seconds: number
  mode: HomeLayoutMode
  rotCX: number
  rotCY: number
}): number {
  const { nodes, seconds, mode, rotCX, rotCY } = input
  const angle = (seconds / ROT_PERIOD_SECONDS) * Math.PI * 2
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  for (const node of nodes) {
    if (mode === 'landscape') {
      const phase = node.slot * 2.399
      node.x = (node.bx ?? node.x) + 10 * Math.cos(angle + phase)
      node.y = (node.by ?? node.y) + 6 * Math.sin(angle + phase)
    } else {
      const dx = (node.bx ?? node.x) - rotCX
      const dy = (node.by ?? node.y) - rotCY
      node.x = rotCX + dx * cos - dy * sin
      node.y = rotCY + dx * sin + dy * cos
    }
  }
  return angle
}
