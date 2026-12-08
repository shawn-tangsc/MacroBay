import {
  clockCardCenter, clockCardGeometry, clockFutureAngle, clockRingPoint, clockRingPointSvg, normalizeAngle
} from './clockPlaqueLayout'
import { clockRingCategories, type ClockRingCategory } from './clockRingCategories'

/**
 * 环上的箭头（用户 2026-11）：**每个大类一支，整支收在表盘内侧、朝外指**。
 *
 * 形状沿用原来 12 点那支「现在」小三角：最外点 r72（离彩色流光带内缘 74.4 留 2.4px）、
 * 最内点 r64、长 8、底宽 9。原来那支「现在」箭头删掉——环上只留四支类别箭头，不与任何东西混。
 *
 * 名字是圆角小卡，**径向对准自己的箭头**，中心 r92（落在彩色流光带外面、r101 那根发丝线里面
 * 这条带上；斜角上四角会各越界几像素，界面设计已同意）。相撞时沿顺时针每步 8px 推开，
 * 最多 6 步；推不动就把该名字降级进卡右下那颗 ⓘ，**不叠字、不出卡**。
 */
export const clockArrowGeometry = Object.freeze({
  /**
   * 箭头**整支收在表盘内侧**（用户 2026-11 第三次修正）：最外点 72、离流光带内缘 74.4 留 2.4px，
   * 最内点 64、离中央椭圆最紧的 80° 那支还有 2.5px；长 8、底宽 9、方向朝外不变。
   * 判据是**箭头上没有任何一点落在 r ≥ 74 的彩色流光带里**——探进环里那次真机一眼就看出来了。
   */
  tipRadius: 83.5,
  /** 箭身内端半径（箭尖 − 8）。 */
  baseRadius: 75.5,
  /**
   * 底边半宽：**4（底宽 8）**。原型那支 9×10 的尖角是 48.5°，9×8 会变成 58.7°（像楔子），
   * 8×8 是 53.4°（面积 32px²），仍在「同一支箭头」的观感里（界面设计 2026-11 实测）。
   */
  halfWidth: 3,
  /** 名字卡高（11px 一行 + 上下内距与描边）。 */
  nameHeight: 15,
  /** 名字卡左右内距合计（两侧 2px 内距）：宽度估算要加进去。 */
  namePaddingX: 4,
  /** 名字卡的径向中心：放在流光外面、发丝线里面那条带上（用户 2026-11 定的 r92）。 */
  nameRadius: 110.5,
  /**
   * 四类名字卡挤在一起时的**第二档半径**（Chief 2026-12-05 定的错开规则：两档交替）。
   * 在 r92 外面 14px，仍在卡内（卡半高 124，r106 + 半个卡高不越界）。
   */
  categoryAltNameRadius: 104,
  /** 两档还撞时再沿角度微调，一次 6°，正负各试一次——方位上仍是那一天。 */
  categoryAngleStepDeg: 6,
  /**
   * 角度最多试几档（±6 × 5 = ±30°）。12° 弧长在 r92 上只有约 19px，四张卡（23–26 宽）
   * 靠两档半径是放不下的，必须把角度让到 ±30° 这一档才够——仍在那一天的方位上。
   */
  categoryAngleSteps: 5,
  /** 名字与轨道之间的间距。 */
  nameGap: 2,
  /** 名字盒离卡缘的最小内距（判据：≥4px）。 */
  nameEdgeMargin: 4,
  /**
   * 相撞时沿环推开的步长与上限：**取最小一步**（用户 2026-11），所以步长取 2px、上限 12 步
   * （共 24px，够今天 120°/128° 那对要的 17.2px）。8px 一步会推出 24px，多推 7px。
   */
  nudgeStep: 2,
  nudgeMaxSteps: 12,
  /** 两个名字盒之间要留的缝（界面设计 2026-11：推开到 ≥4px）。 */
  nameNudgeGapPx: 4,
  /**
   * **结构日上环的窗口**（用户 2026-12-01 改）：日期在**前 30 天到后 3 天**内才挂上去。
   *
   * 未来放宽到 30 天（与月格左缘/名字位的 ±30 天正好一致），过去只留 3 天：环上还要放「刚过去的
   * 仓位变化」，隔得太久的过去日挂上去只会把环挤满。两件事共用天数但**不共用常量**——将来谁要改
   * 其中一边，另一边的口径不该跟着漂。
   */
  structureDaysAhead: 30,
  structureDaysBehind: 3,
  /** 环上一次最多挂几个结构日：再多名字卡必然互撞，剩下的只在 ⓘ 清单里。 */
  structureMaxMarks: 5,
  /**
   * 与四类箭头同角度时让位：箭头占 64–72（半宽 4px），在 r65 上约等于 ±3.5°。
   * 取 4° 是给这条留够余量——点到箭头上会读成第五类，而它不是。
   */
  structureArrowClearanceDeg: 4,
  /**
   * 中心那块**看不见**的椭圆（`border-radius:50%` 的 120 宽块，半轴 60×43.9）。
   * 它的底色与卡同色、也不裁切，所以读者看不见它——但名字卡压进去就等于压住了中心那几行字
   * （2026-12-04 真机：结构日卡「纳指年…」压进中心右侧）。名字卡按这个盒子让位。
   */
  centreEllipseHalfWidth: 55,
  centreEllipseHalfHeight: 42
})

