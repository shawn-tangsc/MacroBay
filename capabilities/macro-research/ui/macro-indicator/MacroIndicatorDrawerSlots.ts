/**
 * 宏观指标抽屉的**宿主注入面**（W3 第⑥层 ④a，E5b `calendarBlock` slot 先例）。
 *
 * 抽屉本体在能力包，不 import 产品：产品日历日组件、预期序列、映射规则、期权到期文案、
 * OxDivision 等仍由产品挂载位提供，经这个对象传入。纯类型，不 import 任何实现。
 *
 * ④a 锁成员闭集；④b-1 补 productText/解析器与四个结构别名；④b-2 收窄为具体签名
 * （抽屉本体搬入包内，挂载位传产品适配对象）。
 */
import type { ComponentProps, ComponentType, ReactNode, RefObject } from 'react'

import type { ChoiceItem } from '@platform/ui/components/choice/choiceItem'
import type {
  MacroIndicatorCardFact, MarketCalendarDayNote, MarketCalendarEvent, MarketCalendarOptionsExpiry,
  MarketCalendarSource, PendingReason, UnmappedCalendarObservation
} from '@capabilities/event-watch/browser'
import type {
  CalendarDayItem, HolidayDayStatusCopy, MarketCalendarDayNotesState, MarketCalendarMonthRead,
  MiniReleaseCalendar as EventWatchMiniReleaseCalendar
} from '@capabilities/event-watch/ui'

import type { PolicyPathDistribution, PolicyPathExpectationEvent, PolicyPathOutcome } from '../../contracts/policyPath'
import type { PolicyPathReading } from '../../policy-path/policyPathQueryService'
import type { CalendarDrawerRequest } from './macroIndicatorDrawerModel'
import type { MacroIndicatorDrawerText } from './macroIndicatorDrawerText'

export type MacroIndicatorDrawerLocale = 'zh-CN' | 'en-US'

/**
 * 产品日历文案（`productText[locale].pages.intelligence.portal.calendar`）里抽屉本体直接读到的
 * 字段。产品那份整表仍在产品侧（S9 才搬），宿主把整份对象原样传进来，结构兼容；这里只声明
 * 能力包用到的部分，不复制整张文案表。
 */
export type EconomicCalendarText = Readonly<{
  market: Readonly<{ source: string }>
  eventStatus: Readonly<Record<string, string>>
  dayEvents: Readonly<{ title: string; listLabel: string }>
  unifiedDay: Readonly<{ empty: string; loading: string }>
  holiday: Readonly<{ cell: Readonly<Record<'closed' | 'earlyClose' | 'lateOpen' | 'holidayOpen', string>> }>
  minicalMoreCapped: string
  minicalExpiryScale: Readonly<{ unavailable: string }>
}>

/**
 * 映射规则弹框的文案。与产品 `MappingRulesDialog.tsx` 的 `MappingRulesText` 同形——
 * 弹框本身仍留产品（经 slot 注入），这里只为能力包侧的签名提供类型。
 */
export type MappingRulesText = Readonly<{
  title: string
  filter: string
  tabCodes: string
  tabUnmapped: string
  tabsAria: string
  unavailable: string
  codeColumns: Readonly<Record<'code' | 'country' | 'name' | 'tier' | 'measure' | 'official' | 'status' | 'sourceIds' | 'dataVolume', string>>
  countryFilter: string
  countryNote: string
  codeStatus: Readonly<Record<'active' | 'not-built' | 'pending' | 'retired', string>>
  officialOpen: string
  officialPending: string
  officialPendingReasons: Readonly<Record<PendingReason, string>>
  officialNone: string
  codeEmpty: string
  unmappedColumns: Readonly<Record<'sourceId' | 'country' | 'rows' | 'sample' | 'firstSeen' | 'providers' | 'reason', string>>
  unmappedReasons: Readonly<Record<string, string>>
  reasonFilter: string
  reasonAll: string
  tierStars: Readonly<Record<'1' | '2' | '3' | 'other', string>>
  tierAria: Readonly<Record<'1' | '2' | '3' | 'other', string>>
  tierFilterMulti: string
  countryFilterMulti: string
  officialFilterMulti: string
  officialStates: Readonly<Record<'checked' | 'pending' | 'none', string>>
  unmappedEmpty: string
  onlyWithData: string
  exportLabel: string
  resolveCopy: (key: string) => string
  sheetCodes: string
  sheetUnmapped: string
  tabEvents: string
  eventColumns: Readonly<Record<'time' | 'country' | 'title' | 'provider' | 'status', string>>
  eventsEmpty: string
  eventTitleMissing: string
  sheetEvents: string
  tierNames: Readonly<Record<'1' | '2' | '3' | 'other', string>>
  exportNameZh: string
  exportNameEn: string
  statusUnknown: string
  eventStatus: Readonly<Record<string, string>>
}>

