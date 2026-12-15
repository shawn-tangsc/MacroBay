import { calendarDisplayTime } from '../../features/macro/economic-calendar/economicCalendarDayModel'
import { calendarDisplayDate } from '../../features/macro/economic-calendar/economicCalendarDayModel'
import { marketStructureRangeRules } from '../../../service/intelligence/macro-calendar/marketStructureSchedule'
import { filterVisibleByTier } from '../../../service/intelligence/macro-calendar/marketCalendarTierVisibility'
import { tierOfMetricKey } from '../../../service/intelligence/macro-calendar/marketCalendarReleaseGroups'
import { releaseGroupOfEvent } from '../../../service/intelligence/macro-calendar/marketCalendarReleaseGroupAliases'

import { isOptionsExpiryEvent } from './optionsExpiryForDay'
import { matchedRelevantConcept, POLICY_PATH_EVENT_RELEVANT_SERIES_IDS } from '../../../contracts/policyPath'
import { readEventMetricKeys } from '../../../contracts/macro/calendarEventMetricKeys'
import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import type { CalendarDayItem } from '../../features/macro/economic-calendar/economicCalendarDayModel'
import type { MacroIndicatorDrawerText } from './macroIndicatorDrawerText'

/**
 * 「打开日历抽屉，并落到这一个位置」。
 *
 * `seq` 回答的是「又点了一次」——同一个目标再点一次也要生效（读者可能已经翻走了）。
 * 而定位**只在序号变化时落一次**：页面为别的原因重渲染，不许把翻过月份的读者拽回来。
 * `month` 是 `YYYY-MM`（显示时区），入口都从自己正在看的那一格拿到它；
 * `eventKey` 只有「在日历中打开某一件事」才带。
 */
export type CalendarDrawerRequest = Readonly<{
  seq: number
  month?: string
  eventKey?: string
}>

/**
 * 下一次发布：在**同一次按月读**的结果里按身份找「现在之后」最近的一条。
 *
 * 找不到就返回 `undefined`，调用方**不画这一格**——写「未提供」会让人以为今天该有一次发布。
 * 日期用与日历一致的显示时区算，再取 `MM-DD`（跨年时补上年，避免把 1 月写成去年）。
 */
export function nextReleaseOf(events: readonly Readonly<{ scheduledAt: string; measureKeys?: readonly string[] }>[], keys: readonly string[], nowInstant: string, timeZone: string): string | undefined {
  const nowMs = Date.parse(nowInstant)
  const next = events
    .filter((event) => Date.parse(event.scheduledAt) > nowMs)
    // 键列表走**唯一入口**：旧行的 `measureKeys` 是「覆盖哪些指标」，新行是「是哪个指标」。
    // 这里只取排期日期，不读值。
    .filter((event) => readEventMetricKeys({
      ...(event.measureKeys === undefined ? {} : { measureKeys: event.measureKeys })
    }).keys.some((key) => keys.includes(key)))
    .sort((left, right) => Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt))[0]
  if (next === undefined) return undefined
  const day = calendarDisplayDate(next.scheduledAt, timeZone)
  return day.slice(0, 4) === calendarDisplayDate(nowInstant, timeZone).slice(0, 4) ? day.slice(5) : day
}

/**
 * 选中哪一天：今天有事件就是今天；否则取**离今天最近**的那一个有事件的日子（同日距离取靠后的）。
 * 这个月一条事件都没有时仍选今天（今天不在本月就取 1 号），右列给空态，不是给一个空标题。
 */
export function defaultDayFor(month: string, eventDays: ReadonlySet<string>, today: string): string {
  if (eventDays.has(today) && today.startsWith(`${month}-`)) return today
  const todayMs = Date.parse(`${today}T00:00:00.000Z`)
  let best: string | undefined
  let bestGap = Number.POSITIVE_INFINITY
  for (const day of [...eventDays].filter((value) => value.startsWith(`${month}-`)).sort()) {
    const gap = Math.abs(Date.parse(`${day}T00:00:00.000Z`) - todayMs)
    if (gap <= bestGap) { best = day; bestGap = gap }
  }
  if (best !== undefined) return best
  return today.startsWith(`${month}-`) ? today : `${month}-01`
}

