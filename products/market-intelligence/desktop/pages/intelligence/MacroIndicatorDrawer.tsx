import type { MarketCalendarMonthRead } from './readMarketCalendarMonth'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { helpTrigger } from '@platform/ui/components/popover'

import { ExpectationChart, type ExpectationPoint } from './ExpectationChart'
import { ExpectationMarketLink } from './ExpectationMarketLink'
import { MiniReleaseCalendar } from './MiniReleaseCalendar'
import { MappingRulesPanel } from './MappingRulesPanel'
import { mappingRulesTextFrom } from './mappingRulesCopy'
import type { MappingRulesText } from './MappingRulesDialog'
import { calendarCountryLabel } from '../../features/macro/economic-calendar/calendarCountryLabel'
import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import { CalendarDayEventList } from '../../features/macro/economic-calendar/CalendarDayEventList'
import { useCalendarDayBackfillEntry } from '../../features/macro/economic-calendar/CalendarDayBackfillEntry'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import type { EconomicCalendarText } from '../../features/macro/economic-calendar/economicCalendarText'
import type { CalendarDayItem } from '../../features/macro/economic-calendar/economicCalendarDayModel'
import { productText } from '../../shared/i18n/productText'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { calendarDisplayDate, calendarDisplayTime } from '../../features/macro/economic-calendar/economicCalendarDayModel'
import { useCalendarDrawerPosition } from './useCalendarDrawerPosition'
import { useDrawerPlotMeasure } from './useDrawerPlotMeasure'
import { useUnmappedMonthObservations } from './useUnmappedMonthObservations'
import { mergeCalendarDaySources } from '../../features/macro/economic-calendar/unmappedCalendarMerge'
import { PolicyPathCard, PolicyPathUnavailable, type PolicyPathCardText } from './PolicyPathCard'
import { policyPathMonth } from './policyPathMonth'
import { comparisonTextOf, expectationChartText, useExpectationSeries } from './useExpectationSeries'
import type { PolicyPathReading } from '../../../service/intelligence/policy-path/policyPathQueryService'
import {
  matchedRelevantConcept, POLICY_PATH_EVENT_RELEVANT_SERIES_IDS
} from '../../../contracts/policyPath'
import type { MacroIndicatorCardFact } from '../../../service/intelligence/macro-calendar/macroIndicatorCardFacts'
import { tierOfMetricKey } from '../../../service/intelligence/macro-calendar/marketCalendarReleaseGroups'
import { Drawer } from '@platform/ui/components/drawer'
import { MacroDrawerActions } from './MacroDrawerActions'
import { createPortal } from 'react-dom'
import { holidayMarkersCopy, macroIndicatorDrawerText, type MacroIndicatorDrawerText } from './macroIndicatorDrawerText'
import { holidayDayStatusCopy } from './holidayDayStatusCopy'
import { optionsExpiryCopyForDay } from './optionsExpiryForDay'
import { optionsExpiryTierCopy, type OptionsExpiryTierCopy } from './optionsExpiryDayCopy'
import { CalendarDayDetailLayers } from './CalendarDayDetailLayers'
import { DayStatusRows } from './DayStatusRows'
import { calendarDayStatusSlot } from '../../features/macro/economic-calendar/dayStatusSlot'
import { resolveProductTextKey } from '../../shared/i18n/productTextKey'
import { OxDivisionBlock } from './OxDivisionBlock'
import { formatShellCompactInstant } from '@platform/ui/time/shellTimeFormat'
import { nextMeasuredSize } from './macroIndicatorDrawerMeasure'
import { IndicatorCards, type IndicatorCardGroup } from './IndicatorCards'
import { MACRO_INDICATOR_GROUPS } from '../../../service/intelligence/macro-calendar/macroIndicatorCardGroups'
// 「一个指标 → 一个码」的只读合成索引：事件短名按概念归一，加变体不用改这里。
import { metricConceptOf } from '../../../service/intelligence/macro-calendar/marketCalendarMetricCatalog'

import './macroIndicatorDrawer.css'

