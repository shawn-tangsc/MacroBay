import { useEffect, useMemo, useRef, useState } from 'react'

import { ChevronLeft, ChevronRight, ListTree, RefreshCw, Star } from 'lucide-react'
import { IconButton } from '@platform/ui/components/icon-button'

import { LoadingState } from '@platform/ui/components/loading'
import { useCalendarPushUpcoming } from './useCalendarPushUpcoming'
import { MinicalPushUpcomingButton, MinicalPushUpcomingNote } from './MinicalPushUpcomingParts'
import { helpTrigger } from '@platform/ui/components/popover'

import type { MarketCalendarDayNote, MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import { marketStructureEventKeys } from './macroIndicatorDrawerModel'
import { cellCountParts, hasStructureMark, minicalExpiryLabel } from './minicalCellCount'
import { MinicalEventRows } from './MinicalEventRows'
import { filterVisibleByTier } from '../../../service/intelligence/macro-calendar/marketCalendarTierVisibility'
import { tierOfMetricKey } from '../../../service/intelligence/macro-calendar/marketCalendarReleaseGroups'
import { marketEventCalendarDay } from '../../features/macro/economic-calendar/economicCalendarDayModel'
import { calendarCountryLabel } from '../../features/macro/economic-calendar/calendarCountryLabel'
import { calendarDayNotesViewLevel, calendarDayStatusSlot } from '../../features/macro/economic-calendar/dayStatusSlot'
import { holidayCellName, holidayCellWord, type HolidayCellWord } from '../../features/macro/economic-calendar/holidayDayMarker'
import type { MacroIndicatorDrawerText } from './macroIndicatorDrawerText'

/**
 * 抽屉里的迷你发布日历：一格一个日期，格内按名字列发布（条数按格子高度算，放不下的进右上角「+N」）。
 *
 * 版式照 `2026-11-13-K11-b.html` 的 `CALMONTHS`（格内 `[短名, 状态]`、圆点、`mcell__more`），
 * 但**数据全部来自 props**：本月读到的发布、选中日、今天都由调用方给，这里不画任何示例日程。
 *
 * 格子是原生 `<button>`：它是「一个日期」这个选择单位，格子里还要塞下几条事件行，
 * 平台 `Choice`/`Toggle` 只能表达一个可选项、塞不下行内的名字与圆点，换它会丢掉「这天有什么」。
 * 可访问名就是格的可见内容（日期数字 + 事件名），选中态用 `aria-pressed` 表达。
 */
/**
 * 格子放不下时最多放几条的**兜底值**：真实条数按格子高度算（`visibleRowsFor`），
 * 只有拿不到高度（首帧、无布局环境）才用它。
 */
const CELL_ITEM_LIMIT = 3
/**
 * 一行事件的估高；只用来把格子高度换算成能放几行。
 *
 * 实际行高是 16.5（`--font-meta` 11 × `--line-meta` 1.5），这里**向上取 17**：宁可少报一条，
 * 也不让算出来的最后一条被格子的 `overflow: hidden` 裁掉半截（2026-11-26 那格「只放得下 1 条」
 * 就是这类按整数估高与真实行高对不上时的典型后果）。
 */
const CELL_ROW_HEIGHT = 17
/** 格子里日期号那一行占的高度（含内距）。 */
const CELL_HEADER_HEIGHT = 22
/**
 * 角标降级的阈值（产品 2026-11-26 定）：那天**有短词**且未显示条数 ≥ 这个数时，可见改成 `9+`
 * （固定值：`+15` 也写 `9+`），**读屏仍报真实条数**。没有短词的日子不降级——整格 103px，
 * 照印真实数。低于阈值（`+2`…`+9`）一律印真实数。
 */
const CELL_MORE_CAP_THRESHOLD = 10

/**
 * 「今天」那颗星：**图标出处只许一处**（仓库的图标规矩），所以格子里与图例里是同一个组件。
 *
 * 为什么不用字符 `★`：跨平台字形不同、能被读者复制走、读屏还会念「黑星」。
 * 为什么不自绘 path / 星纹遮罩：那等于在仓库里开第二处图标出处。
 * 实心靠 `strokeWidth={0}`；**颜色一个通道**：CSS 给 `color: var(--danger)`，svg 用
 * `fill="currentColor"`（Chief 2026-11-26 裁决）。这与 lucide 的常规用法一致，也不再让
 * 「换个属性就能绕开门禁」成为实现的选择——`check:danger-color` 只认 `color:`，这一处按它的流程
 * 登记在 `scripts/danger-color-baseline.json`（`.mk-today-star`）：星是今天唯一的视觉标记，拿掉它
 * 读者就分不出今天；换颜色会与红框、橘条两套语义撞车。
 * 间距由日期行自己的 `gap` 给，星本身不加 margin（改一边不会两边都动）。
 */
function TodayStar(): React.ReactElement {
  return <Star className="mk-today-star" data-today-star="true" aria-hidden="true"
    size={10} strokeWidth={0} fill="currentColor" />
}

/**
 * 一个格子能放几条：用网格自身高度除以周数得到单格高度，再扣掉日期号那一行。
 * 拿不到高度时退回兜底值；最少 1 条，免得矮窗口把名字全藏掉。
 */
export function visibleRowsFor(gridHeight: number, weekCount: number): number {
  if (!Number.isFinite(gridHeight) || gridHeight <= 0 || weekCount <= 0) return CELL_ITEM_LIMIT
  return Math.max(1, Math.floor((gridHeight / weekCount - CELL_HEADER_HEIGHT) / CELL_ROW_HEIGHT))
}

/**
 * 网格的**地板**（用户 2026-11-27 定）：`max(528, 周数 × 99)`。
 *
 * 为什么要按周数算：名字块固定两行（33）+ 日期行 22 + 2 条事件 33 + 内距与边线 13 ≈ 101，
 * 所以一格至少 99、六周一整块 594；少于 6 周时 528 本来就够（528/5 = 105.6 一格），不该跟着抬。
 * **今天的月格恒为 6 周**（`buildWeeks` 固定 42 格），所以「少于 6 周」那两档只是这个函数的契约。
 *
 * **两个数只写在这里**：CSS 不再写 528 / 99，渲染时按这个函数给网格 inline `min-height`。
 * 同一个地板两处各写一遍，改一处另一处就会把格子悄悄压回放不下的高度。
 */
export const minicalGridBaseHeight = 528
export const minicalCellMinRowHeight = 99
export function minicalGridMinHeight(weekCount: number): number {
  if (!Number.isFinite(weekCount) || weekCount <= 0) return minicalGridBaseHeight
  return Math.max(minicalGridBaseHeight, weekCount * minicalCellMinRowHeight)
}

export function MiniReleaseCalendar({ text, month, today, selectedDay, events, timeZone, now, state, refreshing, onSelectDay, onMonthChange, onRefresh, onConfigure, onOpenCatalog, catalogAriaOf, unmappedCountByDay, dayNotes, dayNotesState, cellWords, moreCapped, holidayMarkersOff, holidayMarkersOffHelp, holidayMarkersUnreadable, holidayMarkersUnreadableHelp, optionsExpiry, expiryScaleUnknown, locale = 'zh-CN' }: Readonly<{
  text: MacroIndicatorDrawerText
  /** 当前显示的月份 `YYYY-MM`。 */
  month: string
  /** 读者所在时区的今天 `YYYY-MM-DD`。 */
  today: string
  selectedDay?: string
  /** 这个月读到的事件（同一个快照）。 */
  events: readonly MarketCalendarEvent[]
  /** 日期分组用读者所在时区：日期按设置时区切分，不能按 UTC 猜。 */
  timeZone: string
  /** 「已发布 / 待发布」的分界时刻，与上面那份数据同一个快照。 */
  now: string
  state: 'idle' | 'loading' | 'ready' | 'unavailable'
  /** 只有手动刷新才显示等待；换月也在读，那时不该把整格换成转圈。 */
  refreshing: boolean
  /** 手动触发丑牛播报（用户 2026-12-04）：按钮与通道判据在 `useCalendarPushUpcoming` 里。 */
  onSelectDay: (day: string) => void
  onMonthChange: (month: string) => void
  onRefresh: () => void
  /** 去日历来源配置；没有落点时按钮禁用，而不是画一颗点了没反应的假按钮。 */
  onConfigure?: () => void
  /** 打开事件目录弹框：**日历组件头部**的那颗按钮（用户 2026-11-16）。 */
  onOpenCatalog?: () => void
  /** 读屏名解析器：由调用方给真表查找（`mkDay` 那一份），不在组件里拼句子。 */
  catalogAriaOf?: (key: string) => string
  /**
   * 未映射观测**按天**的条数（读者看到的是「今天有几件事」，两个来源都算，Chief 2026-11-16）。
   * 只进计数、不进名字：格子里只写标准表那些有分级的名字，未映射的名字在当天列表里读。
   */
  unmappedCountByDay?: ReadonlyMap<string, number>
  /**
   * 休市标记这次读的三态（与 `events` 同一次读，契约在 `marketCalendarQueryContracts`）。
   *
   * 非 `available` 的两种都**不按天画**（每一天都一样，按天铺就是 28–31 行噪音），只在标题行
   * 各说一句、两句话互斥：`disabled`（读者自己关掉了休市源）说「休市标记已关闭」，
   * `unavailable`（这一年没拉到）说「休市信息暂时读不到」——后者**不许静默**（判据 3）。
   * `disabled` 不解释那天为什么空——那天在月格里本来就该和普通日一样。
   */
  dayNotesState?: 'available' | 'unavailable' | 'disabled'
  /**
   * 按天的休市标记（与 `dayNotesState` 同一次读带回来）。判据只走 `calendarDayStatusSlot`
   * 一处：`available` 且有这一天的标记才出词；`unavailable` / `disabled` / 缺字段都不铺词。
   */
  dayNotes?: readonly MarketCalendarDayNote[]
  /**
   * 月格日期行上那四个短词（`pages.intelligence.portal.calendar.cell` 的
   * `closed` / `earlyClose` / `lateOpen` / `holidayOpen`），调用方按语言解析好传进来。
   * 哪一天取哪个由 `holidayCellWord` 按日标记的优先级决定，这里只负责取值与排版。
   */
  cellWords?: Readonly<Record<HolidayCellWord, string>>
  /**
   * 角标降级后的可见字（`pages.intelligence.portal.calendar.minicalMoreCapped`，产品定稿 `9+`）。
   *
   * **只是一个显示值**：降级条件是「那天有短词 + 未显示 ≥10」，且 `aria-label` 仍报真实条数。
   * 不传就不降级（照印真实数）——这条写入路径没带上那个键时，宁可多印一个数，也不印一个假的。
   */
  moreCapped?: string
  /**
   * 「休市标记已关闭」那一句与它的 ⓘ 原委：**句子只有一个来源**（产品文案表
   * `pages.intelligence.portal.calendar.holiday` 里那一对键），由调用方解析好传进来——
   * 看板那张卡读同一对键，两处改一句时不会只改一半。
   */
  holidayMarkersOff: string
  holidayMarkersOffHelp: string
  /**
   * 「休市信息暂时读不到」那一句与它的 ⓘ：`dayNotesState==='unavailable'`（这一年两个 scope
   * 至少一个没拉成功）时在**标题行**说一次。月格这时一个词都不铺——按天铺 28–31 个「读不到」
   * 是噪音，而且铺成词会被读成「那天休市」。它与 `holidayMarkersOff` 同槽、互斥，不并排。
   */
  holidayMarkersUnreadable: string
  holidayMarkersUnreadableHelp: string
  /**
   * 当月各天的期权到期（四态原样，`day` 就是到期那一刻的 UTC 日）。
   *
   * 月格只拿它判**那天有没有到期**（下缘橘条 + 读屏那句），金额不进月格（界面设计 2026-11-26：
   * 103px 放不下一个有意义的金额，数字留在卡片与详情）。判据只认 `day`——组件里不许再拿
   * `eventNameKey` 判一次，改名那天会静默漏。
   */
  optionsExpiry?: readonly Readonly<{
    day: string
    /**
     * 「重要到期」三态（R46 §7）。**只有 `important` 点蓝条**；`not-important` 与 `uncomputable`
     * 都不点。缺席＝这天规模本身不可用（判据不适用），同样不点。
     */
    significance?: 'important' | 'not-important' | 'uncomputable'
  }>[]
  /**
   * 本月「算不出重要性」那一句（`minicalExpiryScale.unavailable`，产品定稿）。
   *
   * **只在整月一条蓝条都没有时出**（架构师 2026-11-26）：按天取轮之后，同月可以同时有
   * 「已过去那天有蓝条」和「未来那天算不出」，那时再说「没有标出」就自相矛盾。
   */
  expiryScaleUnknown?: string
  /** 失败原因那句的文案档；不传按中文。 */
  locale?: 'zh-CN' | 'en-US'
}>): React.ReactElement {
  const currentMonth = today.slice(0, 7)
  const push = useCalendarPushUpcoming({ open: true, locale, text: text.minicalTools })
  // 整月那句话归哪一句：判据在 `dayStatusSlot` 一处，这里只照它画（不自己比状态字符串）。
  const viewLevel = calendarDayNotesViewLevel(dayNotesState === undefined ? {} : { dayNotesState })
  const weeks = useMemo(() => buildWeeks(month, groupByDay(events, timeZone, now)), [month, events, timeZone, now])
  /**
   * **每格放几条由格子高度决定**（用户 2026-11-19）：窗口越高、格子越高，就多放一条；
   * 放不下的折进右上角 `+N`。不用固定 px 阈值拍脑袋——量的是网格自己的高度除以周数。
   */
  const gridRef = useRef<HTMLDivElement>(null)
  const [visibleRows, setVisibleRows] = useState(CELL_ITEM_LIMIT)
  useEffect(() => {
    const grid = gridRef.current
    if (grid === null || typeof ResizeObserver !== 'function') return undefined
    /**
     * 没有真实布局时（首帧、测试环境）量到的高度不可信：**低于一格的底线就当没量到**，
     * 保持兜底值——否则会把格子算成只放得下 1 条，名字都看不见。
     */
    const measure = (): void => {
      if (grid.clientHeight >= CELL_HEADER_HEIGHT + CELL_ROW_HEIGHT) {
        setVisibleRows(visibleRowsFor(grid.clientHeight, weeks.length))
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [weeks.length])
  const noReleases = state === 'ready' && events.length === 0
  /**
   * 这一天在月格里的**全部**节日信息：红框要不要、日期行那个短词、顶部那一行名字。
   *
   * **一次取完**（Chief 2026-11-27）：`calendarDayStatusSlot` 只走一遍。原先「短词」与「红框/橘条」
   * 各走一次，加上名字就三次——一天判三次、三处可能给出三个答案，改口径时必然漏一处。
   *
   * 三条口径都沿用既有判定，这里不另立：
   * - 有没有标记＝`calendarDayStatusSlot` 一处（`unavailable` / `disabled` / 三态缺席都不按天说，
   *   前两者已由视图一级交代过一句）；
   * - 短词＝`holidayCellWord`（休市 > 半日市 / 延后开市 > 联邦假日，闭集四格）；
   * - 名字＝`holidayCellName`（联邦名优先、trim 后非空才算），与当日列表同一个优先级。
   */
  const cellHolidayOf = (day: string): Readonly<{
    /** 有标记（红框）：四种词与「只有名字」都算。 */
    marker: boolean
    word?: Readonly<{ kind: HolidayCellWord; text: string }>
    name?: string
  }> => {
    const slot = calendarDayStatusSlot({
      ...(dayNotes === undefined ? {} : { dayNotes }),
      ...(dayNotesState === undefined ? {} : { dayNotesState })
    }, day)
    if (slot.kind !== 'marker') return { marker: false }
    const kind = holidayCellWord(slot.note)
    const name = holidayCellName(slot.note)
    return {
      marker: true,
      // 判不出这四类就不铺词（`holidayCellWord` 对不认识的标记返回 `undefined`）；红框照旧。
      ...(kind === undefined || cellWords === undefined ? {} : { word: { kind, text: cellWords[kind] } }),
      ...(name === undefined ? {} : { name })
    }
  }
  /**
   * 蓝条只给**过门槛**的到期日（用户 2026-11-26）：`significance === 'important'`。
   * `not-important` / `uncomputable` / 缺席一律不点——门槛不过就不许在月格上留痕迹。
   */
  const expiryDays = useMemo(
    () => new Set((optionsExpiry ?? []).filter((entry) => entry.significance === 'important').map((entry) => entry.day)),
    [optionsExpiry]
  )
  /** 这一天**有没有**到期（不看门槛）：读屏那句「期权交割」跟的是事实，不是蓝条。 */
  const anyExpiryDays = useMemo(() => new Set((optionsExpiry ?? []).map((entry) => entry.day)), [optionsExpiry])
  /**
   * 本月「算不出重要性」那一句的条件：**整月一条蓝条都没有**、且本月至少有一天是算不出。
   * 判据只在这里算一次，渲染处不再比状态字符串。
   */
  const monthExpiryUnjudged = useMemo(() => {
    const inMonth = (optionsExpiry ?? []).filter((entry) => entry.day.startsWith(`${month}-`))
    return inMonth.some((entry) => entry.significance === 'uncomputable')
      && !inMonth.some((entry) => entry.significance === 'important')
  }, [optionsExpiry, month])
  /**
   * **一格一个通道**（界面设计 2026-11-26 定稿）：节假日红框、一级指标发布或期权交割橘条，
   * 靠位置分开、不靠优先级，所以两者可以同格并存。判据全在这一处：
   * - 节假日＝`calendarDayStatusSlot(...).kind === 'marker'`（休市 / 半日市 / 延后开市 / 联邦假日
   *   四种词都算，词本身说明是哪一种）；
   * - 一级指标＝`tierOfMetricKey(...) === 1`，**不是** `importance === 'high'`（那个说的是某一次发布，
   *   同一指标不同期会 high/medium，会变成有的月橘有的月不橘）；决议类没有 tier，不点橘条；
   * - 期权交割＝当月页已有的 `optionsExpiry[].day`。
   */
  const cellMarksOf = (day: string, items: readonly Item[]): Readonly<{
    tierOne: boolean; expiry: boolean; anyExpiry: boolean; structure: boolean
  }> => {
    return {
      tierOne: items.some((item) => tierOfMetricKey(item.metricKey) === 1),
      structure: hasStructureMark(items, day, today),
      // 蓝条只认过门槛的那一天；读屏那句认「这天有到期」这个事实（门槛不过也照样念）。
      expiry: expiryDays.has(day),
      anyExpiry: anyExpiryDays.has(day)
    }
  }
  const [year, monthNumber] = month.split('-')
  const step = (delta: number) => onMonthChange(shiftMonth(month, delta))

  return <section className="mk-minical" aria-label={text.minicalTitle}>
    <div className="mk-minical__h">
      <h3>{text.minicalMonth.replace('{year}', year!).replace('{month}', String(Number(monthNumber)))} · {text.minicalTitle}</h3>
      <span className="mk-minical__lg">
        <i className="mk-mdot mk-mdot--done" />{text.minicalLegend.done}
        <i className="mk-mdot mk-mdot--todo" />{text.minicalLegend.todo}
        {/* 「今天」与格子里是同一颗星（同一个组件），不是第二套画法。 */}
        <TodayStar />{text.minicalLegend.today}
        {/* 红框与橘条不是字，不加图例读者只能猜它们什么意思。样块 14×14，与 11px 文字同一基线。 */}
        <i className="mk-lgsq mk-lgsq--holiday" data-legend-swatch="holiday" aria-hidden="true" />
        {text.minicalLegend.holiday}
        <i className="mk-lgsq mk-lgsq--bar" data-legend-swatch="bar" aria-hidden="true" />
        {text.minicalLegend.bar}
        <i className="mk-mcell__structure" aria-hidden="true" />{text.minicalLegend.structure}
        {/* 期权交割从橘条里分出来，改画上缘蓝条（用户 2026-11-26 定）；文案复用已有的
            `minicalMarks.expiry`，同一条词不在两处各写一遍。 */}
        <i className="mk-lgsq mk-lgsq--expiry" data-legend-swatch="expiry" aria-hidden="true" />
        {text.minicalMarks.expiry}
      </span>
      {/* 视图级一句，两句话互斥、同槽、不并排：
          - 源被读者关掉 → 「休市标记已关闭」（是你自己关的）；
          - 这一年没拉到 → 「休市信息暂时读不到」（读不到，不写开市、也不静默，判据 3）。
          两种情况下月格都不按天铺：一个词都不铺，所以这两句是读者唯一能看到的交代。
          **归哪一句由 `calendarDayNotesViewLevel` 判**（与按天那条同一个文件）：组件不再自己比
          `dayNotesState === '…'`——两边各比一次，改口径时必然漏一处。 */}
      {viewLevel === 'disabled' ? <span className="mk-minical__markers-off" data-minical-markers-off="true">
        {holidayMarkersOff}{helpTrigger({ text: holidayMarkersOffHelp })}
      </span> : viewLevel === 'unavailable' ? <span className="mk-minical__markers-off" data-minical-unreadable="true">
        {holidayMarkersUnreadable}{helpTrigger({ text: holidayMarkersUnreadableHelp })}
      </span> : null}
      {monthExpiryUnjudged && expiryScaleUnknown !== undefined
        ? <p className="mk-minical__expiry-unknown" data-minical-expiry-unknown>{expiryScaleUnknown}</p>
        : null}
      <span className="mk-minical__tools">
        <button className="mk-iconbtn" type="button" aria-label={text.minicalTools.prev}
          onClick={() => step(-1)}><ChevronLeft aria-hidden="true" size={14} /></button>
        <button className="mk-iconbtn" type="button" aria-label={text.minicalTools.next}
          onClick={() => step(1)}><ChevronRight aria-hidden="true" size={14} /></button>
        <button className="mk-textbtn" type="button" aria-label={text.minicalTools.back} disabled={month === currentMonth}
          onClick={() => onMonthChange(currentMonth)}>{text.minicalTools.back}</button>
        <button className="mk-iconbtn" type="button" aria-label={text.minicalTools.refresh} onClick={onRefresh}>
          <RefreshCw aria-hidden="true" size={14} />
        </button>
        {onOpenCatalog === undefined ? null : <IconButton ariaLabelKey="intelligence.calendar.mappingRules.open" size="sm" icon={ListTree}
          onSelect={() => onOpenCatalog()} resolveText={(key) => catalogAriaOf?.(key) ?? key} />}
        <button className="mk-textbtn" type="button" aria-label={text.minicalTools.configure} disabled={onConfigure === undefined}
          {...(onConfigure === undefined ? {} : { onClick: onConfigure })}>{text.minicalTools.configure}</button>
        <MinicalPushUpcomingButton push={push} text={text.minicalTools} />
      </span>
    </div>
    <MinicalPushUpcomingNote push={push} />{refreshing ? <div className="mk-minical__busy"><LoadingState layout="inline" size="sm" label={text.minicalTools.refreshing} /></div> : <>
      <div className="mk-minical__wk">{text.weekday.map(day => <span key={day}>{day}</span>)}</div>
      <div className="mk-minical__grid" ref={gridRef}
        style={{ minHeight: minicalGridMinHeight(weeks.length) }}>
        {weeks.map((week, rowIndex) => week.map(cell => {
          const isToday = cell.dateKey === today
          const unmappedCount = unmappedCountByDay?.get(cell.dateKey) ?? 0
          // 只有未映射观测的那天也是「有事」：它确实有一条事件等着读，不能被画成空日。
          const hasAny = cell.items.length + unmappedCount > 0
          const dataState = isToday ? 'today' : !cell.current ? 'outside' : hasAny ? 'ready' : 'nodata'
          if (!cell.current) {
            // 月外的格子不是这个月的日期：画出来只为对齐周次，点了会跳到另一个月——所以不可交互。
            return <div className="mk-minical__day" key={`${rowIndex}-${cell.dateKey}`} data-state={dataState}><em>{cell.day}</em></div>
          }
          // **格子里只写一级、二级指标与决议类事件的名字**，其余（未标级的讲话、库存这类）全部
          // 折进右上角那个数字——判据是 `filterVisibleByTier` 一处实现，不在这里另写一套。
          // 这一格的节日信息**一次取完**：短词、名字、红框判据同一份（不再各判一次）。
          const holiday = cellHolidayOf(cell.dateKey)
          /**
           * **名字块占这一格的固定两行**（用户 2026-11-27 增补）：`visibleRowsFor` 算的是没有名字时的
           * 行数，名字块占两行就从**这一格**扣两行——扣得逐像素对得上：块 33 + 1px 间距 = 34 =
           * 2 × `CELL_ROW_HEIGHT`(17)，同一周第一条事件行的起点因此齐平（有名字 57.5、没名字 23.5）；
           * `1e31ac54d` 说「日期行永远对齐」是错理由（日期行是第一个子节点，块高怎么变它都不动）。
           * 不预留整月、不做「事件少时才出名字」；扣掉的进 `hidden`，角标与 `minicalMoreAria` 数它。
           */
          const rowsInCell = holiday.name === undefined ? visibleRows : Math.max(1, visibleRows - 2)
          const marks = cellMarksOf(cell.dateKey, cell.items)
          // 名字位收一级指标与结构日，结构日占剩余行、30 天窗与左缘同一个判据：判据在 cellCountParts 一处
          // 重要到期（过 10% 门槛那套）在名字位写一行；写哪个词由 `minicalExpiryLabel` 一处判。
          const tiered = cellCountParts(cell.items, rowsInCell, marks.structure,
            marks.expiry ? minicalExpiryLabel(cell.dateKey, text.minicalExpiryName) : undefined)
          // 未映射的名字不进格子（格子里只放有分级与结构日的名字），但**条数要算**。
          const hidden = tiered.hidden + unmappedCount
          const word = holiday.word
          // **两个含义两条通道**（用户 2026-11-26 定）：橘条只表示一级指标发布，期权交割改画上缘蓝条。
          // 位置分开，所以同一天两件事都成立时上下各一条，谁也不用让谁。
          const bar = marks.tierOne
          /**
           * 描边和橘条**读屏听不到**，所以每格补一句视觉隐藏文本。**不盖 `aria-label`**：
           * 那会把日期号与事件名从可访问名里抹掉，这一格就只剩一句「期权交割」。
           */
          const markText = [
            ...(marks.tierOne ? [text.minicalMarks.tierOne] : []),
            ...(marks.anyExpiry ? [text.minicalMarks.expiry] : [])
          ].join(' ')
          return <button className="mk-minical__day" type="button" key={`${rowIndex}-${cell.dateKey}`}
            data-state={dataState} aria-pressed={cell.dateKey === selectedDay}
            {...(holiday.marker ? { 'data-holiday-marker': 'true' } : {})}
            {...(bar ? { 'data-cell-bar': 'true' } : {})}
            {...(marks.expiry ? { 'data-cell-expiry': 'true' } : {})}
            onClick={() => onSelectDay(cell.dateKey)}>
            {/* 结构日左缘：**独立一个元素**，不跟红框抢 `box-shadow`（详见 CSS 那条注释）。 */}{marks.structure ? <i className="mk-mcell__structure-edge" aria-hidden="true" /> : null}
            {/* 日期行是一行 flex：日期号、那天的短词、右上角 `+N` 三样依次排开。
                角标**不是绝对定位**：两位数的 `+12` 以前会压进相邻行首，现在它是行的末尾一项
                （`margin-left:auto`），词放不下时只截词（`min-width:0` + 省略号），谁也不许挤谁。 */}
            <span className="mk-minical__day-head">
              {/* 星在日期号**左边**（用户原话：「就在日期数字左边加一个红色五角星」）。
                  DOM 顺序就是视觉顺序——不用 CSS `order` 翻转：读屏按 DOM 走，翻转会让两者的
                  说话顺序和眼睛看到的相反。间距仍由这一行的 `gap` 给，星不加 margin。
                  星是装饰（`aria-hidden`），「今天」这个词由日期号后面那句视觉隐藏文本承担。 */}
              {isToday ? <TodayStar /> : null}
              <em>{cell.day}</em>
              {isToday ? <span className="mk-mcell__sr-only" data-cell-today>{text.minicalLegend.today}</span> : null}
              {word === undefined ? null : <span className="mk-mcell__word" data-cell-word={word.kind}>{word.text}</span>}
              {hidden > 0 ? (isToday && word !== undefined
                // 今天**且有短词**：星 + 日期号 + 词已经占满一格，可见的 `+N` 不画（四样同排必压词）。
                // 条数照旧报给读屏：同一句 `minicalMoreAria`，只是不出现在画面里。
                ? <span className="mk-mcell__sr-only" data-cell-more-aria>
                  {text.minicalMoreAria.replace('{count}', String(hidden))}
                </span>
                : <span className="mk-mcell__more" role="img"
                  aria-label={text.minicalMoreAria.replace('{count}', String(hidden))}>
                  {/* 可见与读屏分开：降级**只改这行字**，`aria-label` 永远报真实条数（`9+` 不进 aria）。
                      降级条件是「那天有短词 + 未显示 ≥10」：没有短词的日子整格 103px，照印真实数；
                      有短词时短词本身不许为角标让位（不缩写、不截断、不换行）。 */}
                  {word !== undefined && hidden >= CELL_MORE_CAP_THRESHOLD && moreCapped !== undefined
                    ? moreCapped
                    : text.minicalMore.replace('{count}', String(hidden))}
                </span>) : null}
            </span>
            {/* 名字是**独立一行、紧挨日期行下面**（用户 2026-11-27 定，界面设计出形态）：
                不进日期行（那一行仍是 星 → 日期号 → 短词 → `+N`），也不进事件区。
                名字缺席时整行不渲染——不留空行、不留占位、不写「未知」。
                截断只影响视觉（CSS 省略号），可访问名拿到的仍是源值全串。 */}
            {holiday.name === undefined ? null
              : <span className="mk-mcell__holiday" data-mcell-holiday>{holiday.name}</span>}
            {markText === '' ? null : <span className="mk-mcell__sr-only" data-cell-marks>{markText}</span>}
            <MinicalEventRows slots={tiered.slots} />
          </button>
        }))}
      </div>
      {noReleases ? <p className="mk-minical__nodata">{text.minicalNoData}</p> : null}
      {state === 'unavailable' ? <p className="mk-minical__nodata" role="status">{text.minicalUnavailable}</p> : null}
    </>}
  </section>
}

type Item = Readonly<{ name: string; at: string; state: 'done' | 'todo'; metricKey: string; releaseCount?: number
  /** 短国名（与右列、卡片同一份解析）；没有国家就是 `—`。 */
  country: string }>
type Cell = Readonly<{ dateKey: string; day: number; current: boolean; items: readonly Item[] }>

/** 事件按**读者时区**的日期分组，同一天内按时刻升序。 */
export function groupByDay(events: readonly MarketCalendarEvent[], timeZone: string, now: string): ReadonlyMap<string, readonly Item[]> {
  const nowMs = Date.parse(now)
  const byDay = new Map<string, Item[]>()
  for (const event of events) {
    const at = Date.parse(event.scheduledAt)
    if (!Number.isFinite(at)) continue
    const day = marketEventCalendarDay(event, timeZone)
    const items = byDay.get(day) ?? []
    items.push({
      name: event.title, at: event.scheduledAt, state: at <= nowMs ? 'done' : 'todo',
      metricKey: event.eventNameKey ?? event.measureKeys?.[0] ?? '',
      /**
       * 格子里也要看得到国家（用户 2026-11-19：「没国家我哪里知道谁是谁」）。
       * 走**同一份** `calendarCountryLabel`，只把兜底词换成 `—`——格子里不写「未知国家」。
       */
      country: calendarCountryLabel(event, { market: { unknownCountry: '—' } }),
      // 合并后同一期可能发过不止一次：次数跟着条目走，格子里才不会被当成一次。
      ...(event.releaseCount === undefined ? {} : { releaseCount: event.releaseCount })
    })
    byDay.set(day, items)
  }
  for (const items of byDay.values()) items.sort((left, right) => Date.parse(left.at) - Date.parse(right.at))
  return byDay
}

/** Six Monday-first weeks centred on the month. */
export function buildWeeks(month: string, byDay: ReadonlyMap<string, readonly Item[]>): readonly (readonly Cell[])[] {
  const [year, monthNumber] = month.split('-').map(Number) as [number, number]
  const first = new Date(Date.UTC(year, monthNumber - 1, 1))
  const startOffset = (first.getUTCDay() + 6) % 7
  const start = new Date(Date.UTC(year, monthNumber - 1, 1 - startOffset))
  const weeks: Cell[][] = []
  for (let row = 0; row < 6; row += 1) {
    const week: Cell[] = []
    for (let column = 0; column < 7; column += 1) {
      const at = new Date(start.getTime() + (row * 7 + column) * 86_400_000)
      const dateKey = at.toISOString().slice(0, 10)
      const current = at.getUTCMonth() === monthNumber - 1
      week.push({ dateKey, day: at.getUTCDate(), current, items: current ? (byDay.get(dateKey) ?? []) : [] })
    }
    weeks.push(week)
  }
  return weeks
}

/** `YYYY-MM` 加减月：跨年交给 `Date`，不手写进位。 */
export function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, monthNumber - 1 + delta, 1)).toISOString().slice(0, 7)
}