/**
 * 右列**一层**分组（用户 2026-11-19：两层嵌套看不出重点）。
 *
 * 组头就是重点：
 * 0. `期权到期`（用户 2026-11-26：自己一类、排最上面）、1. `一级指标`、2. `二级指标`；
 * 3. `其余 N 条`：三级、未分级，以及央行活动/金融事件（它们没有分级）——**默认折叠**，点开再看。
 *
 * 为什么事件也进「其余」：分级与重要性两套口径混在同一屏会变成第三套分类；
 * 用户要的是「重点一眼看到」，不是把每种类型都排一次序。事件在「接下来要看的」里按高重要性单独列。
 */
export type DayGroup = Readonly<{
  /**
   * 组键（同时也是 `data-calendar-group` 的值）：`options-expiry` / `tier-1` / `tier-2` / `high-events` / `rest`。
   * 用 `options-expiry` 而不是 `expiry`：界面设计结论文档 §2.3 写的就是这个词，文档与代码一个字母都不许差。
   */
  key: 'options-expiry' | 'market-structure' | 'tier-1' | 'tier-2' | 'high-events' | 'rest'
    /** 同一场发布的分项（用户 2026-12-09）：`release:<组 id>`，例如 `release:us-fomc-decision`。 */
    | `release:${string}`
  title: string
  items: readonly CalendarDayItem[]
  /** 「其余」默认收起：一屏先看到重点。 */
  collapsedByDefault?: boolean
}>

