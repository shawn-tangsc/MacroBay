/**
 * 宏观时钟卡的编排：一天里画成什么样——四支大类箭头挂在哪、中央是哪张面、哪一类没画出来。
 *
 * 用户 2026-11 改了形态：环上不再挂指标牌，改成**四个大类各一支箭头**（利率 / CPI / 非农 / PCE），
 * 名字挂在轨道外侧，鼠标移到名字上才显示该类当期看板的具体值。牌那一套（宽度上限、重叠、
 * 径向错开、叠放层级）连同它的常量与用例一起删掉了——新形态没有宽度问题。
 *
 * 模块分工：
 * - 几何、角度、圆心 → `clockPlaqueLayout`
 * - 箭头形状、名字摆放与避让 → `clockRingArrows`
 * - 大类归属 → `clockRingCategories`
 * - 中央两张面与 ±24 小时窗口 → `clockCenterFace`
 */
import {
  POLICY_METRIC_KEY, clockCardCenter, clockCardGeometry, clockDayGap, clockFutureAngle, clockPastAngleFor,
  clockPeriodIsUsable, clockRingPoint, normalizeAngle
} from './clockPlaqueLayout'
import { marketStructurePriorityOf } from '../../../service/intelligence/macro-calendar/marketStructureWrite'
import { clockCenterFace, selectCenterWindow, type ClockCenterFace } from './clockCenterFace'
import { clockCategoryArcPath } from './clockCardSvg'
import {
  clockArrowGeometry, clockArrowPath, clockNameWidth,
  placeCategoryNames, placeClockNames, type ClockRingArrow, type ClockRingArrowEntry, type ClockRingBand,
  type ClockRingNote, type ClockRingStructure
} from './clockRingArrows'
import { clockCategoryOf, clockRingCategories, type ClockRingCategory } from './clockRingCategories'

export * from './clockPlaqueLayout'
export * from './clockCenterFace'
export * from './clockRingCategories'
export * from './clockRingArrows'

export type ClockScheduleMetric = Readonly<{
  /** 指标码（`US.CPI.NSA.YOY` 这类）；同一指标可以同时挂过去与未来两块。 */
  metricKey: string
  /** 牌上第一行用的文案键（指标缩写）；文案内容由文案表给，判据不在这里。 */
  nameKey: string
  /** 上一次发布：日期取日程，值取这一期已公布的结果；这一期没有值就不给 `value`。 */
  lastRelease?: Readonly<{ date: string; value?: string
    /** 发布时刻（ISO）。中央的 ±24 小时窗口**按时刻算，不按日期算**（42 号文件 §二）。 */
    at?: string }>
  /** 下一期发布：只给出日期与预期值；没有预期值（比如盘未开）就不给 `expected`。 */
  nextRelease?: Readonly<{ date: string; at?: string; expected?: string
    /** 日历源（数据商/官方行）给的市场预期，已格式化；与 `expected` 并列，不互相顶。 */
    surveyExpected?: string
    /** 预期来自盘口（`market-implied`）：环上只从这类候选里挑一个。 */
    expectedFromMarket?: true }>
  /** 同一指标相邻两次发布的间隔（天）；从日程算，不许写死。 */
  periodDays?: number
  /** 政策利率那一格：主推档（`hike-25` 等），牌名按它生成——档位会变，名字不能写死。 */
  policyOutcome?: string
  /** 读数里这一期的实际值（发布后才有）。窗口内「有结果」那一态的大字就是它。 */
  actualValue?: string
  /** 上一期公布值（`previousAsPublished`）：窗口内「前值」那一行。 */
  previousValue?: string
  /** 本期共识（数据商问卷）：窗口内「预期」那一行。**不是盘口**，盘口在 `nextRelease.expected`。 */
  consensusValue?: string
  /** 本期实际减本期共识（带符号的数值差，如 `+0.10pp`）；方向由文案表说。 */
  deltaAmount?: string
  deltaDirection?: 'above' | 'below'
}>

