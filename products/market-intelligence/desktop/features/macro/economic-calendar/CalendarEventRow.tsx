import { Landmark, Newspaper, TrendingUp, type LucideIcon } from 'lucide-react'
import { Tooltip } from '@platform/ui/components/tooltip'
import type { MarketCalendarEvent, MarketCalendarSource } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import type { EconomicCalendarText } from './economicCalendarText'
import { isMarketStructureEvent } from '../../../../service/intelligence/macro-calendar/marketStructureWrite'
import { optionsExpirySchedulePolicy } from '../../../../service/intelligence/macro-calendar/options-expiry/optionsExpirySchedule'
import { calendarItemType, isHighImportanceCalendarItem, type CalendarEventItem } from './economicCalendarDayModel'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { calendarEventStatus } from './calendarEventStatusModel'
import { calendarCountryLabel } from './calendarCountryLabel'

/* 这份样式表是这一族行与列表的**加载点**：以前由旧日历页 import，页面一删就没人加载，
   抽屉里的时刻与标题会挤成一行（用户 2026-11-15 报的正是这个）。挂着的是最终会渲染的那片叶子
   组件，页面层加不加都不影响它。守卫 `economicCalendarCssLoaded.test.ts` 盯着它不许变成「只被测试读」。 */
import './economicCalendar.css'

/**
 * One glyph per kind, so a cell that mixes kinds says which row is which at a glance. The day list
 * groups by kind under headings instead, but its rows are the same rows.
 */
const calendarKindGlyphs: Record<MarketCalendarEvent['eventType'], LucideIcon> = {
  'economic-indicator': TrendingUp,
  'financial-event': Newspaper,
  'central-bank-activity': Landmark
}