export function dayGroups(allDay: readonly MarketCalendarEvent[], date: string, timeZone: string, sequence: string,
  restTitle: (count: number) => string,
  tierTitle: (tier: DayTier, count: number) => string,
  highEventTitle: (count: number) => string = (count) => String(count),
  expiryTitle: (count: number) => string = (count) => String(count),
  /** 规则日程那一组（四巫日、指数调整）：与期权到期同形态，自己一组，不进指标主列。 */
  structureTitle: (count: number) => string = (count) => String(count),
  /**
   * 期权到期的**日/周档位行**（R46 §2⑧）：只有时刻与档位名。月/季档由事件行承担，不在这里重复。
   * 它们以 `source: 'option-expiry'` 的条目混进同一份 `items`、走同一条渲染分支，但**不是事件**：
   * 不可点、没有详情、不参与排序与选中。
   *
   * **计数口径是「这一组列出来的行」**：组标题与上方 tab 都数它们（界面设计 2026-11-26 定）。
   * tab 原先只数事件，于是 11-28 那种只有日/周档的日子同屏两句互相打架——tab 说「标准表 (0)」，
   * 列表里却列着「期权到期 · 1 条」，读者只会以为其中一句错了。标题反过来只数事件更坏：
   * 那天会变成「0 条」下面挂着一行。
   */
  expiryDataRows: readonly Readonly<{ tier: string; label: string; at: string }>[] = [],
  /**
   * 同一场发布的分项（用户 2026-12-09「关联成利率发布」）：组头文案由调用方给（走 `mkDay` 的键），
   * 判据在 `releaseGroupOfEvent` 一处——这里只按它分组，名表名与源标题都由适配器算好。
   */
  releaseGroupTitle: (group: string, count: number) => string = (_group, count) => String(count)
): readonly DayGroup[] {
  // 当天事件**全部列出**（用户 2026-11-14）；同刻同名多条按序号标「第 i/N 条」。
  const totals = new Map<string, number>()
  for (const event of allDay) {
    totals.set(`${event.scheduledAt}|${event.title}`, (totals.get(`${event.scheduledAt}|${event.title}`) ?? 0) + 1)
  }
  const seen = new Map<string, number>()
  const toItem = (event: MarketCalendarEvent): CalendarDayItem => {
    const identity = `${event.scheduledAt}|${event.title}`
    const total = totals.get(identity) ?? 1
    const index = (seen.get(identity) ?? 0) + 1
    seen.set(identity, index)
    return {
      key: event.eventKey, date,
      // **日期型事件没有时刻**（Chief 2026-12-01）：00:00Z 换算成北京时间是 08:00，那是我们编的时刻。
      ...(event.timePrecision === 'date' ? {} : { time: calendarDisplayTime(event.scheduledAt, timeZone) }),
      source: 'market',
      event: total > 1
        ? { ...event, title: sequence.replace('{name}', event.title).replace('{index}', String(index)).replace('{total}', String(total)) }
        : event
    }
  }
  const byTime = (left: MarketCalendarEvent, right: MarketCalendarEvent): number =>
    Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt)
  const sorted = [...allDay].sort(byTime)
  /**
   * 分档只看**指标码的分级**；事件行（央行活动、金融事件）没有码，一律进「其余」。
   * 三级与「未分级」合并成同一组：三级今天 0 个，分开一组只会多一个空标题。
   */
  /**
   * **期权到期是独立的一组，排在最上面**（用户 2026-11-26 真机：别把它插进「高重要性事件」里，
   * 「下面就是期权到期列表」）。判据用的是 `optionsExpiryForDay` 里那一处（按事件码），
   * 模型里不另判一次——改名那天两处只会漏一处。
   *
   * 它从其余四组里**全部排除**：同一条事件不许同时出现在两组里，
   * 否则「高重要性 · N 条」会把一个已经单独列出的东西再数一遍。
   */
  const expiry = sorted.filter(isOptionsExpiryEvent)
  /**
   * **规则日程自己一组**（Chief 2026-11-30，架构师形状）：四巫日、指数季度调整这类由规则算出来的
   * 日期，与「指标发布」「央行活动」不是一件事——它们没有分级、也不该混进「其余」被折起来。
   * 判据是**事件码**（`evt.quad-witching` 等），与写库那一侧同一份映射（`marketStructureEventKey`），
   * 不按标题猜；半日市与期权到期各有自己的通道，不在这里重复收。
   */
  const structure = sorted.filter(isMarketStructureEvent)
  /**
   * **同一场发布的分项归一个组**（用户 2026-12-09）：利率发布这一场在库里是「三个分项」——
   * 政策声明（合并了源标题身份）、联邦基金利率、发布会（合并了源标题身份）。组头一条、组内各一行，
   * 每条保留自己的时刻与名字；**组内不足两条不出组头**（一条就是普通行）。
   * 与期权到期/结构日同一条规则：这些行从其余分组里**全部排除**，不许在两处各数一遍。
   */
  const releaseGroups = new Map<string, MarketCalendarEvent[]>()
  for (const event of sorted) {
    const group = releaseGroupOfEvent(event)
    if (group === undefined) continue
    releaseGroups.set(group, [...(releaseGroups.get(group) ?? []), event])
  }
  const releaseMemberKeys = new Set([...releaseGroups.values()]
    .filter((members) => members.length >= 2).flat().map((event) => event.eventKey))
  const inReleaseGroup = (event: MarketCalendarEvent): boolean => releaseMemberKeys.has(event.eventKey)
  const first = sorted.filter(event => !isOptionsExpiryEvent(event) && !isMarketStructureEvent(event)
    && !inReleaseGroup(event) && event.eventType === 'economic-indicator' && dayTierOf(event) === '1')
  const second = sorted.filter(event => !isOptionsExpiryEvent(event) && !isMarketStructureEvent(event)
    && !inReleaseGroup(event) && event.eventType === 'economic-indicator' && dayTierOf(event) === '2')
  /**
   * **高重要性 = 所有来源标了 `high` 的行，不论类别**（用户 2026-11-19 两次纠正）。
   *
   * 第一版只收央行活动与金融事件，结果当天 5 条高重要性经济指标 + 9 条没有 `event_type` 的行
   * 全被扔进「其余」——用户看到的就是「那么多高重要性的还是收起来了」。
   * 与一二级重叠时**只出现一次**（优先级：一级 > 二级 > 高重要性 > 其余），所以这里要先排除前两组。
   */
  const highEvents = sorted.filter(event => !isOptionsExpiryEvent(event) && !isMarketStructureEvent(event)
    && !inReleaseGroup(event) && !first.includes(event) && !second.includes(event)
    && event.importance === 'high')
  const rest = sorted.filter(event => !isOptionsExpiryEvent(event) && !isMarketStructureEvent(event)
    && !inReleaseGroup(event) && !first.includes(event) && !second.includes(event)
    && !highEvents.includes(event))
  const groups: DayGroup[] = []
  // 到期组排在最上面：读者先看到「今天/这天到期多少」，再看指标。
  /**
   * 到期那一组：事件行在前、各档数据行在后。
   * **组的存在 = 事件行 ∪ 数据行**：那天只有日/周档（没有月档事件）时，这几行照样让组在——
   * 拿「有没有事件」当存在条件，会把「有到期」画成「没有到期」。
   * 标题里的条数数的是**这一组列出来的行**（事件行 + 档位行）；它们不计数的地方是**当天的事件数**
   * （tab 上的那个数字），那里按 `source` 把档位行剔掉。
   */
  const dataRows: CalendarDayItem[] = expiryDataRows.map((row, index) => ({
    key: `expiry:${row.tier}:${index}`, date, time: calendarDisplayTime(row.at, timeZone),
    source: 'option-expiry', tier: row.tier, label: row.label, at: row.at
  }))
  if (expiry.length > 0 || dataRows.length > 0) {
    groups.push({
      key: 'options-expiry',
      title: expiryTitle(expiry.length + dataRows.length),
      items: [...expiry.map(toItem), ...dataRows]
    })
  }
  if (structure.length > 0) {
    // 同一天几条结构日按固定优先级排（四巫日 → 季度调整 → 年度重排…），不按时刻、不按写入顺序。
    const ordered = [...structure].sort((left, right) =>
      marketStructurePriorityOf(left.eventNameKey) - marketStructurePriorityOf(right.eventNameKey))
    groups.push({ key: 'market-structure', title: structureTitle(structure.length), items: ordered.map(toItem) })
  }
  // 同一场发布的分项排在最上面一组（它与期权/结构日同级，不进「一级/其余」）。
  for (const [group, members] of [...releaseGroups.entries()]) {
    if (members.length < 2) continue
    groups.push({ key: `release:${group}`, title: releaseGroupTitle(group, members.length), items: members.map(toItem) })
  }
  if (first.length > 0) groups.push({ key: 'tier-1', title: tierTitle('1', first.length), items: first.map(toItem) })
  if (second.length > 0) groups.push({ key: 'tier-2', title: tierTitle('2', second.length), items: second.map(toItem) })
  if (highEvents.length > 0) {
    groups.push({ key: 'high-events', title: highEventTitle(highEvents.length), items: highEvents.map(toItem) })
  }
  if (rest.length > 0) {
    groups.push({ key: 'rest', title: restTitle(rest.length), items: rest.map(toItem), collapsedByDefault: true })
  }
  return groups
}