export type ClockCardModel = Readonly<{
  arrows: readonly ClockRingArrow[]
  /** 弧内缘那条 2px 类别细线：相邻两场发布之间一段（不足两场就不画）。 */
  bands: readonly ClockRingBand[]
  center?: ClockCenterFace
  notes: readonly ClockRingNote[]
  /** 近 30 天的仓位变化期：环上小方点 + ⓘ 清单（永远存在，空数组表示这 30 天没有）。 */
  structure: ClockRingStructure
}>

/**
 * 一天里这张卡画成什么样：四支大类箭头、中央那张面、哪一类没画出来。
 *
 * `today` 是**显示时区的日期**（`YYYY-MM-DD`）：卡上的天数跟读者看到的那一天走。
 * `now` 是**此刻的 ISO 时刻**（可选）：中央的 ±24 小时窗口按它算；不给就只有利率路径面。
 * `names` 是名字文字（名字键 → 文字）：名字盒宽度只能按文字算，拿键顶会算错。
 */
export function buildClockCardModel(input: Readonly<{
  today: string
  now?: string
  metrics: readonly ClockScheduleMetric[]
  /** 指标名（`nameKey` → 文字）：浮层里逐条写名字用。 */
  names: Readonly<Record<string, string>>
  /** 四个大类名（利率 / CPI / 非农 / PCE）：只有这四个词上环。 */
  categoryNames: Readonly<Record<ClockRingCategory, string>>
  /**
   * 近期仓位变化期（结构日）：日期与名字由调用方解析好，这里只算角度、合并与让位。
   * `code` 用来排优先级（同一天几条时名字卡只写最高的那条）——缺了不影响画，只是排序按输入顺序。
   */
  structure?: readonly Readonly<{ day: string; name: string; daysUntil: number; code?: string }>[]
}>): ClockCardModel {
  const window = input.now === undefined ? undefined : selectCenterWindow({ now: input.now, metrics: input.metrics })
  const center = clockCenterFace({ today: input.today, metrics: input.metrics,
    ...(window === undefined ? {} : { window }) })
  const { arrows, notes } = buildRingArrows(input)
  const structure = structureMarks(input.structure ?? [], arrows)
  return {
    arrows,
    bands: clockRingBands(arrows, structure),
    notes,
    ...(center === undefined ? {} : { center }),
    structure
  }
}

/**
 * 环上的**仓位变化期**（用户 2026-12-01 改形态与窗口）：一支箭头 + 一枚名字卡，与一级指标同款。
 *
 * 窗口**前 15 天到后 3 天**（`structureDaysAhead` / `structureDaysBehind`）：未来的挂未来区，
 * 刚过去的挂过去区。过去的用同一套 8°/天 往 12 点左边摊（3 天只用到 24°，过去区有 120°）。
 *
 * 让位：与某支大类箭头同角度时这次不画（箭头是数据、更大），但**仍进 ⓘ 清单**——让位不等于消失。
 * 同一天多条规则日程合并成一张名字卡，名字取优先级最高的那条（`structureNameOf`）。
 */