/** 名字卡中心离圆心的半径：模型给的 `nameRadius`（r92），不由箭头半径推——两条带子不是一条。 */
export const clockArrowNameRadius = clockArrowGeometry.nameRadius

export type ClockRingArrowEntry = Readonly<{
  metricKey: string
  nameKey: string
  date: string
  /** 未来区那一行：距今天数。与 `daysAgo` 二选一。 */
  daysUntil?: number
  /** 已发布那一行：距发布天数。与 `daysUntil` 二选一。 */
  daysAgo?: number
  /** 这一行是**已发布**的：`value` 是实际值，不是预期（用户 2026-11-26）。 */
  released?: true
  /** 数值（已格式化，如 `3.7%`）：已发布给实际值，未来给预期；没有就不给。 */
  value?: string
  /** 利率类：主推档概率（已格式化）；没有不给。 */
  probability?: string
}>

export type ClockRingArrow = Readonly<{
  category: ClockRingCategory
  /**
   * 箭头落在哪半圈（用户 2026-11-26）：最近一次发布还在保留窗口里就是 `past`，
   * 满 3 天后切到下一期、变成 `future`。
   */
  zone: 'past' | 'future'
  /** 箭尖所在角度（12 点起顺时针）。 */
  angle: number
  /** 箭头挂的这一期：过去区是**已发布**那一期，未来区是下一期。 */
  date: string
  /** 未来区：距今天数（≥0）。过去区不给。 */
  daysUntil?: number
  /** 过去区：距那次发布的天数（≥0）。未来区不给。 */
  daysAgo?: number
  /** 箭尖坐标（卡坐标）。 */
  tip: Readonly<{ x: number; y: number }>
  /** 朝外三角的 SVG 路径（SVG 用户坐标）。 */
  path: string
  /** 名字盒（卡坐标，已夹进卡内并避开别的名字）；降级时不渲染。 */
  name?: Readonly<{ x: number; y: number; width: number }>
  /** 浮层内容：这一类的全部指标，已发布的在前、按日期由近到远。 */
  entries: readonly ClockRingArrowEntry[]
}>

/** 环上没画出来的原因：进卡右下那颗 ⓘ，不许因为删了溢出行就把信息丢掉。 */
export type ClockRingNote = Readonly<{ category: ClockRingCategory; reason: 'schedule-unreadable' | 'no-release' | 'name-demoted' }>

/**
 * 「近期仓位变化期」（用户 2026-12-01 改）：四巫日、指数季度调整与年度重排、年度重构、中季调整、黑五。
 *
 * 形态改成**和一级指标同款**：一支大类箭头（同一套 64→72 几何）+ 一枚名字卡（同 r92、同圆角与底色），
 * 颜色走 `--text-secondary`（不占四类语义色）。原先那颗 3×3 小方点用户认不出来。
 *
 * 窗口是**前 15 天到后 3 天**：未来的挂未来区，刚过去的挂过去区。
 * 与四类箭头同角度时让位（箭头是数据、更大），但**仍在 ⓘ 清单里**——让位不等于消失。
 */
export type ClockRingStructureMark = Readonly<{
  /** 唯一键：`日期`（同一天的多条规则日程共用一张名字卡）。 */
  key: string
  date: string
  /**
   * **名字卡上写出来的字**：同一天多条时取优先级最高的那条 + 省略号（`四巫日…`）。
   *
   * 用户 2026-12-01：写成「四巫日 · 指数季度调整」会被截成半截，读起来像坏了；省略号是「还有，
   * 移上去看」的约定，完整清单在悬停浮层里（`entries`）。
   */
  name: string
  /** 这一天**全部**结构日，按固定优先级排好（浮层逐条列，不再算一次日期）。 */
  entries: readonly Readonly<{ code: string; name: string }>[]
  zone: 'past' | 'future'
  /** 距今天数：未来 ≥0，过去 <0。 */
  daysUntil: number
  angle: number
  /** 朝外三角的 SVG 路径（与四类箭头同一套几何）。 */
  path: string
  /** 名字卡（卡坐标）；放不下时不渲染名字，但箭头与 ⓘ 清单仍在。 */
  nameBox?: Readonly<{ x: number; y: number; width: number }>
}>