/** 右列分组用的分级：1/2/3 来自指标码，其余（讲话、源内身份行）归 `other`。 */
export type DayTier = '1' | '2' | '3' | 'other'

/** 子组顺序就是分级顺序：一级 → 二级 → 三级 → 未分级。今天表里没有三级码，那一组自然不出现。 */
const DayTierOrder = ['1', '2', '3', 'other'] as const

export function dayTierOf(event: MarketCalendarEvent): DayTier {
  const tier = tierOfMetricKey(event.eventNameKey ?? event.measureKeys?.[0] ?? '')
  return tier === 1 ? '1' : tier === 2 ? '2' : tier === 3 ? '3' : 'other'
}

/**
 * 右列的三层（产品经理口径，Chief 2026-11-13 裁决）：判据只有身份，**不看 importance、不看名字**。
 *
 * - 核心层：四个必标 `metric_key` 的发布 + FOMC 决议/纪要——和曲线标注完全同一把尺子；
 * - 次要层：其余经济指标，折成一行「其他 N 条」，就地展开；
 * - 不进层：央行讲话/报告/资产负债表、商品库存、金融事件——不进列表，也不进「其他」的计数。
 */
export type DayLayers = Readonly<{ core: readonly MarketCalendarEvent[]; other: readonly MarketCalendarEvent[] }>