export function CalendarEventRow({ item, text, statusNow, onSelect, marketSources = [], selected = false, missingValueLabel, repeatCountLabel }: {
  item: CalendarEventItem; text: EconomicCalendarText; statusNow: string
  /**
   * `undefined` = 这一行**没有动作**：渲染成非交互的行，不画按钮、不可聚焦、没有悬停指针。
   * 用它比传一个 `() => undefined` 好——后者长得像能点，点了什么也不发生（假控件）。
   */
  onSelect?: (item: CalendarEventItem) => void
  /** Source-level state for this page. Only the market route can carry a storage-limit verdict. */
  marketSources?: readonly MarketCalendarSource[]; selected?: boolean
  /**
   * 行尾「未提供」的文案。给了才显示，且**只给经济指标行**——事件型（讲话/会议/报告）本来就没有
   * 「缺值」这个概念，标上会把「源说发布了却没给数」和「这类事件永远没有数」混成一团。
   */
  missingValueLabel?: string
  /** 「本期 N 次」的模板（含 `{count}`）；不给就不显示——这一层不拼句子。 */
  repeatCountLabel?: string
}) {
  const title = item.source === 'market' ? item.event.title : text.events[item.event.labelKey]
  /**
   * **「会期」不是「待定」**（用户 2026-12-09）：FOMC 议息那类会期行只有日期、没有公布时刻，
   * 以前时间位写「待定」，和同一天那条有时刻的政策声明并排，读者会读成「决议没时间」。
   * 判据：官方会议类且没有时刻；市场侧只有日期（`timePrecision='date'`）的央行活动。
   * 决议的具体时刻由另一条（政策声明）表达，这一条只说「这是会期」。
   */
  const sessionOnly = item.source === 'official'
    ? item.event.category === 'monetary-policy' && item.event.scheduledAt === undefined
    : item.event.timePrecision === 'date' && item.event.eventType === 'central-bank-activity'
  const time = sessionOnly ? text.unifiedDay.timeSession : (item.time ?? text.unifiedDay.timePending)
  const attempt = item.source === 'market'
    ? marketSources.find(source => source.eventType === item.event.eventType)?.latestAttempt
    : undefined
  const status = calendarEventStatus(item, statusNow, useShellTimeZone(), attempt)
  // `dataText` still takes the resolver: the type keeps both branches the same shape, and a caller
  // that switches this hint to a key later must not also have to find a new resolver.
  const resolveText = useProductTextKey()
  // The 0xRouter route carries the country; the official route is US-only and says so in its own
  // copy, so a country chip there would be noise. 名字优先，查不到就**原样显示源给的国家码**
  // （`calendarCountryLabel`）：名字 → 原始码 → 「未知国家」，三级只在那里判一次
  // （用户 2026-11-16 定了两次：先「名字是什么就显示什么」，再「没有国家数据时显示未知国家」）。
  const country = item.source === 'market' ? calendarCountryLabel(item.event, text) : undefined
  /**
   * 完整国名只给 `title` / `aria-label`（用户 2026-11-20）：英文显示 `US`、读屏念 `United States`。
   * 没有国家时**两个属性都不写**（保持 `—`，不出现 `undefined`）。
   */
  const countryFull = item.source === 'market' ? item.event.countryNameFull : undefined
  /**
   * 「本期 N 次」：合并之后同一期可能来自多次发布（GDP 二读/三读）。**只在 >1 时出**——
   * 1 次是常态，挂上去就是噪声；不显示 = 「这一期就发过一次」，这是事实而不是缺少。
   */
  const releaseCount = item.source === 'market' ? item.event.releaseCount : undefined
  const repeatLabel = releaseCount !== undefined && releaseCount > 1 && repeatCountLabel !== undefined
    ? repeatCountLabel.replace('{count}', String(releaseCount)) : undefined
  const kind = calendarItemType(item)
  /**
   * 行尾的**类别文字**（用户 2026-11-19：「怎么没给我区分出来，是央行活动还是经济指标，还是经济事件」）。
   * 只认事件自己的类型字段：市场行没有 `eventType` 时写 `—`——**不自造「未分类」、也不留空**。
   * 官方腿只有经济指标，这类行永远是「经济指标」。
   */
  const kindLabel = item.source === 'market'
    ? (item.event.eventType === undefined
      ? '—'
      : text.market.kinds[item.event.eventType] ?? '—')
    : text.market.kinds['economic-indicator']
  // 源没给类型时**不画字形**（`eventType` 为空的行确实存在）：缺一个图标不该让整行渲染崩掉。
  const KindGlyph = kind === undefined ? null : calendarKindGlyphs[kind]
  const important = isHighImportanceCalendarItem(item)
  // The kind and the importance ride in the description so the marks have names: the accessible label
  // and the hover text both say them, rather than leaving the reader to decode two glyphs.
  const importanceNote = important ? ` · ${text.details.importance} ${text.importance.high}` : ''
  // 「已发布却没值」：时刻已过、来源没给实际值，且这是**指标**行。事件型永远不加。
  const missingValue = missingValueLabel !== undefined && status === 'awaiting-data' && kind === 'economic-indicator'
  /**
   * 「市场 · 未验证」只标**没有经过官方口径核对**的行（界面设计 2026-11-27，Chief 批）。
   * 判据是数据自带的 `coverage`，不是日期、不是重要性、不是源名：市场观测行在没有对应标准行时
   * 就落这一档；有标准行的行由投影升成 `available`，自然不带。
   *
   * 行上只放一处、不重复进详情；但必须进 `description`——读屏用户看不见图上的小字，
   * 「这个数没有核过」是他判断能不能用的信息。
   */
  /**
   * **规则日程（四巫日、指数调整）与规则生成的期权到期都不是市场观测**（Chief 2026-12-01）：
   * 它们是我们按规则算出的日期，标「市场 · 未验证」等于把自家规则冒充成未核对的数据商行。
   * 这一档只留给真正的观测行。
   */
  const unverified = item.event.coverage === 'observed-unverified'
    && !isMarketStructureEvent(item.event) && item.event.eventNameKey !== optionsExpirySchedulePolicy.eventKey
  const description = `${time} ${kind === undefined ? '' : `${text.market.kinds[kind]} `}${country ? `${country} ` : ''}${title}${unverified ? ` · ${text.market.owner}` : ''}${missingValue ? ` · ${missingValueLabel}` : ''} · ${text.eventStatus[status]}${importanceNote}`
  // The description is runtime data (time, title, status), not a sentence from the text table, so it
  // goes through `dataText`. The hint is the same line on hover and on focus; the accessible name is
  // that same line — it used to repeat the time, because the template added it a second time.
  //
  // 整行即动作，平台组件表达不了：`Choice` 会把一条已发布的事件变成「可选中项」（语义错），换平台
  // 按钮又会把行内的时间、种类字形、标题一起包成一颗文字按钮——那正是用户否过的样子。所以这里保留
  // 原生 `<button>`：`aria-label` 给名字（同一句也做悬停提示）、原生按钮自带键盘可达、
  // `.mi-economic-calendar__event:hover` 给悬停反馈。用户 2026-11-09 判决：保留，别当漏换的裸按钮。
  //
  // 没有 `onSelect` 时没有动作可做，就**不能**画成按钮：同样的内容用 `div` 渲染，行高与栅格不变，
  // 但不可聚焦、无悬停反馈、无障碍树里也不是控件。
  const shared = {
    className: 'mi-economic-calendar__event',
    'data-market-event': item.source === 'market' ? item.event.eventKey : undefined,
    'data-calendar-row': true,
    'data-importance': important ? 'high' : item.source === 'market' ? item.event.importance : undefined,
    'data-event-status': status
  } as const
  const titleText = missingValue ? `${title} · ${missingValueLabel}` : title
  return <Tooltip dataText={description} resolveText={resolveText}>
    {onSelect === undefined
      ? <div {...shared}>
        <RowContent time={time} kind={kind} important={important} country={country} countryFull={countryFull} title={titleText} KindGlyph={KindGlyph} repeatLabel={repeatLabel} releaseCount={releaseCount} kindLabel={kindLabel} unverified={unverified} unverifiedLabel={text.market.owner} />
      </div>
      : <button {...shared} data-event-key={item.source === 'official' ? item.event.eventKey : undefined}
        type="button" aria-label={description} aria-pressed={selected} onClick={() => onSelect(item)}>
        <RowContent time={time} kind={kind} important={important} country={country} countryFull={countryFull} title={titleText} KindGlyph={KindGlyph} repeatLabel={repeatLabel} releaseCount={releaseCount} kindLabel={kindLabel} unverified={unverified} unverifiedLabel={text.market.owner} />
      </button>}
  </Tooltip>
}