function structureMarks(
  structure: readonly Readonly<{ day: string; name: string; daysUntil: number; code?: string }>[],
  arrows: readonly ClockRingArrow[]
): ClockRingStructure {
  const inWindow = structure
    .filter((entry) => entry.daysUntil >= -clockArrowGeometry.structureDaysBehind
      && entry.daysUntil <= clockArrowGeometry.structureDaysAhead)
    .sort((left, right) => left.daysUntil - right.daysUntil)
  /**
   * 同一天合并成**一张卡**：名字取优先级最高的那条（与月格同一张优先级表），后面加省略号；
   * **这一天的全部**结构日都留在 `entries` 里交给悬停浮层（用户 2026-12-01：移上去要能看到全）。
   */
  const byDay = new Map<string, { day: string; name: string; daysUntil: number;
    entries: Array<{ code: string; name: string; rank: number }> }>()
  for (const entry of inWindow) {
    const rank = marketStructurePriorityOf(entry.code)
    const current = byDay.get(entry.day)
    if (current === undefined) {
      byDay.set(entry.day, { day: entry.day, name: entry.name, daysUntil: entry.daysUntil,
        entries: [{ code: entry.code ?? '', name: entry.name, rank }] })
      continue
    }
    current.entries.push({ code: entry.code ?? '', name: entry.name, rank })
  }
  const merged = [...byDay.values()].map((entry) => {
    const ordered = [...entry.entries].sort((left, right) => left.rank - right.rank)
    return { ...entry, name: ordered[0]?.name ?? entry.name, ordered }
  }).sort((left, right) => left.daysUntil - right.daysUntil)
  const futureAngles = arrows.filter((arrow) => arrow.zone === 'future').map((arrow) => arrow.angle)
  const pastAngles = arrows.filter((arrow) => arrow.zone === 'past').map((arrow) => arrow.angle)
  const drawn = merged.filter((entry) => {
    const angle = clockStructureAngle(entry.daysUntil)
    // 箭头优先：同角度时这一次不画（清单里仍有它）。
    const near = entry.daysUntil >= 0 ? futureAngles : pastAngles
    return !near.some((arrowAngle) => Math.abs(angleDifference(angle, arrowAngle)) < clockArrowGeometry.structureArrowClearanceDeg)
  }).slice(0, clockArrowGeometry.structureMaxMarks)
  // 结构日的名字绕开四类的名字：先占的优先，推不开就不画名字。
  const occupied = arrows.flatMap((arrow) => arrow.name === undefined ? [] : [arrow.name])
  const placed = placeClockNames(drawn.map((entry) => ({
    key: entry.day, angle: clockStructureAngle(entry.daysUntil), width: clockNameWidth(entry.name)
  })), occupied)
  /**
   * **环上任何记号都必须能被叫出名字**（用户 2026-12-04 真机：4 张名字卡、6 个箭头，
   * 多出来的两个是没有名字的结构日箭头——读者根本不知道那是什么）。
   *
   * 所以名字卡画不出来时，**箭头与它一起不画**：整条不上环，只留在 ⓘ「近期仓位变化期」清单里。
   * 这条同时覆盖两种画不出名字的原因（被四类挤开、名字会压进中心）。
   */
  const marks = drawn.flatMap((entry) => {
    const angle = clockStructureAngle(entry.daysUntil)
    const placedBox = placed.names[entry.day]
    // 名字卡不许压进中心那块椭圆（读者看不见它，但压进去就是压住中心那几行字）。
    const nameBox = placedBox !== undefined && boxOverlapsCentre(placedBox) ? undefined : placedBox
    if (nameBox === undefined) return []
    return [Object.freeze({
      key: entry.day, date: entry.day,
      // 同一天多条时写「四巫日…」：写成「四巫日 · 指数季度调整」会被名字卡截成半截。
      name: entry.ordered.length > 1 ? `${entry.name}…` : entry.name,
      entries: Object.freeze(entry.ordered.map((each) => Object.freeze({ code: each.code, name: each.name }))),
      zone: entry.daysUntil >= 0 ? 'future' as const : 'past' as const,
      daysUntil: entry.daysUntil, angle, path: clockArrowPath(angle),
      nameBox
    })]
  })
  return Object.freeze({
    marks: Object.freeze(marks),
    notes: Object.freeze(merged.slice(0, 3).map((entry) => Object.freeze({
      // ⓘ 清单里写全名（那里不截断），与名字卡上的省略号形态各管一处。
      day: entry.day, name: entry.ordered.map((each) => each.name).join(' · '), daysUntil: entry.daysUntil
    })))
  })
}

/**
 * 结构日在环上的角度：未来 8°/天（与四类同一套）；**过去也按 8°/天往左摊**。
 *
 * 不借用 `clockPastAngle`：那条按「这一类的发布周期」摊 360°，而结构日没有周期——借用就得给
 * 它编一个周期（编出来的数会随类别漂）。8°/天在两边一致，读者看到的是「3 天前」就贴在 12 点左边。
 */