export function splitDayLayers(events: readonly MarketCalendarEvent[]): DayLayers {
  const core: MarketCalendarEvent[] = []
  const other: MarketCalendarEvent[] = []
  for (const event of events) {
    if (event.eventType !== 'economic-indicator') continue
    const relevant = matchedRelevantConcept({
      at: event.scheduledAt, label: event.title,
      ...(event.eventNameKey === undefined ? {} : { eventNameKey: event.eventNameKey }),
      ...(event.measureKeys === undefined ? {} : { measureKeys: event.measureKeys }),
      ...(event.seriesId === undefined ? {} : { seriesId: event.seriesId })
    }) !== undefined
      || (event.seriesId !== undefined && (POLICY_PATH_EVENT_RELEVANT_SERIES_IDS as readonly string[]).includes(event.seriesId))
    ;(relevant ? core : other).push(event)
  }
  return { core: core.slice(0, 8), other }
}



/**
 * 规则日程的事件码与优先级**只定义在写入侧**（`marketStructureWrite`）：规则 id → 事件码的映射本来
 * 就在那里，渲染层两处（月格、当日列表）都读那一份。这里只做转出，调用方路径不变。
 */
export {
  marketStructureEventKeys,
  marketStructureNamePriority,
  marketStructurePriorityOf,
  isMarketStructureEvent
} from '../../../service/intelligence/macro-calendar/marketStructureWrite'

// 本文件自己也要用（分组与排序）：转出的同时在本模块里绑定一份。
import { isMarketStructureEvent, marketStructurePriorityOf } from '../../../service/intelligence/macro-calendar/marketStructureWrite'


/**
 * **区间条**（Chief 2026-11-30，架构师 §三）：税损收割季、财报季、年末 window dressing 是区间、
 * 不是某一天——**只在区间内的日期于当日列表顶部出一行**，不进月格名字位，也**不参与当天条数**。
 *
 * 判据是纯日期比较（区间含首尾），规则来自 `marketStructureSchedule` 的同一份数据，这里不另写算法。
 */
export function marketStructureRangesOnDay(
  day: string,
  rules: readonly Readonly<{ id: string; from: string; to: string }>[] = marketStructureRangeRules
): readonly string[] {
  const monthDay = day.slice(5)
  const ids = new Set<string>()
  for (const rule of rules) {
    // 区间不跨年（都是同年内的 MM-DD），所以按 MM-DD 比较即可；跨年规则出现时再按日期比较。
    const inside = rule.from <= rule.to
      ? monthDay >= rule.from && monthDay <= rule.to
      : monthDay >= rule.from || monthDay <= rule.to
    if (inside) ids.add(rule.id)
  }
  return [...ids]
}

/**
 * **抽屉当日的分组**（从 `MacroIndicatorDrawer` 抽出：那个文件到 500 行上限了）。
 * 组标题全部走 `mkDay` 的文案键；同一场发布的分项组头（用户 2026-12-09）也在这一处接上。
 */
export function drawerDayGroups(
  events: readonly MarketCalendarEvent[],
  day: string,
  timeZone: string,
  text: MacroIndicatorDrawerText,
  expiryDataRows: readonly Readonly<{ tier: string; label: string; at: string }>[]
): readonly DayGroup[] {
  return dayGroups(events, day, timeZone, text.mkDay.sequence,
    (count) => text.mkDay.restGroup.replace('{count}', String(count)),
    (tier, count) => text.mkDay.tierGroup.replace('{tier}', text.mkDay.tiers[tier]).replace('{count}', String(count)),
    (count) => text.mkDay.highEventGroup.replace('{count}', String(count)),
    (count) => text.mkDay.expiryGroup.replace('{count}', String(count)),
    (count) => text.mkDay.structureGroup.replace('{count}', String(count)),
    expiryDataRows,
    (group, count) => text.mkDay.releaseGroup
      .replace('{name}', (text.mkDay.releaseGroups as Readonly<Record<string, string>>)[group] ?? group)
      .replace('{count}', String(count)))
}