/**
 * 关键指标 · 预期变化。
 *
 * 两条数据的来路不同，这里说清，免得下一个人以为整张抽屉都是装饰：
 * - **利率数学期望曲线与政策利率卡读真数据**：曲线来自同一次读数里的逐点序列（`probability.series`），
 *   政策卡复用宿主已经读到的那一份，抽屉里不再取第二遍。
 * - **迷你日历与右列当日事件也是真数据**：走宿主那一次按月读（与曲线标注同一份），
 *   抽屉里没有示例日程；读不到画错误态、没有事件画空态、正在读画等待态，不回退任何示意数据。
 *
 * 版式逐项照 `2026-11-13-K11-b.html`（1280 抽屉、正文 1248、左列 828 + 右列 403、间距 16）。
 */


export function MacroIndicatorDrawer({ locale, open = true, onClose, openTarget, onConfigure, onRetryPolicy, policyReading, policyText, onOpenPolicyDetail, releaseEvents, cardFacts, cardFactsUnreadable, calendarBlock, now, readCalendarMonth }: Readonly<{
  locale: 'zh-CN' | 'en-US'
  /**
   * 受控开关。宿主**常挂**这个组件、只翻 `open`，关闭动画与「焦点回原位」才跑得完；
   * 条件挂载会让它在关的瞬间被卸载，antd 收不到关闭完成，焦点也就回不去「详情」。
   */
  open?: boolean
  onClose: () => void
  /**
   * 这一次打开要落到哪个月 / 哪条事件。由宿主把**入口自己的位置**递进来：
   * 看板那张日历卡指哪个月、行上的「在日历中打开」指哪条事件。
   *
   * 定位**只随请求序号生效一次**，落法在下面那段 effect 里；缺省就是不动（按「今天」）。
   */
  openTarget?: CalendarDrawerRequest
  /**
   * 曲线与政策利率卡读**同一份读数**：宿主已经读到的那一份，抽屉里不再取第二遍。
   * 读不到时不编数——曲线与卡各自走「读不到」形态。
   */
  policyReading?: PolicyPathReading
  policyText: PolicyPathCardText
  /** 打开政策详情；把手势的触发元素一起递上去，政策抽屉关闭后焦点回到它。 */
  onOpenPolicyDetail?: (trigger: HTMLElement) => void
  /**
   * 曲线窗口内已发生的发布/事件（有名字、有时刻），用来在曲线上标注「这一刻动了多少」。
   *
   * 由宿主从**它已经读到的日历结果**里取；抽屉不为此另发一次日历请求。缺省就是没有标注。
   */
  releaseEvents?: readonly Readonly<{ at: string; label: string; eventNameKey?: string; measureKeys?: readonly string[]; seriesId?: string }>[]
  /**
   * 右列顶部那块「接下来要看的」（用户 2026-11-15 定的顺序：块在上、事件列表在下）。
   * 元素由 layout 用**它自己那份 `cardData`** 构造后注入——抽屉不再读一遍日历。
   */
  calendarBlock?: React.ReactNode
  /**
   * 三张简化卡的取值事实（按 `metric_key` 取，新源优先、缺则旧源）。
   *
   * 缺席且 `cardFactsUnreadable` 为假 = 这一路还没读完：卡上什么都不写，
   * 也不写「未提供」——那是「来源没给」，不是「还没读到」。
   */
  cardFacts?: readonly MacroIndicatorCardFact[]
  /** 读数**没读出来**（IPC 失败/端口没通）：卡写「暂时读不到」，与三态里的「未提供」分开。 */
  cardFactsUnreadable?: boolean
  /**
   * 抽屉的「现在」（规范 UTC 毫秒）。今天、已发布/待发布、以及本月那次读的快照都用它。
   *
   * 缺席才退回 `new Date()`：单挂组件（用例、别的落点）没有宿主时钟。
   */
  now?: string
  /**
   * 这个月的市场事件：**宿主已有的那次按月读**，与曲线标注同一份。
   *
   * 不许在这里另开通道——两处各读一次，格子里有点、右列却没有行。
   */
  readCalendarMonth?: (month: string, asOf: string) => Promise<MarketCalendarMonthRead | null>
  /**
   * 右列的行**没有动作**：日期详情只以抽屉形态出现（用户 2026-11-13 定），而这里还没有接上
   * 「复用同一个详情抽屉」。按红线不画假控件——行渲染成非交互形态，不传 `onSelect`。
   *
   * 翻案条件：产品确认「日详情抽屉保留、且能带日期打开」时，才在同一条通道上打开**同一个**抽屉；
   * 不许为了这个入口新开页面、不许跳日历页。
   */
  /**
   * 读数没读出来时的唯一动作：重读一次，不跳转。
   *
   * **必填**：错误态不带动作出不去（StateView 的 `error.unreadable` 规定要有），而一个点了没反应的
   * 「再试一次」正是要禁的假按钮。宿主必须给出真实的重新读入口。
   */
  onRetryPolicy: () => void
  /** 「配置日历」的去处；宿主给不出落点时按钮禁用，不画假按钮。 */
  onConfigure?: () => void
}>): React.ReactElement {
  const text: MacroIndicatorDrawerText = macroIndicatorDrawerText[locale]
  // 平台 Drawer 与 Popover 都只收键；这张表把本抽屉的键映到产品自己的文案表（查表，不是 key→句子的分支）。
  const drawerKeys: Readonly<Record<string, string>> = {
    'mk.title': text.title,
    'mk.cardWhy': text.missingCurrentWhy,
    'mk.cardWhyAria': text.missingCurrentWhyAria,
    'mk.carousel.prev': text.carousel.prev,
    'mk.carousel.next': text.carousel.next
  }
  const resolveDrawerKey = (key: string): string => drawerKeys[key] ?? ''
  // 复用日历页那套行组件，文案用同一份产品表，不另写一套词汇。
  const calendarText = productText[locale].pages.intelligence.portal.calendar
  /* 休市标记那两句只从产品文案表取（看板那张卡读同一对键）；本文件不放句子。 */
  const holidayMarkers = holidayMarkersCopy(locale)
  const dayListRef = useRef<HTMLDivElement | null>(null)
  // The right column scrolls on its own; the drawer body does not.
  const timeZone = useShellTimeZone()
  /**
   * 「现在」只取一次：宿主给了就用宿主的，没给才在挂载时取。
   *
   * **读操作不许把「每次渲染都变的现在时刻」放进依赖。** 这里踩过一次：`asOf` 每渲染都是新字符串，
   * 按月的读跟着无限重读——用例表现为整文件挂死，真机上表现为反复打接口 + 界面忽明忽暗，
   * 后者比用例挂死更难发现。要么在挂载时取一次，要么按分钟粒度节流。
   */
  const fallbackNow = useMemo(() => new Date().toISOString(), [])
  const nowInstant = now ?? fallbackNow
  const today = calendarDisplayDate(nowInstant, timeZone)
  // N 与列表行尾那颗查询读同一份（取数、判据、渲染都在 CalendarDayBackfillEntry）。
  const backfillEntry = useCalendarDayBackfillEntry({ date: today, text: calendarText,
    resolveText: useProductTextKey(), onOpen: () => { selectDay(today); setDayTab('standard') } })
  // 月份、右列那一天、左缘的详情：都在 `useCalendarDrawerPosition` 里（含入口带定位与关抽屉清场）。
  const { month, releases, selectedDay, dayWasPicked, dayEvents, detailEvent, changeMonth, selectDay, selectEvent, refreshMonth, clear: clearPosition }
    = useCalendarDrawerPosition({
      open,
      ...(openTarget === undefined ? {} : { openTarget }),
      today,
      timeZone,
      asOf: nowInstant,
      locale,
      ...(readCalendarMonth === undefined ? {} : { readCalendarMonth })
    })
  /**
   * 右列两层分组（类型在外、指标组内再分分级）：判据在 `macroIndicatorDrawerModel`，
   * 这里只把文案函数交过去。**tab 的条数也从这一份算**，不另数一遍。
   */
  /** 点开的那一档（档位详情）：`undefined`＝没点开。 */
  const [detailTier, setDetailTier] = useState<OptionsExpiryTierCopy | undefined>(undefined)
  /**
   * 到期相关的时刻一律按**读者的设置时区**渲染：同一个到期日，列表行说 16:00、详情就得说 16:00。
   * 以前这里写死 UTC ——详情「08:00 GMT」、列表「16:00」，同一件事两个时刻（用户 2026-11-26）。
   * 快照时刻同理；存储值仍是 UTC，这里只换显示。
   */
  const formatExpiryInstant = (instant: string): string => formatShellCompactInstant(instant, { timeZone, locale })
  // 判据在 `optionsExpiryForDay` 一处（日键取事件自己的 UTC 日），这里只拿那一行的话与各档行。
  const expiryCopy = optionsExpiryCopyForDay(dayEvents, releases.optionsExpiry,
    (key) => resolveProductTextKey(locale, key), formatExpiryInstant, selectedDay)
  const dayGroupsList = useMemo(() => drawerDayGroups(dayEvents, selectedDay, timeZone, text,
    // 日/周档位行：那天有几档就几行，只有时刻 + 档位名；月/季是事件行，不在这里重复。
    (expiryCopy?.series ?? []).filter((row) => row.tier !== 'monthly' && row.tier !== 'quarterly')),
  [dayEvents, selectedDay, timeZone, text, expiryCopy])
  /**
   * 未映射观测（进不了标准表的那批）：**只在日历里显示**，经渲染专用 IPC 读（契约 §10）。
   * 读不到时 `state: 'unavailable'`——列表据此说「读不到」，不报 0 条。
   */
  const unmappedMonth = useUnmappedMonthObservations({ enabled: open, month, locale })
  /**
   * 两个来源合成一天：排序、去重（服务侧已剔除被标准表接管的行，这里再兜一层）、
   * 计数都在 `mergeCalendarDaySources` 一处判。**规则不写在这里**，接线只换数据。
   */
  const standardDayItems = useMemo(() => dayEvents.map((event) => ({
    source: 'market' as const,
    key: `market:${event.eventKey}`,
    date: selectedDay,
    time: calendarDisplayTime(event.scheduledAt, timeZone),
    event
  })), [dayEvents, selectedDay, timeZone])
  const mergedDay = useMemo(() => mergeCalendarDaySources({
    date: selectedDay, timeZone, standard: standardDayItems, unmapped: unmappedMonth.entries
  }), [selectedDay, timeZone, standardDayItems, unmappedMonth.entries])
  const unmappedGroup = mergedDay.groups.find((group) => group.kind === 'unmapped')
  /** 当天未映射条数（tab 上的数字用它；读不到时**不显示数字**）。 */
  const unmappedCount = unmappedGroup === undefined ? 0 : unmappedGroup.rows.length
  /**
   * 当天的 tab（用户 2026-11-16：两个来源分 tab 看，不混在一列）。
   *
   * **跨日期保持**：读者在找同一类东西，翻到别的日子不该让他重选一遍。
   */
  const [dayTab, setDayTab] = useState<'standard' | 'unmapped'>('standard')
  /** tab 数字 = **这一列列出来的行**（含到期档位行），与组标题同一口径；为何两边都数行数见 `dayGroups`。 */
  const standardCount = useMemo(() => dayGroupsList.reduce((total, group) => total
    + group.items.length, 0), [dayGroupsList])
  /** tab 文案走抽屉自己的那张表（`mkDay.*`），不在这里拼字。 */
  const drawerCopy = (key: string): string => (text.mkDay as unknown as Readonly<Record<string, string>>)[key] ?? key


  const dayTabItems = useMemo(() => [
    { value: 'standard', labelKey: 'tabStandard', labelParams: { count: String(standardCount) } },
    // 读不到时**不带数字**：数量未知写 0 就是把「读不到」画成「没有」。
    unmappedMonth.state === 'unavailable'
      ? { value: 'unmapped', labelKey: 'tabUnmappedUnknown' }
      : { value: 'unmapped', labelKey: 'tabUnmapped', labelParams: { count: String(unmappedCount) } }
  ], [standardCount, unmappedMonth.state, unmappedCount])
  /**
   * 事件目录弹框。**范围 = 本月**（`releases.events`），标题也如实这么写：
   * 全量读口（`queryEvents`）是另一笔，到位之后这里换成那个读口、标题才改回「全部事件」。
   */
  const [catalogOpen, setCatalogOpen] = useState(false)
  /** 事件目录弹框的文案：只建一次，**键 → 文案的真表查找**也在这一份上做。 */
  /** 映射规则弹框的文案：只建一次，键 → 文案的真表查找也在这一份上做（投影在 `mappingRulesCopy`）。 */
  const mappingCopyText = useMemo(() => mappingRulesTextFrom(text.mkDay, calendarText.eventStatus), [text, calendarText])
  /** 图标按钮的读屏名：**真表查找**（键 → 文案），不在解析器里写比较。 */
  const catalogCopy = useMemo<Readonly<Record<string, string>>>(
    () => ({ 'intelligence.calendar.mappingRules.open': text.mkDay.mappingOpenAria }), [text])

  /** 方格计数用：未映射观测按天累计（读者看到的是「今天有几件事」，两个来源都算）。 */
  const unmappedCountByDay = useMemo(() => {
    const counts = new Map<string, number>()
    for (const entry of unmappedMonth.entries) counts.set(entry.scheduledDate, (counts.get(entry.scheduledDate) ?? 0) + 1)
    return counts
  }, [unmappedMonth.entries])
  // 右列按「能不能解释利率路径」筛，与曲线标注同一把尺子（判据来自契约，不在这里另写一份）。
  const dayLayers = useMemo(() => splitDayLayers(dayEvents), [dayEvents])
  /**
   * 日状态槽（界面结论 §3.4）：这天是什么日子，**与今天有几条事件无关**。
   * 判定用日历线的 `calendarDayStatusSlot`（三态 + 当天的标记），这里只把结果拼成一句主句 + 一段 ⓘ。
   *
   * `disabled`（读者自己关了休市源）在这里是 `none`：那是**视图级**一句，已在 mini 日历标题行，
   * 按天再画就是一个月三十条同义话。
   */
  // `releases` 本身就带 `dayNotes` / `dayNotesState`：原样交给判定，三态缺席时不猜。
  const dayStatus = calendarDayStatusSlot(releases, selectedDay)
  const dayStatusCopy = holidayDayStatusCopy(dayStatus, (key) => resolveProductTextKey(locale, key))
  /**
   * 三张卡的分组来自数据层的唯一出处（`MACRO_INDICATOR_GROUPS`）：这里只把键译成文案，
   * 不另写一份分组——设置页也从同一张表派生，两处不会各长各的。
   */
  const cardGroups = useMemo<readonly IndicatorCardGroup[]>(() => MACRO_INDICATOR_GROUPS.map((group) => ({
    id: group.id,
    title: text.cards[group.titleKey].title,
    rows: group.rows.map((row) => ({
      metricKey: row.metricKey,
      label: text.cardRows[row.labelKey],
      kind: row.kind
    }))
  })), [text])

  /**
   * 关外层抽屉时一并清掉内层详情与没落完的定位。
   *
   * 详情是挂到 `document.body` 的整窗浮层，不跟着抽屉卸载：只关外层，它会留在窗口左缘，
   * 下一次打开就顶着一份上一次的详情。定位同理，不能带着去下一次。
   */
  const closeDrawer = (): void => {
    clearPosition()
    onClose()
  }
  // 展开态跟着日期走，不跟着抽屉走。
  // 这一天的事件**全部列出**：不分「核心 / 其他」两层、也不折叠（用户 2026-11-14）。
  // 收起会让读者以为当天只有三条、实际三十多条；事件被藏起来就是没显示。
  // 图的尺寸只认量到的值（量不到就不画）：测量链在 `useDrawerPlotMeasure` 里。
  const { plotWidth, plotHeight, attachPlot, attachHero } = useDrawerPlotMeasure()

  // 序列与事件标注：与看板首页那张图**同一份**推导（`useExpectationSeries`），不各写一遍。
  const series = useExpectationSeries(policyReading, releaseEvents, text)
  const { points, latestBp, delta, truncatedDays, eventMarks } = series
  const policyMonth = policyReading ? policyPathMonth(policyReading.meetingDate, locale) : ''
  // 三种变化句各有各的边界（判据在 `comparisonTextOf` 一处）：有基准按差值说；
  // 没有基准且点数 < 3 说「刚开市」；有历史只是不够 24 小时就**不说**，别自相矛盾。
  const deltaText = comparisonTextOf(series, text)
  // 挂到 body：抽屉是 1280 的右侧浮层，如果落在右栏或某个 overflow 容器里，会被祖先裁掉——
  // 表现正是「点了没反应」。portal 让它以视口为参照，和其它浮层同一层。
  // 平台 `Drawer` 的 modal 档：遮罩、锁焦点、点遮罩关闭、Esc、关闭后焦点回位都是它的能力，
  // 不再在非模态壳上补一套手写的行为。
  return <Drawer
    open={open}
    mode="modal"
    size="full"
    className="mk-drawer"
    /* 正文挂我们自己的类（平台 `bodyClassName`）：容器查询与内距都挂它，不再拿 antd 的
       `.ant-drawer-body` 当锚点——那是平台内部实现，改名就静默失效。
       内距走 `flush`（正文自带 chrome）：这一格本来就要自己排版（flex + min-height + 容器查询）。 */
    bodyClassName="mk-drawer__body"
    contentPadding="flush"
    /* 内层（事件详情）打开时会通过 antd 的 context 推开外层抽屉 180px；这一格是**外层自己的**
       推开距离，设成 0 它才不会往左挪——加在详情上是没用的（那只控制详情的子抽屉）。 */
    push={false}
    titleKey="mk.title" actions={<MacroDrawerActions locale={locale} />}
    resolveText={(key: string) => drawerKeys[key] ?? ''}
    footer={<><span>{text.dataBy}</span> <a className="mk-foot-a" href="https://narwhalapi.com" target="_blank" rel="noreferrer">Narwhal API</a></>}
    onClose={closeDrawer}
  >
    <section className="mk-sec" aria-label={text.title}>
      <div className="mk-col-l">
        <div className="mk-sechead">
          {/* 标题与说明图标是一组：图标永远挨着它解释的那一行标题，不被读数和变化值挤开。
              说明句不挂在正文里——正文只留数字，读法收进这颗 ⓘ 的浮层。 */}
          <div className="mk-sec__title">
            <h2 className="mk-sec__t">{text.rateTitle}</h2>
            {/* 与看板那张同一颗箭头：地址为空就不渲染，不拼 URL（用户 2026-11-27）。 */}
            <ExpectationMarketLink href={policyReading?.probability?.marketUrl} label={text.marketLinkAria} />
            {/* 说明句本体只在 ⓘ 里（正文说明句门禁）：正文那行只剩标题与读数。 */}
            {helpTrigger({ text: text.rateNote })}
          </div>
          {latestBp === undefined
            ? <b className="mk-sec__v mk-sec__v--absent">{text.rateUnreadable}</b>
            : <b className="mk-sec__v">{latestBp.toFixed(1)}<i className="mk-sec__u">{text.rateUnit}</i></b>}
          {latestBp === undefined || deltaText === undefined
            ? null
            : <span className="mk-sec__d" data-flat={delta === undefined || Math.abs(delta) < 0.05 ? 'true' : 'false'}>{deltaText}</span>}
          {truncatedDays === undefined ? null : <span className="mk-sec__note">{text.rateTruncated.replace('{days}', String(truncatedDays))}</span>}
        </div>

        <div className="mk-view">
          <div className="mk-plot" ref={attachPlot}>
            {/* 没量到尺寸（`plotWidth/plotHeight` 为 0）就不画图：占位保留，布局不跳，也不会画到格子外。 */}
            {points.length && plotWidth > 0 && plotHeight > 0
              ? <ExpectationChart points={points} {...(series.following ? { following: series.following } : {})}
                {...(series.currentMeetingDate ? { meetingDates: [series.currentMeetingDate, ...(series.following ? [series.following.meetingDate] : [])] } : {})}
                events={eventMarks} height={plotHeight} width={plotWidth}
                latest={delta === undefined ? {} : { changeBp: delta }}
                text={expectationChartText(text, policyText.shortOutcomes, locale)} />
              : points.length
                // 有数据、只是还没量到格子：什么都不画，容器自己占位。别把它画成「没有数据」。
                ? null
                : policyReading
                  ? <StateView state="empty" reasonCode="nothing-in-window" />
                  : <StateView state="error" reasonCode="unreadable"
                    action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: onRetryPolicy }} />}
          </div>
          {/* 政策利率卡：设计照现有那张「利率路径」卡，数据用宿主已读到的那一份；
              读不到时画既有「读不到」形态，不编数。右边这块占位壳保持 300 宽、随行拉齐。 */}
          <div className="mk-policy-slot" ref={attachHero}>
            {policyReading
              ? <PolicyPathCard reading={policyReading} text={policyText} month={policyMonth} {...(onOpenPolicyDetail ? { onOpen: onOpenPolicyDetail } : {})} />
              : <PolicyPathUnavailable state="unreadable" text={policyText} onRetry={onRetryPolicy} />}
          </div>
        </div>

        <IndicatorCards groups={cardGroups} {...(cardFacts === undefined ? {} : { facts: cardFacts })}
          {...(cardFactsUnreadable === true ? { unreadable: true } : {})}
          text={text} calendarText={calendarText} timeZone={timeZone} now={nowInstant}
          resolveKey={resolveDrawerKey} />
        <MiniReleaseCalendar text={text} month={month} today={today} selectedDay={selectedDay}
          unmappedCountByDay={unmappedCountByDay}
          events={releases.events} timeZone={timeZone} now={nowInstant}
          state={releases.state} refreshing={releases.refreshing}
          {...(releases.dayNotesState === undefined ? {} : { dayNotesState: releases.dayNotesState })}
          {...(releases.dayNotes === undefined ? {} : { dayNotes: releases.dayNotes })}
          {...(releases.optionsExpiry === undefined ? {} : { optionsExpiry: releases.optionsExpiry })}
          expiryScaleUnknown={calendarText.minicalExpiryScale.unavailable}
          cellWords={calendarText.holiday.cell}
          moreCapped={calendarText.minicalMoreCapped}
          holidayMarkersOff={holidayMarkers.off}
          holidayMarkersOffHelp={holidayMarkers.help}
          holidayMarkersUnreadable={holidayMarkers.unreadable}
          holidayMarkersUnreadableHelp={holidayMarkers.unreadableHelp}
          onSelectDay={selectDay}
          onMonthChange={changeMonth} onRefresh={releases.reload}
          onOpenCatalog={() => setCatalogOpen(true)} catalogAriaOf={(key) => catalogCopy[key] ?? key}
          {...(onConfigure === undefined ? {} : { onConfigure })} locale={locale} />
      </div>

      {/* 右列直接复用日历页的当日事件列表（用户 2026-11-13）：三种状态分开，谁也不冒充另一种。 */}
      <div className="mk-col-r" ref={dayListRef}>
        {/* 块在上：同一份 calendarData 渲染出来的节点，抽屉不复制写法、也不再读一次。 */}
        {calendarBlock === undefined ? null : <div data-drawer-calendar-block>{calendarBlock}</div>}
        {backfillEntry.row}
        {/* 「丑牛事业部」：日历卡正下方、同列同宽（用户 2026-12-10，Chief 定宿位）。 */}
        <OxDivisionBlock locale={locale} backfillText={calendarText} />
        {releases.state === 'unavailable'
          ? <StateView state="error" reasonCode="unreadable"
            action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: releases.reload }} />
          : releases.state === 'ready'
            ? <>
              {/* 自动挑到别的日子时要说清是哪一天、为什么——否则读者以为标题里的日期是「今天」。 */}
              {!dayWasPicked && selectedDay !== today
                ? <p className="mk-col-r__note" data-day-not-today>{text.mkDay.notToday}</p> : null}
              {/* 「这一天是什么日子」：纯展示，展示与拼句都在各自的模块里。
                  期权到期那一块不在这里——它挂在下面列表里自己那条事件行上。 */}
              <DayStatusRows {...(dayStatusCopy === undefined ? {} : { status: dayStatusCopy })} />
              <CalendarDayEventList
                label={calendarText.dayEvents.listLabel}
                title={calendarText.dayEvents.title.replace('{date}', selectedDay)}
                // 右上角只放「与利率相关 N 条」；核心为 0 时留白，不写「0 条」。
                {...(dayLayers.core.length === 0 ? {} : {
                  summary: text.mkDay.summary.replace('{related}', String(dayLayers.core.length))
                })}
                groups={dayGroupsList}
                // 休市日通常 0 条事件：那天已有一条日状态主句说明缘由，再补「当日暂无事件」就是同屏两句同义话。
                // `unreadable` 照旧传——它说的是休市表读不到，不解释事件有没有。
                {...(dayEvents.length === 0 && dayStatus.kind !== 'marker'
                  ? { emptyText: calendarText.unifiedDay.empty } : {})}
                marketSources={[]}
                trailingOf={backfillEntry.trailingOf}
                missingValueLabel={text.mkDay.valueMissing} intervalRows={marketStructureRangesOnDay(selectedDay).map((id) => (text.mkDay.intervalRows as Record<string, string>)[id] ?? id)}
                repeatCountLabel={text.mkDay.repeatCount}
                sourceTabs={{
                  value: dayTab,
                  onChange: (value) => setDayTab(value === 'unmapped' ? 'unmapped' : 'standard'),
                  items: dayTabItems,
                  ariaLabelKey: 'tabsAria',
                  resolveText: drawerCopy,
                  unmapped: {
                    observations: unmappedGroup === undefined ? [] : unmappedGroup.rows.flatMap((row) => row.kind === 'unmapped' ? [row.observation] : []),
                    timeZone,
                    aria: text.mkDay.unmappedAria,
                    emptyText: text.mkDay.unmappedEmpty,
                    emptyHelp: helpTrigger({ text: text.mkDay.unmappedEmptyNote.replace('{count}', String(standardCount)) }),
                    unavailableText: text.mkDay.unmappedUnavailable,
                    unavailableHelp: helpTrigger({ text: text.mkDay.unmappedUnavailableNote }),
                    unavailable: unmappedMonth.state === 'unavailable'
                  }
                }}
                text={calendarText}
                statusNow={nowInstant}
                selectedEventKey={undefined}
                selectedMarketKey={detailEvent?.eventKey}
                // 同时只能有一层详情：开事件详情就把档位详情清掉（反之见 `onSelectTier`）。
                onSelect={(item) => { setDetailTier(undefined); selectEvent(item.source === 'market' ? item.event : undefined) }}
                onSelectTier={(item) => {
                  // 两层层详情共用一只抽屉的位置：开档位详情先把事件详情清掉，否则两个
                  // `EventDetailLayer` 能同时开着（后开的盖住前一个，点哪个都关不干净）。
                  selectEvent(undefined)
                  setDetailTier(expiryCopy === undefined ? undefined
                    : optionsExpiryTierCopy(expiryCopy, item.tier, (key) => resolveProductTextKey(locale, key),
                      formatExpiryInstant))
                }}              />
            </>
            : <LoadingState label={calendarText.unifiedDay.loading} minHeight={160} />}
      </div>
      {/* 事件详情 / 到期某一档的详情：同一只抽屉、同一层，机制在 `CalendarDayDetailLayers`。 */}
      <CalendarDayDetailLayers event={detailEvent} expiryCopy={expiryCopy} tierCopy={detailTier}
        sources={releases.sources} text={calendarText} onValueChanged={refreshMonth}
        onCloseEvent={() => selectEvent(undefined)} onCloseTier={() => setDetailTier(undefined)}
        returnFocusToTier={(tier) => dayListRef.current
          ?.querySelector<HTMLElement>(`[data-calendar-tier="${tier}"]`) ?? null} />
    </section>
    <MappingRulesPanel open={catalogOpen} onClose={() => setCatalogOpen(false)} text={mappingCopyText} />
  </Drawer>
}

// 纯函数与卡片文案分别搬进两个聚焦模块（这里只留组件本体）；对外仍从本文件转出，
// 现有调用点与用例一行不用改。
import { nextReleaseOf, defaultDayFor, drawerDayGroups, dayTierOf, splitDayLayers, marketStructureRangesOnDay, type CalendarDrawerRequest, type DayTier, type DayLayers } from './macroIndicatorDrawerModel'
import {
  cardValueClass, cardSourceLabel, previousText, CardWhy, consensusText,
  cardValueText, cardChangeText, cardStateText, formatCardNumber, formatCardPeriod
} from './macroIndicatorCardCopy'

export {
  nextReleaseOf, defaultDayFor, dayGroups, dayTierOf, splitDayLayers,
  type CalendarDrawerRequest, type DayTier, type DayLayers
} from './macroIndicatorDrawerModel'
export {
  cardValueClass, cardSourceLabel, previousText, CardWhy, consensusText,
  cardValueText, cardChangeText, cardStateText, formatCardNumber, formatCardPeriod
} from './macroIndicatorCardCopy'