/**
 * 名字卡与中心椭圆（`centreEllipseHalfWidth × centreEllipseHalfHeight`）**真的相交**吗。
 *
 * 不能用外接盒判：椭圆在斜方向上够不到角落，用盒子判会把左下/右下那些根本碰不到中心的名字卡
 * 也判掉（30 天那枚就是这样被误杀的）。做法是把椭圆压成单位圆（x 除以半轴、y 除以半轴），
 * 再算矩形到原点的最近距离——`≤1` 才叫相交。
 */
function boxOverlapsCentre(box: Readonly<{ x: number; y: number; width: number }>): boolean {
  const halfWidth = clockArrowGeometry.centreEllipseHalfWidth
  const halfHeight = clockArrowGeometry.centreEllipseHalfHeight
  const cardHalfWidth = box.width / 2
  const cardHalfHeight = clockArrowGeometry.nameHeight / 2
  const left = (box.x - cardHalfWidth - clockCardCenter.cardX) / halfWidth
  const right = (box.x + cardHalfWidth - clockCardCenter.cardX) / halfWidth
  const top = (box.y - cardHalfHeight - clockCardCenter.cardY) / halfHeight
  const bottom = (box.y + cardHalfHeight - clockCardCenter.cardY) / halfHeight
  // 单位圆内，矩形到原点最近的点：每一轴取「0 落在区间内就取 0，否则取最近端点」。
  const nearestX = left <= 0 && right >= 0 ? 0 : (Math.abs(left) < Math.abs(right) ? left : right)
  const nearestY = top <= 0 && bottom >= 0 ? 0 : (Math.abs(top) < Math.abs(bottom) ? top : bottom)
  return Math.hypot(nearestX, nearestY) <= 1
}

export function clockStructureAngle(daysUntil: number): number {
  return daysUntil >= 0 ? clockFutureAngle(daysUntil) : normalizeAngle(daysUntil * clockFutureAngle(1))
}

/** 两个角度之间的最小差（0–180），跨 0/360 也算对。 */
function angleDifference(left: number, right: number): number {
  const raw = Math.abs(((left - right) % 360 + 360) % 360)
  return raw > 180 ? 360 - raw : raw
}

/**
 * 弧内缘 2px 类别细线的分段（用户 2026-12-08）。
 *
 * 只取**未来区**按角度排序后相邻两点之间一段，颜色取起点那一类；最后一段收到 240°。
 * 不足两场就不画——一段弧没有「区间」可言，画出来就是装饰。
 */
function clockRingBands(
  arrows: readonly ClockRingArrow[],
  structure: ClockRingStructure
): readonly ClockRingBand[] {
  const marks: Array<Readonly<{ angle: number; category: ClockRingCategory }>> = [
    ...arrows.filter((arrow) => arrow.zone === 'future').map((arrow) => ({ angle: arrow.angle, category: arrow.category })),
    ...structure.marks.filter((mark) => mark.zone === 'future')
      .map((mark) => ({ angle: mark.angle, category: 'structure' as ClockRingCategory }))
  ].sort((left, right) => left.angle - right.angle)
  if (marks.length < 2) return []
  const gap = clockCardGeometry.categoryBands.gapDegrees / 2
  const max = clockCardGeometry.categoryBands.maxDegrees
  const bands: ClockRingBand[] = []
  for (let index = 0; index < marks.length; index += 1) {
    const start = marks[index]!
    const last = index + 1 >= marks.length
    const from = Math.min(start.angle + gap, max)
    const to = last ? max : Math.min(marks[index + 1]!.angle - gap, max)
    if (!(to > from)) continue
    bands.push(Object.freeze({ from, to, category: start.category, path: clockCategoryArcPath(from, to) }))
  }
  return Object.freeze(bands)
}

/** 摆好位置前的一个大类：角度、日期、这一类的全部指标。 */
type ClockRingAnchor = Readonly<{
  category: ClockRingCategory
  zone: 'past' | 'future'
  angle: number
  date: string
  daysUntil?: number
  daysAgo?: number
  entries: readonly ClockRingArrowEntry[]
}>