export type ClockRingStructure = Readonly<{
  marks: readonly ClockRingStructureMark[]
  notes: readonly Readonly<{ day: string; name: string; daysUntil: number }>[]
}>

/**
 * 弧内缘那条 2px 类别细线的一段（用户 2026-12-08）：图的弧不动，类别色只走这条线。
 *
 * 语义：相邻两场发布之间的区间——从某场发布的角起、到下一场止，颜色取起点那一类；
 * 段长由数据决定，不等长、也不一定四段。
 */
export type ClockRingBand = Readonly<{
  from: number
  to: number
  category: ClockRingCategory
  path: string
}>

export type ClockRingArrowModel = Readonly<{
  arrows: readonly ClockRingArrow[]
  notes: readonly ClockRingNote[]
}>

/**
 * 名字宽度估算：11px 字号下中日韩字 11px、ASCII 6.2px。
 * 与旧牌宽估算是同一条口径（`--font-meta` 是这张卡唯一可用档），但这里的盒子只包一行名字。
 */
export function clockNameWidth(name: string): number {
  let width = 0
  for (const char of name) width += (char.codePointAt(0) ?? 0) >= 0x2E80 ? 11 : 6.2
  return Math.ceil(width) + clockArrowGeometry.namePaddingX
}

/** 朝外三角：箭尖在轨道上，底边向内 10px、宽 9。角度按 12 点起顺时针。 */
export function clockArrowPath(angle: number): string {
  // SVG 里的路径用**SVG 用户坐标**（不含卡内距）：拿卡坐标画会整体偏 9px。
  const tip = clockRingPointSvg(angle, clockArrowGeometry.tipRadius)
  const base = clockRingPointSvg(angle, clockArrowGeometry.baseRadius)
  const radians = angle * Math.PI / 180
  // 切向单位向量（顺时针方向）：沿 +θ 走。
  const tangentX = Math.cos(radians)
  const tangentY = Math.sin(radians)
  const half = clockArrowGeometry.halfWidth
  const left = { x: base.x - tangentX * half, y: base.y - tangentY * half }
  const right = { x: base.x + tangentX * half, y: base.y + tangentY * half }
  return `M${format(tip.x)} ${format(tip.y)} L${format(left.x)} ${format(left.y)} L${format(right.x)} ${format(right.y)} Z`
}

/**
 * 摆**四类**的名字：**四类永不让位**（用户 2026-12-05：「非农的箭头呢？不管在不在正负 24 小时内，
 * 箭头和面板都要有的呀」）。所以这里不做「降级」，只做错开：
 *
 * 1. 先按 r92；撞了就换第二档 r106（两档交替，径向差 14px）；
 * 2. 两档都撞，再沿角度 ±6°、±12°、±18° 微调（方位上仍是那一天）；
 * 3. 全试完还撞（理论上四张卡不可能），取**重叠最少**的那一档——卡必须存在。
 *
 * 盒子仍夹在卡内（离卡缘 ≥4px）；文字过长由 CSS 省略号 + `title` 处理，不再靠「不画」。
 */
export function placeCategoryNames(
  inputs: readonly Readonly<{ key: string; angle: number; width: number }>[]
): Readonly<Record<string, ClockNameBox>> {
  const placed: ClockNameBox[] = []
  const names: Record<string, ClockNameBox> = {}
  const tiers = [clockArrowGeometry.nameRadius, clockArrowGeometry.categoryAltNameRadius]
  const offsets: number[] = [0]
  for (let step = 1; step <= clockArrowGeometry.categoryAngleSteps; step += 1) {
    const delta = clockArrowGeometry.categoryAngleStepDeg * step
    offsets.push(delta, -delta)
  }
  for (const input of inputs) {
    let best: ClockNameBox | undefined
    let bestOverlap = Number.POSITIVE_INFINITY
    outer: for (const radius of tiers) {
      for (const offset of offsets) {
        const candidate = clockNameBoxAt(normalizeAngle(input.angle + offset), radius, input.width)
        const overlap = placed.reduce((total, other) => total + overlapArea(candidate, other), 0)
        if (overlap === 0) { best = candidate; bestOverlap = 0; break outer }
        if (overlap < bestOverlap) { best = candidate; bestOverlap = overlap }
      }
    }
    // 兜底不可能是 `undefined`（offsets 非空、tiers 非空），保留断言让类型收敛。
    const chosen = best ?? clockNameBoxAt(input.angle, clockArrowGeometry.nameRadius, input.width)
    placed.push(chosen)
    names[input.key] = chosen
  }
  return names
}