/** 行内内容：按钮态与非交互态必须一模一样，所以只有一份。 */
function RowContent({ time, kind, important, country, countryFull, title, KindGlyph, repeatLabel, releaseCount, kindLabel,
  unverified = false, unverifiedLabel = '' }: {
  time: string; kind: MarketCalendarEvent['eventType'] | undefined; important: boolean
  country: string | undefined
  /** 完整国名（给 title / aria-label）：没有国家时是 undefined，两个属性都不写。 */
  countryFull: string | undefined
  title: string; KindGlyph: LucideIcon | null
  repeatLabel: string | undefined; releaseCount: number | undefined; kindLabel: string
  /** 这一行没有经过官方口径核对（市场观测行）：行尾标一句，读屏名里也念出来。 */
  unverified?: boolean; unverifiedLabel?: string
}) {
  return <>
      <span className="mi-economic-calendar__event-time">{time}</span>
      {/*
        国家是**固定的第二列**（用户 2026-11-16 第二次要求「事件前面要显示国家」）：列宽由
        `--mi-calendar-country-width` 给，这一格**永远渲染**——没有国家时是空串。少了这个元素，
        标题会掉进这一列、整列错位；有了它，有没有国家的事件标题都从同一个 x 开始。

        以前它是标题内的行内片段（当时为了省下窄月格里的宽度），代价是「查不到名字就整格消失」，
        而用户要的正是「事件前面必须显示国家」。所以那一版判断在 2026-11-16 被推翻：宁可少几像素
        标题宽度，也不让国家列时有时无。
      */}
      <span className="mi-economic-calendar__event-country" data-event-country={country ?? undefined}
        {...(countryFull === undefined ? {} : { title: countryFull, 'aria-label': countryFull })}>{country}</span>
      {/* The marks sit inside the title: the kind glyph leads the run so it lines up down the column,
          and the importance dot follows it directly ahead of the name. */}
      <span className="mi-economic-calendar__event-title">
        {KindGlyph === null ? null : <span aria-hidden="true" className="mi-economic-calendar__event-kind" data-event-kind={kind}><KindGlyph size={11} /></span>}
        {important ? <span aria-hidden="true" className="mi-economic-calendar__event-marker" data-importance-marker="high" /> : null}
        {title}
        {repeatLabel === undefined ? null : <em className="mi-economic-calendar__event-repeat" data-release-count={releaseCount}>{repeatLabel}</em>}
        {unverified ? <em className="mi-economic-calendar__event-unverified" data-source-unverified>{unverifiedLabel}</em> : null}
      </span>
      {/* 类别文字在**行尾右侧**：小字、次级色，靠栅格最后那一列对齐——不占行高、只加宽。 */}
      <em className="mi-economic-calendar__event-kindname" data-calendar-kind-label>{kindLabel}</em>
  </>
}