/** 一个已发布的候选：哪一期、距今几天、这一期的周期（过去区角度按它摊开）。 */
type ClockRingPublished = Readonly<{
  metricKey: string
  nameKey: string
  date: string
  daysAgo: number
  periodDays?: number
  value?: string
}>

/**
 * 每个大类一支箭头（用户 2026-11-26 改了挂期规则）。
 *
 * **先看最近一次已发布的那一期**：距今不足 `pastHoldDays`（3 天）而且还在保留期 P/3 内，
 * 箭头就挂在它身上、落在过去区——刚发完的那期不会立刻消失。满 3 天（或超过 P/3）才切到下一期、
 * 进未来区，与原来一样。两条保留条件同时生效、取更紧的：月更类先撞 3 天，周更类先撞 P/3。
 *
 * 过去区不给没发布过的东西：那一期没有实际值就写「未提供」，绝不拿预期顶。
 */
function buildRingArrows(input: Readonly<{
  today: string
  metrics: readonly ClockScheduleMetric[]
  names: Readonly<Record<string, string>>
  categoryNames: Readonly<Record<ClockRingCategory, string>>
}>): Readonly<{ arrows: readonly ClockRingArrow[]; notes: readonly ClockRingNote[] }> {
  const notes: ClockRingNote[] = []
  const published = new Map<ClockRingCategory, ClockRingPublished[]>()
  const upcoming = new Map<ClockRingCategory, ClockRingArrowEntry[]>()
  const unreadable = new Set<ClockRingCategory>()
  const push = <T,>(map: Map<ClockRingCategory, T[]>, category: ClockRingCategory, entry: T): void => {
    const list = map.get(category)
    if (list === undefined) map.set(category, [entry])
    else list.push(entry)
  }
  for (const metric of input.metrics) {
    const category = clockCategoryOf(metric.metricKey)
    const last = metric.lastRelease
    if (last !== undefined) {
      const daysAgo = clockDayGap(last.date, input.today)
      if (Number.isNaN(daysAgo)) unreadable.add(category)
      // 未来日期的「上次发布」是排期错乱，不挂过去区，也不冒充已发布。
      else if (daysAgo >= 0) {
        push(published, category, { metricKey: metric.metricKey, nameKey: metric.nameKey, date: last.date, daysAgo,
          ...(metric.periodDays === undefined ? {} : { periodDays: metric.periodDays }),
          ...(last.value === undefined ? {} : { value: last.value }) })
      }
    }
    const next = metric.nextRelease
    if (next !== undefined) {
      const daysUntil = clockDayGap(input.today, next.date)
      if (Number.isNaN(daysUntil)) unreadable.add(category)
      // 过去期不挂未来箭头：只有「今天及以后」的那一期才算下一期。
      else if (daysUntil >= 0) {
        push(upcoming, category, {
          metricKey: metric.metricKey,
          nameKey: metric.nameKey,
          date: next.date,
          daysUntil,
          ...(next.expected === undefined ? {} : { value: next.expected }),
          // 政策没有「预期值」，那个数是盘口主推档的概率——同一格，浮层里按概率说。
          ...(metric.metricKey === POLICY_METRIC_KEY && next.expected !== undefined
            ? { probability: next.expected } : {})
        })
      }
    }
  }

  const anchors: ClockRingAnchor[] = []
  for (const category of clockRingCategories) {
    const past = (published.get(category) ?? []).slice()
      .sort((left, right) => left.daysAgo - right.daysAgo || left.metricKey.localeCompare(right.metricKey))
    const future = (upcoming.get(category) ?? []).slice()
      .sort((left, right) => (left.daysUntil ?? 0) - (right.daysUntil ?? 0) || left.metricKey.localeCompare(right.metricKey))
    const anchor = pastAnchor(category, past, future) ?? futureAnchor(category, future)
    if (anchor === undefined) {
      notes.push({ category, reason: unreadable.has(category) ? 'schedule-unreadable' : 'no-release' })
      continue
    }
    anchors.push(anchor)
  }

  /**
   * **四类永不让位**（用户 2026-12-05：「非农的箭头呢？不管在不在正负 24 小时内，箭头和面板都要有的呀」）：
   * 任何时候都必须同时有箭头与名字卡，排不下就按「两档半径 + 角度微调」错开，绝不整条不画。
   * 摆位仍是四类先用 `placeCategoryNames`（从空集合开始），结构日随后以它们的名字为障碍。
   */
  const placed = placeCategoryNames(anchors.map((anchor) => ({
    key: anchor.category,
    angle: anchor.angle,
    width: clockNameWidth(input.categoryNames?.[anchor.category] ?? anchor.category)
  })))

  const arrows: ClockRingArrow[] = anchors.flatMap((anchor) => {
    const name = placed[anchor.category]
    const tip = clockRingPoint(anchor.angle, clockArrowGeometry.tipRadius)
    return [{
      category: anchor.category,
      zone: anchor.zone,
      angle: anchor.angle,
      date: anchor.date,
      ...(anchor.daysUntil === undefined ? {} : { daysUntil: anchor.daysUntil }),
      ...(anchor.daysAgo === undefined ? {} : { daysAgo: anchor.daysAgo }),
      tip,
      path: clockArrowPath(anchor.angle),
      // 名字卡**必须**存在：这是四类的硬要求（类型上仍可选，结构日那条路径要能不给）。
      ...(name === undefined ? {} : { name }),
      entries: anchor.entries
    }]
  })
  return { arrows, notes }
}

