import { Tabs } from '@platform/ui/components/tabs'
import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'
import type { ReactNode } from 'react'
import type { ChoiceItem } from '@platform/ui/components/choice/choiceItem'
import type { MarketCalendarSource } from '../../../../contracts/macro/marketCalendarQueryContracts'
import type { UnmappedCalendarObservation } from '../../../../service/intelligence/macro-calendar/rendering/marketCalendarUnmappedMonthRead'
import { CalendarEventRow } from './CalendarEventRow'
import { UnmappedCalendarEventRow } from './UnmappedCalendarEventRow'
import type { CalendarDayCoverage, CalendarDayItem } from './economicCalendarDayModel'
import type { EconomicCalendarText } from './economicCalendarText'

/**
 * The day list under the month grid: one section per event type, sticky headings, one row per event.
 *
 * It was inline JSX inside `EconomicCalendar.tsx`. The 关键指标 drawer draws the same list, so the
 * structure moved here instead of being written twice — two copies drift the first time one of them
 * changes a heading, a truncation rule or the sticky top.
 *
 * It is presentational: every value arrives as a prop, and the caller keeps the selection state.
 */
export function CalendarDayEventList({ label, title, summary, groups, emptyText, listRef, hideGroupHeadings, missingValueLabel, marketSources, text, statusNow, selectedEventKey, selectedMarketKey, onSelect, onSelectTier, sourceTabs, repeatCountLabel, intervalRows = [], trailingOf }: Readonly<{
  label: string
  /** The page scrolls this list to the top when the selected day changes; the drawer passes nothing. */
  listRef?: React.RefObject<HTMLElement | null>
  /** Already filled with the day; the caller owns the sentence. */
  title: string
  /**
   * 标题行右侧的计数。**只写一个数**（例如「与利率相关 2 条」），不放第二个数——
   * 300px 里两个数会把标题挤掉，而第二个数本来就有自己那行可点展开。
   * 缺省（核心为 0）时右上角留白，不写「0 条」。
   */
  summary?: string
  groups: readonly Readonly<{
    /** 组键（新结构按重点分组时用它做 `data-calendar-group`，不再按事件类型）；缺省用标题。 */
    key?: string
    /** 「其余」默认收起（用户 2026-11-19）：一屏先看到一级/二级。 */
    collapsedByDefault?: boolean
    eventType?: keyof EconomicCalendarText['market']['kinds']
    /** 覆盖默认的「类型 · N 条」标题（抽屉在组内再分了子组时，总数要从外面给）。 */
    title?: string
    /**
     * 这一组要列出来的行，**含期权到期的日/周档位行**（`source: 'option-expiry'`，只有时刻与档位名）：
     * 它们与事件行混在同一份 `items` 里、走同一条渲染分支，但**不是事件**——不进选中态、不进时间轴；
     * 给了 `onSelectTier` 时它们**可以点开**看这一档自己的数字（用户 2026-11-26：「也不给我点」）。
     *
     * 计数一律是「列出来的行数」：组标题（`title`）与上方 tab 的数字都数它们。只数事件会让
     * 只有日/周档的那天出现「标题 0 条」而同屏又列着一行（界面设计 2026-11-26）。
     */
    items: readonly CalendarDayItem[]
    /**
     * 组内再分的小组（抽屉里只有「经济指标」这一组用：一级/二级/未分级）。
     * 有子组时这一组自己不直接放行，行都在子组里——两层标题，不是两个平行的组。
     */
    subgroups?: readonly Readonly<{ title: string; items: readonly CalendarDayItem[] }>[]
  }>[]
  /** Shown only when the sources answered and the answer is zero; omitted means no sentence. */
  emptyText?: string
  /**
   * 展开态用：把分组标题也省掉（`true`）。抽屉右列展开「其他 N 条」时是一张平铺清单——
   * 再分三组标题会把 12 条撑成 15 行，展开就失去「临时看一眼」的意义。
   */
  hideGroupHeadings?: boolean
  /** 行尾「未提供」的文案；不给就不显示（日历页默认不给，抽屉右列给）。 */
  missingValueLabel?: string
  /** 「本期 N 次」的模板（含 `{count}`）；不给就不显示。 */
  /**
   * **区间条**（Chief 2026-11-30，架构师 §三）：税损收割季、财报季、年末 window dressing 这类
   * 「一段日子」不是某一天，只在区间内的日期于列表**顶部**出一行，**不参与「当天 N 条」**。
   */
  intervalRows?: readonly string[]
  /**
   * **行尾附加动作**（2026-12-10：缺预期那几条要有「让丑牛查」入口）。
   *
   * 它是行容器上的**兄弟节点**，不是塞进行按钮里——行本身是 `<button>`，按钮套按钮是
   * 两处交互叠在一起（读屏只报外层、键盘顺序乱）。返回 `undefined` 的行保持原样，
   * 栅格与行高不变（见 `.mi-calendar-day-row-with-action`）。
   */
  trailingOf?: (item: CalendarDayItem) => ReactNode
  repeatCountLabel?: string
  marketSources: readonly MarketCalendarSource[]
  text: EconomicCalendarText
  statusNow: string
  selectedEventKey: string | undefined
  selectedMarketKey: string | undefined
  /** `undefined` = 这一列没有可去的地方：行渲染成非交互形态，不画点头没反应的按钮。 */
  onSelect?: (item: CalendarDayItem) => void
  /**
   * 点开**期权到期某一档**的详情（用户 2026-11-26）：档位行不是事件，不走 `onSelect`。
   * 不给就渲染成非交互的文字行——不给详情的地方不该有条能按的按钮。
   */
  onSelectTier?: (item: Extract<CalendarDayItem, { source: 'option-expiry' }>) => void
  /**
   * 当天列表上方的两个 tab（用户 2026-11-16：两个来源不要混在一列，分 tab 切换看）。
   *
   * 分组只在渲染层：合并函数只管排序、去重、计数，`tab` 这个概念不进去。
   * 读不到时 `items` 里那项**不带计数**——数量未知写 `(0)` 就是把「读不到」画成「没有」。
   */
  sourceTabs?: Readonly<{
    value: string
    onChange: (value: string) => void
    items: readonly ChoiceItem[]
    ariaLabelKey: string
    resolveText: (key: string) => string
    unmapped: Readonly<{
      observations: readonly UnmappedCalendarObservation[]
      timeZone: string
      /** 读屏补的那句（行内不写：视觉上已经在那个 tab 里了）。 */
      aria: string
      emptyText: string
      emptyHelp?: ReactNode
      unavailableText: string
      unavailableHelp?: ReactNode
      /** 读不到：**不给 0 条**，给两句「读不到」。 */
      unavailable: boolean
    }>
  }>
}>): React.ReactElement {
  /**
   * 一行两态：事件行走 `CalendarEventRow`（可点、有详情）；期权到期的**日/周档位行**只有
   * 「时刻 + 档位名」，但**也能点开**看这一档的数字（用户 2026-11-26：「也不给我点」）。
   *
   * 档位行仍不是事件：不进选中态、不进时间轴；点开的是它自己那一档的详情（`onSelectTier`）。
   * 没给回调时退回非交互形态——画成能点却什么都不发生，比不能点更坏。月/季档不在这里出现：
   * 它们只走事件行，同一档不许两边各占一行（R46 §2⑧）。
   */
  const tierAriaOf = (item: Extract<CalendarDayItem, { source: 'option-expiry' }>): string =>
    text.optionsExpiry.tierRowAria.replace('{day}', item.date).replace('{time}', item.time ?? '')
      .replace('{tier}', item.label)
  const renderRow = (item: CalendarDayItem): React.ReactElement => item.source === 'option-expiry'
    ? <div role="listitem" key={item.key}>
      {onSelectTier === undefined
        ? <p className="mi-economic-calendar__tier-row" data-calendar-tier={item.tier}>
          <span className="mi-economic-calendar__event-time">{item.time}</span>
          <span className="mi-economic-calendar__tier-name">{item.label}</span>
        </p>
        : <button type="button" className="mi-economic-calendar__tier-row" data-calendar-tier={item.tier}
          data-calendar-tier-key={item.key} aria-label={tierAriaOf(item)} onClick={() => onSelectTier(item)}>
          <span className="mi-economic-calendar__event-time">{item.time}</span>
          <span className="mi-economic-calendar__tier-name">{item.label}</span>
        </button>}
    </div>
    : <div role="listitem" key={item.key} className={trailingOf?.(item) === undefined ? undefined : 'mi-calendar-day-row-with-action'}>
      <CalendarEventRow item={item} marketSources={marketSources} text={text} statusNow={statusNow}
        {...(missingValueLabel === undefined ? {} : { missingValueLabel })}
        {...(repeatCountLabel === undefined ? {} : { repeatCountLabel })}
        selected={item.source === 'market' ? item.event.eventKey === selectedMarketKey : item.event.eventKey === selectedEventKey}
        onSelect={onSelect} />
      {trailingOf?.(item)}
    </div>
  const standardBody = <>
    <div role="list">{intervalRows.length === 0 ? null : <div className="mi-economic-calendar__interval" data-calendar-interval>
      {intervalRows.map((row) => <span key={row} data-calendar-interval-row>{row}</span>)}
    </div>}{groups.map(group => <section data-calendar-group={group.key ?? group.title ?? group.eventType} key={group.key ?? group.title ?? group.eventType}>
      {group.collapsedByDefault === true && hideGroupHeadings !== true
        // 「其余」默认收起（用户 2026-11-19）：一屏先看到一级/二级；展开走平台折叠组件，
        // 头行显示组名与条数，不自绘箭头。
        ? <CollapsibleGroup titleText={group.title ?? ''} metaText={String(group.items.length)}
          resolveText={(key) => key}>
          <div role="list">{group.items.map(renderRow)}</div>
        </CollapsibleGroup>
        : null}
      {group.collapsedByDefault === true && hideGroupHeadings !== true ? null : <>
        {hideGroupHeadings ? null : <h3>{group.title ?? (group.eventType === undefined
          ? String(group.items.length)
          : text.unifiedDay.groupCount.replace('{type}', text.market.kinds[group.eventType]).replace('{count}', String(group.items.length)))}</h3>}
        {group.subgroups === undefined
          ? group.items.map(renderRow)
          : group.subgroups.map(subgroup => <section data-calendar-subgroup={subgroup.title} key={subgroup.title}>
              {hideGroupHeadings ? null : <h4>{subgroup.title}</h4>}
              {subgroup.items.map(renderRow)}
            </section>)}
      </>}
    </section>)}</div>
    {/* A quiet day is a reading, not a missing block: the sources answered and the answer is
        zero. It carries no action because nothing the reader can press would produce events, and a
        button that does nothing is worse than none. The sentence stays visible so a blank area
        cannot be mistaken for "not loaded yet". */}
    {emptyText === undefined ? null : <p>{emptyText}</p>}
  </>
  const unmapped = sourceTabs?.unmapped
  const unmappedBody = unmapped === undefined ? null : unmapped.unavailable
    // 读不到：两句都说清「不是没有」。**不出 0 条**。
    ? <div data-unmapped-unavailable>
      {/* 说明句收进 ⓘ（正文说明句门禁）：状态词留在这里，原因只在悬停/聚焦时展开。
          节点由调用方用 `helpTrigger` 构造，这一层不认识文案键。 */}
      <p>{unmapped.unavailableText}{unmapped.unavailableHelp === undefined ? null : <> {unmapped.unavailableHelp}</>}</p>
    </div>
    : unmapped.observations.length === 0
      // 确实为空：与「读不到」是两件事，句子不许复用。
      ? <div data-unmapped-empty>
        <p>{unmapped.emptyText}{unmapped.emptyHelp === undefined ? null : <> {unmapped.emptyHelp}</>}</p>
      </div>
      : <div role="list">{unmapped.observations.map(observation => <div role="listitem" key={observation.key}>
        <UnmappedCalendarEventRow observation={observation} text={text} timeZone={unmapped.timeZone} unmappedAria={unmapped.aria} />
      </div>)}</div>
  return <section aria-label={label} className="mi-calendar-day-list" data-calendar-day-list ref={listRef}>
    {/* 标题行两端对齐：左边标题、右边计数。计数原来单独占一段，窄栏（抽屉右列 300px）里会换行、
        和下面的分组标题挤在一起——用户看到的就是「几条重要什么的字样和内容重叠」。
        计数右对齐、不换行；放不下时**标题先省略**，计数保完整——它是读者判断「有没有被截断」的唯一依据。
        读序不变：标题在前、计数在后，仍在同一个标题行里。 */}
    <div className="mi-calendar-day-list__head">
      <h2>{title}</h2>
      {summary === undefined || summary === '' ? null : <p data-day-summary>{summary}</p>}
    </div>
    {/* 两个来源分两个 tab（用户 2026-11-16）：全部渲染、非活动的只加 `hidden`，切回来时
        选中项与会话都还在——那是 `Tabs` 已经订好的行为，这里不重写。 */}
    {sourceTabs === undefined ? standardBody : <Tabs items={sourceTabs.items} value={sourceTabs.value}
      onChange={sourceTabs.onChange} ariaLabelKey={sourceTabs.ariaLabelKey} resolveText={sourceTabs.resolveText}
      panels={{ standard: standardBody, unmapped: unmappedBody }} />}
  </section>
}

/** The one sentence above the groups: a partial read says so instead of claiming a total. */
export function calendarDaySummary(coverage: CalendarDayCoverage, count: number, text: EconomicCalendarText): string {
  return `${coverage === 'complete' ? text.unifiedDay.total.replace('{count}', String(count)) : text.unifiedDay[coverage]} · ${text.unifiedDay.grouped}`
}