/** 期权到期某一档的详情文案（产品 `optionsExpiryDayCopy.ts` 的 `OptionsExpiryTierCopy` 同形）。 */
export type OptionsExpiryVenueCurrency = 'BTC' | 'ETH'

export type OptionsExpiryTierLeg = Readonly<{ symbol: 'BTC' | 'ETH'; amount: string; share?: string }>

export type OptionsExpiryTierCopy = Readonly<{
  tier: string
  label: string
  title: string
  expiresAt: string
  at: string
  helpLines: readonly string[]
  venueOpen: string
  venueOpenAria: string
  dayCurrencies: readonly OptionsExpiryVenueCurrency[]
}> & (
  | Readonly<{ state: 'available'; amount: string; legs: readonly OptionsExpiryTierLeg[] }>
  | Readonly<{ state: 'missing-underlying-price'; word: string }>
)

export type OptionsExpiryLeg = Readonly<{ symbol: 'BTC' | 'ETH'; amount?: string; share?: string; word?: string }>

export type OptionsExpirySeriesRow = Readonly<{ tier: string; label: string; at: string }> & (
  | Readonly<{ state: 'available'; amount: string; btc: OptionsExpiryTierLeg; eth: OptionsExpiryTierLeg }>
  | Readonly<{ state: 'missing-underlying-price'; word: string }>
)

/** 当天期权到期那一块的文案（产品 `optionsExpiryDayCopy.ts` 的 `OptionsExpiryDayCopy` 同形）。 */
export type OptionsExpiryDayCopy = Readonly<{
  state: MarketCalendarOptionsExpiry['state']
  label: string
  legs?: readonly OptionsExpiryLeg[]
  word?: string
  series?: readonly OptionsExpirySeriesRow[]
  helpLines: readonly string[]
  venueOpen: string
  venueOpenAria: string
}>

/** 预期曲线上一个点（产品 `ExpectationChart.tsx` 的 `ExpectationPoint` 同形）。 */
export type ExpectationPoint = Readonly<{ at: string; bp: number; values: PolicyPathDistribution }>

/** 曲线上的事件标注（与契约 `expectationEventMoves` 同一形状）。 */
export type ExpectationEvent = PolicyPathExpectationEvent

/** 预期曲线的全部文案（产品 `ExpectationChart.tsx` 的 `ExpectationChartText` 同形）。 */
export type ExpectationChartText = Readonly<{
  aria: string
  outcomes: Readonly<Record<PolicyPathOutcome, string>>
  expectation: string
  vsYesterday: string
  flat: string
  noHistory: string
  legendCurrent: string
  legendFollowing: string
  seriesNote: string
  seriesNoteNarrow: string
  seriesGapNote?: string
  seriesGapNoteNarrow?: string
  justOpened: string
  notComparable: string
}>

/** 产品文案表里抽屉本体读到的那一支（整张表仍留产品，宿主把整份对象原样传入）。 */
export type MacroIndicatorDrawerProductText = Readonly<Record<MacroIndicatorDrawerLocale, Readonly<{
  pages: Readonly<{ intelligence: Readonly<{ portal: Readonly<{ calendar: EconomicCalendarText }> }> }>
}>>>