/**
 * 过去区的锚：最近一次发布还在窗口里（不足 3 天、且不足 P/3、周期可信）就挂它。
 *
 * 窗口内那一期的条目**按发布事件成组**（同一天发布的那几条一起给），后面再跟这一类的下一期，
 * 读者滚一眼就知道「刚发了什么、下次什么时候」。过去区绝不拿预期值冒充实际值。
 */
function pastAnchor(
  category: ClockRingCategory,
  past: readonly ClockRingPublished[],
  future: readonly ClockRingArrowEntry[]
): ClockRingAnchor | undefined {
  const nearest = past[0]
  if (nearest === undefined) return undefined
  // 不足 3 天：发布当天算第 1 天，3 天整就切走（边界见用例）。
  if (nearest.daysAgo >= clockCardGeometry.pastHoldDays) return undefined
  // 保留期 P/3 只在周期可信时生效：周期读不出来**不再把整类丢掉**（真机 2026-12-05：非农
  // 刚发布 19 小时，因为没有上期事件与下一期排期，整类从环上消失）。
  if (clockPeriodIsUsable(nearest.periodDays)
    && nearest.daysAgo >= nearest.periodDays * clockCardGeometry.pastRetentionRatio) return undefined
  const released = past
    .filter((entry) => entry.date === nearest.date)
    .map<ClockRingArrowEntry>((entry) => ({
      metricKey: entry.metricKey,
      nameKey: entry.nameKey,
      date: entry.date,
      daysAgo: entry.daysAgo,
      released: true,
      ...(entry.value === undefined ? {} : { value: entry.value })
    }))
  return {
    category,
    zone: 'past',
    angle: clockPastAngleFor(nearest.daysAgo, nearest.periodDays),
    date: nearest.date,
    daysAgo: nearest.daysAgo,
    entries: [...released, ...future]
  }
}

/** 未来区的锚：这一类的下一期里最近的那一个（没有下一期就是没有箭头，另记原因）。 */
function futureAnchor(
  category: ClockRingCategory,
  future: readonly ClockRingArrowEntry[]
): ClockRingAnchor | undefined {
  const nearest = future[0]
  if (nearest === undefined || nearest.daysUntil === undefined) return undefined
  return {
    category,
    zone: 'future',
    angle: clockFutureAngle(nearest.daysUntil),
    date: nearest.date,
    daysUntil: nearest.daysUntil,
    entries: future
  }
}
