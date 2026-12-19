/**
 * 宏观指标抽屉的**宿主注入面**（W3 第⑥层 ④a，E5b `calendarBlock` slot 先例）。
 *
 * 抽屉本体搬入能力包后不 import 产品：产品日历日组件、预期序列、映射规则、期权到期文案、
 * OxDivision 等仍由产品挂载位提供，经这个对象传入。纯类型，不 import 任何实现。
 *
 * 现阶段（④a）先把**成员闭集与命名**锁死（组件/钩子/服务三组必须齐全），
 * ④b-1 补上产品文案表与解析器（`productText` / `resolveProductTextKey`）及抽屉用到的
 * 四个结构类型别名；④b-2 搬抽屉本体时再逐项收窄为具体签名。产品侧有一个同名的适配对象
 * （挂在产品的页面目录），不属能力包。
 */
import type { PendingReason } from '@capabilities/event-watch/browser'

import type { PolicyPathDistribution } from '../../contracts/policyPath'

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

/** 预期曲线上一个点（产品 `ExpectationChart.tsx` 的 `ExpectationPoint` 同形）。 */
export type ExpectationPoint = Readonly<{ at: string; bp: number; values: PolicyPathDistribution }>

/** 产品文案表里抽屉本体读到的那一支（整张表仍留产品，宿主把整份对象原样传入）。 */
export type MacroIndicatorDrawerProductText = Readonly<Record<'zh-CN' | 'en-US', Readonly<{
  pages: Readonly<{ intelligence: Readonly<{ portal: Readonly<{ calendar: EconomicCalendarText }> }> }>
}>>>

/** 产品点分键解析器（`resolveProductTextKey`）的调用形状。 */
export type MacroIndicatorDrawerResolveProductTextKey = (
  locale: 'zh-CN' | 'en-US',
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string

export const MACRO_INDICATOR_DRAWER_SLOT_COMPONENTS = Object.freeze([
  'ExpectationChart',
  'ExpectationMarketLink',
  'MiniReleaseCalendar',
  'MappingRulesPanel',
  'CalendarDayEventList',
  'CalendarDayDetailLayers',
  'DayStatusRows',
  'OxDivisionBlock'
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
  components: Readonly<Record<MacroIndicatorDrawerComponentName, unknown>>
  hooks: Readonly<Record<MacroIndicatorDrawerHookName, unknown>>
  services: Readonly<Record<MacroIndicatorDrawerServiceName, unknown>>
}>