/** 产品点分键解析器（`resolveProductTextKey`）的调用形状。 */
export type MacroIndicatorDrawerResolveProductTextKey = (
  locale: MacroIndicatorDrawerLocale,
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string

export type ProductTextKeyResolver = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** 组合两个来源后的当天结果（产品 `unmappedCalendarMerge.ts` 的同形类型）。 */
export type MergedCalendarRow =
  | Readonly<{ kind: 'standard'; key: string; time: string | undefined; item: CalendarDayItem }>
  | Readonly<{ kind: 'unmapped'; key: string; time: string | undefined; observation: UnmappedCalendarObservation }>

export type MergedCalendarGroup =
  | Readonly<{ kind: 'event-type'; eventType: 'economic-indicator' | 'financial-event' | 'central-bank-activity'; rows: readonly MergedCalendarRow[] }>
  | Readonly<{ kind: 'unmapped'; rows: readonly MergedCalendarRow[] }>

export type CalendarDayMerge = Readonly<{
  rows: readonly MergedCalendarRow[]
  groups: readonly MergedCalendarGroup[]
  counts: Readonly<{ standard: number; unmapped: number; total: number }>
}>

export type MergeCalendarDaySourcesInput = Readonly<{
  date: string
  timeZone: string
  standard: readonly CalendarDayItem[]
  unmapped: readonly UnmappedCalendarObservation[]
}>

/** 一个月的日历读数（产品 `useCalendarMonthReleases.ts` 的同形类型）。 */
export type CalendarMonthReleases = Readonly<{
  state: 'idle' | 'loading' | 'ready' | 'unavailable'
  events: readonly MarketCalendarEvent[]
  sources: readonly MarketCalendarSource[]
  readMonth?: string
  dayNotesState?: MarketCalendarDayNotesState
  dayNotes?: readonly MarketCalendarDayNote[]
  optionsExpiry?: readonly MarketCalendarOptionsExpiry[]
  refreshing: boolean
  reload: () => void
  refresh: () => void
}>

/** 抽屉「看到哪」状态机的返回（产品 `useCalendarDrawerPosition.ts` 的同形类型）。 */
export type CalendarDrawerPosition = Readonly<{
  month: string
  releases: CalendarMonthReleases
  selectedDay: string
  dayWasPicked: boolean
  dayEvents: readonly MarketCalendarEvent[]
  detailEvent: MarketCalendarEvent | undefined
  changeMonth: (month: string) => void
  selectDay: (day: string) => void
  selectEvent: (event: MarketCalendarEvent | undefined) => void
  refreshMonth: () => void
  clear: () => void
}>

export type CalendarDrawerPositionInput = Readonly<{
  open: boolean
  openTarget?: CalendarDrawerRequest
  today: string
  timeZone: string
  asOf: string
  locale: MacroIndicatorDrawerLocale
  readCalendarMonth?: (month: string, asOf: string, options?: { retry?: boolean }) => Promise<MarketCalendarMonthRead | null>
}>

export type DrawerPlotMeasure = Readonly<{
  plotWidth: number
  plotHeight: number
  attachPlot: (node: HTMLDivElement | null) => void
  attachHero: (node: HTMLDivElement | null) => void
}>

export type UnmappedMonthObservationsInput = Readonly<{
  enabled: boolean
  month: string
  locale: MacroIndicatorDrawerLocale
}>

export type UnmappedMonthObservations = Readonly<{
  state: 'idle' | 'loading' | 'ready' | 'unavailable'
  entries: readonly UnmappedCalendarObservation[]
  undated: number
  superseded: number
  reload: () => void
}>

export type CalendarDayBackfillEntryInput = Readonly<{
  date: string
  onOpen: () => void
  text: EconomicCalendarText
  resolveText: (key: string, params?: Record<string, string | number>) => string
}>

export type CalendarDayBackfillEntry = Readonly<{
  row: ReactNode
  trailingOf: (item: CalendarDayItem) => ReactNode
}>

export type ExpectationSeriesEvent = Readonly<{
  at: string; label: string; eventNameKey?: string; measureKeys?: readonly string[]; seriesId?: string
}>

export type ExpectationMeetingSeries = Readonly<{
  meetingDate: string
  points: readonly ExpectationPoint[]
}>

export type ExpectationSeries = Readonly<{
  points: readonly ExpectationPoint[]
  currentMeetingDate?: string
  following?: ExpectationMeetingSeries
  latestBp?: number
  delta?: number
  truncatedDays?: number
  eventMarks: readonly ExpectationEvent[]
}>

// ——— 组件槽位的 props（产品组件经挂载位适配后传入） ———

export type ExpectationChartProps = Readonly<{
  points: readonly ExpectationPoint[]
  following?: Readonly<{ meetingDate: string; points: readonly ExpectationPoint[] }>
  meetingDates?: readonly string[]
  events: readonly ExpectationEvent[]
  height: number
  width: number
  text: ExpectationChartText
  latest?: Readonly<{ changeBp?: number }>
}>

export type ExpectationMarketLinkProps = Readonly<{ href?: string; label: string }>

export type MiniReleaseCalendarProps = Readonly<{
  locale: MacroIndicatorDrawerLocale
  text: MacroIndicatorDrawerText
}> & Omit<ComponentProps<typeof EventWatchMiniReleaseCalendar>, 'text' | 'push'>

export type MappingRulesPanelProps = Readonly<{ open: boolean; onClose: () => void; text: MappingRulesText }>

export type CalendarDayEventListGroup = Readonly<{
  key?: string
  collapsedByDefault?: boolean
  eventType?: 'economic-indicator' | 'financial-event' | 'central-bank-activity'
  title?: string
  items: readonly CalendarDayItem[]
  subgroups?: readonly Readonly<{ title: string; items: readonly CalendarDayItem[] }>[]
}>

export type CalendarDayEventListSourceTabs = Readonly<{
  value: string
  onChange: (value: string) => void
  items: readonly ChoiceItem[]
  ariaLabelKey: string
  resolveText: (key: string) => string
  unmapped: Readonly<{
    observations: readonly UnmappedCalendarObservation[]
    timeZone: string
    aria: string
    emptyText: string
    emptyHelp?: ReactNode
    unavailableText: string
    unavailableHelp?: ReactNode
    unavailable: boolean
  }>
}>

export type CalendarDayEventListProps = Readonly<{
  label: string
  listRef?: RefObject<HTMLElement | null>
  title: string
  summary?: string
  groups: readonly CalendarDayEventListGroup[]
  emptyText?: string
  hideGroupHeadings?: boolean
  missingValueLabel?: string
  intervalRows?: readonly string[]
  trailingOf?: (item: CalendarDayItem) => ReactNode
  repeatCountLabel?: string
  marketSources: readonly MarketCalendarSource[]
  text: EconomicCalendarText
  statusNow: string
  selectedEventKey: string | undefined
  selectedMarketKey: string | undefined
  onSelect?: (item: CalendarDayItem) => void
  onSelectTier?: (item: Extract<CalendarDayItem, { source: 'option-expiry' }>) => void
  sourceTabs?: CalendarDayEventListSourceTabs
}>

export type CalendarDayDetailLayersProps = Readonly<{
  event?: MarketCalendarEvent | undefined
  expiryCopy?: OptionsExpiryDayCopy | undefined
  tierCopy?: OptionsExpiryTierCopy | undefined
  sources: readonly MarketCalendarSource[]
  text: EconomicCalendarText
  onCloseEvent: () => void
  onCloseTier: () => void
  returnFocusToTier: (tier: string) => HTMLElement | null
  onValueChanged?: () => void
}>

export type DayStatusRowsProps = Readonly<{ status?: HolidayDayStatusCopy }>

/** 抽屉右上角两个动作的宿主接线壳（产品把 IPC 客户端注入包内组件）。 */
export type MacroDrawerActionsProps = Readonly<{ locale: MacroIndicatorDrawerLocale }>

export type OxDivisionBlockProps = Readonly<{
  locale: MacroIndicatorDrawerLocale
  backfillText: EconomicCalendarText
}>

// ——— 成员闭集（数组与命名保持 ④a 的约定；接口本身已收窄为具体签名） ———

export const MACRO_INDICATOR_DRAWER_SLOT_COMPONENTS = Object.freeze([
  'ExpectationChart',
  'ExpectationMarketLink',
  'MiniReleaseCalendar',
  'MappingRulesPanel',
  'CalendarDayEventList',
  'CalendarDayDetailLayers',
  'DayStatusRows',
  'OxDivisionBlock',
  'MacroDrawerActions'
] as const)

export const MACRO_INDICATOR_DRAWER_SLOT_HOOKS = Object.freeze([
  'useCalendarDrawerPosition',
  'useDrawerPlotMeasure',
  'useUnmappedMonthObservations',
  'useCalendarDayBackfillEntry',
  'useExpectationSeries',
  'useProductTextKey'
] as const)

export const MACRO_INDICATOR_DRAWER_SLOT_SERVICES = Object.freeze([
  'macroEconomicCalendarClient',
  'mergeCalendarDaySources',
  'comparisonTextOf',
  'expectationChartText',
  'mappingRulesTextFrom',
  'holidayMarkersCopy',
  'optionsExpiryCopyForDay',
  'optionsExpiryTierCopy',
  'productText',
  'resolveProductTextKey'
] as const)

export type MacroIndicatorDrawerComponentName = (typeof MACRO_INDICATOR_DRAWER_SLOT_COMPONENTS)[number]
export type MacroIndicatorDrawerHookName = (typeof MACRO_INDICATOR_DRAWER_SLOT_HOOKS)[number]
export type MacroIndicatorDrawerServiceName = (typeof MACRO_INDICATOR_DRAWER_SLOT_SERVICES)[number]

export type MacroIndicatorDrawerSlots = Readonly<{
  components: Readonly<{
    ExpectationChart: ComponentType<ExpectationChartProps>
    ExpectationMarketLink: ComponentType<ExpectationMarketLinkProps>
    MiniReleaseCalendar: ComponentType<MiniReleaseCalendarProps>
    MappingRulesPanel: ComponentType<MappingRulesPanelProps>
    CalendarDayEventList: ComponentType<CalendarDayEventListProps>
    CalendarDayDetailLayers: ComponentType<CalendarDayDetailLayersProps>
    DayStatusRows: ComponentType<DayStatusRowsProps>
    OxDivisionBlock: ComponentType<OxDivisionBlockProps>
    MacroDrawerActions: ComponentType<MacroDrawerActionsProps>
  }>
  hooks: Readonly<{
    useCalendarDrawerPosition: (input: CalendarDrawerPositionInput) => CalendarDrawerPosition
    useDrawerPlotMeasure: () => DrawerPlotMeasure
    useUnmappedMonthObservations: (input: UnmappedMonthObservationsInput) => UnmappedMonthObservations
    useCalendarDayBackfillEntry: (input: CalendarDayBackfillEntryInput) => CalendarDayBackfillEntry
    useExpectationSeries: (
      policyReading: PolicyPathReading | undefined,
      releaseEvents: readonly ExpectationSeriesEvent[] | undefined,
      text: MacroIndicatorDrawerText
    ) => ExpectationSeries
    useProductTextKey: () => ProductTextKeyResolver
  }>
  services: Readonly<{
    macroEconomicCalendarClient: unknown
    mergeCalendarDaySources: (input: MergeCalendarDaySourcesInput) => CalendarDayMerge
    comparisonTextOf: (
      series: Readonly<{ points: readonly ExpectationPoint[]; delta?: number }>,
      text: MacroIndicatorDrawerText
    ) => string | undefined
    expectationChartText: (
      text: MacroIndicatorDrawerText,
      shortOutcomes: Readonly<Record<PolicyPathOutcome, string>>,
      locale: MacroIndicatorDrawerLocale
    ) => ExpectationChartText
    mappingRulesTextFrom: (
      mk: MacroIndicatorDrawerText['mkDay'], eventStatus: Readonly<Record<string, string>>
    ) => MappingRulesText
    holidayMarkersCopy: (locale: MacroIndicatorDrawerLocale) => Readonly<{
      off: string; help: string; unreadable: string; unreadableHelp: string
    }>
    optionsExpiryCopyForDay: (
      dayEvents: readonly Readonly<{ eventNameKey?: string; scheduledAt: string }>[],
      optionsExpiry: readonly MarketCalendarOptionsExpiry[] | undefined,
      resolveKey: (key: string) => string,
      formatInstant: (instant: string) => string,
      selectedDay?: string
    ) => OptionsExpiryDayCopy | undefined
    optionsExpiryTierCopy: (
      day: OptionsExpiryDayCopy,
      tier: string,
      resolveKey: (key: string) => string,
      formatInstant: (instant: string) => string
    ) => OptionsExpiryTierCopy | undefined
    productText: MacroIndicatorDrawerProductText
    resolveProductTextKey: MacroIndicatorDrawerResolveProductTextKey
  }>
}>

/** 抽屉本体用到的产品事实（与 `IndicatorCards` 一致，经 event-watch 公开类型）。 */
export type MacroIndicatorDrawerCardFact = MacroIndicatorCardFact