/** 两个盒子相交的面积（只用于「取重叠最少」的兜底排序，不做像素级精确）。 */
function overlapArea(left: ClockNameBox, right: ClockNameBox): number {
  const gap = clockArrowGeometry.nameNudgeGapPx
  const width = Math.min(left.x + left.width / 2, right.x + right.width / 2)
    - Math.max(left.x - left.width / 2, right.x - right.width / 2) + gap
  const height = Math.min(left.y + clockArrowGeometry.nameHeight / 2, right.y + clockArrowGeometry.nameHeight / 2)
    - Math.max(left.y - clockArrowGeometry.nameHeight / 2, right.y - clockArrowGeometry.nameHeight / 2) + gap
  return width > 0 && height > 0 ? width * height : 0
}

/**
 * 摆名字：以箭头正外侧为中心，先夹进卡内（离卡缘 ≥4px），再依次与已摆好的名字比；
 * 相交就沿顺时针每步 8px 推开（等价于角度每步 +`8 / 名字半径` 弧度），最多 6 步。
 * 六步之后仍相交就把这一块降级（不渲染名字，记一条 note）。
 */
export function placeClockNames(
  inputs: readonly Readonly<{ key: string; angle: number; width: number }>[],
  /** 已经占住的盒子（先摆的优先）：结构日的名字要绕开四类的名字。 */
  occupied: readonly Readonly<{ x: number; y: number; width: number }>[] = []
): Readonly<{ names: Readonly<Record<string, Readonly<{ x: number; y: number; width: number }>>>; demoted: readonly string[] }> {
  const placed: Array<Readonly<{ x: number; y: number; width: number }>> = [...occupied]
  const names: Record<string, Readonly<{ x: number; y: number; width: number }>> = {}
  const demoted: string[] = []
  const halfHeight = clockArrowGeometry.nameHeight / 2
  /**
   * 名字盒：**直接按 r92 径向摆**，再夹进卡内（离卡缘 ≥2px）。
   *
   * 不再「按四角 ≥104 往外挪」——那是旧版名字挂在发丝线外面时的规则，留着它会把每张卡
   * 顶到 r106 骑在外圈发丝线上（2026-11-24 Chief 核出来的真错）。斜角上四角会各自越界几像素
   * （实测最远 107，越一条 1px 装饰线），界面设计已同意接受：再收窄就丢内距。
   */
  const boxOf = (angle: number, width: number): ClockNameBox => clockNameBoxAt(angle, clockArrowNameRadius, width)
  const step = clockArrowGeometry.nudgeStep / clockArrowNameRadius * 180 / Math.PI
  for (const input of inputs) {
    let accepted: Readonly<{ x: number; y: number; width: number }> | undefined
    for (let index = 0; index <= clockArrowGeometry.nudgeMaxSteps; index += 1) {
      const candidate = boxOf(normalizeAngle(input.angle + step * index), input.width)
      if (placed.every((other) => !boxesIntersect(candidate, other))) { accepted = candidate; break }
    }
    if (accepted === undefined) { demoted.push(input.key); continue }
    placed.push(accepted)
    names[input.key] = accepted
  }
  return { names, demoted }
}

type ClockNameBox = Readonly<{ x: number; y: number; width: number }>

/** 「角度 + 半径 + 宽度」→ 夹进卡内的盒子（四类与结构日共用这一处，别各写一份）。 */
function clockNameBoxAt(angle: number, radius: number, width: number): ClockNameBox {
  const halfWidth = width / 2
  const halfHeight = clockArrowGeometry.nameHeight / 2
  const margin = clockArrowGeometry.nameEdgeMargin
  const point = clockRingPoint(angle, radius)
  const x = Math.min(Math.max(point.x, halfWidth + margin), clockCardGeometry.cardWidth - halfWidth - margin)
  const y = Math.min(Math.max(point.y, halfHeight + margin), clockCardGeometry.cardHeight - halfHeight - margin)
  return { x, y, width }
}

function boxesIntersect(left: ClockNameBox, right: ClockNameBox): boolean {
  // 两盒之间要留 `nameGapPx` 的缝；沿任一轴让开就算不撞。
  const gap = clockArrowGeometry.nameNudgeGapPx
  const apartX = Math.abs(left.x - right.x) >= (left.width + right.width) / 2 + gap
  const apartY = Math.abs(left.y - right.y) >= clockArrowGeometry.nameHeight + gap
  return !apartX && !apartY
}

function format(value: number): string {
  return Number(value.toFixed(2)).toString()
}
