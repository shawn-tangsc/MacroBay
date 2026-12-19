/**
 * 宏观指标抽屉的**宿主注入面**（W3 第⑥层 ④a，E5b `calendarBlock` slot 先例）。
 *
 * 抽屉本体搬入能力包后不 import 产品：产品日历日组件、预期序列、映射规则、期权到期文案、
 * OxDivision 等仍由产品挂载位提供，经这个对象传入。纯类型，不 import 任何实现。
 *
 * 现阶段（④a）先把**成员闭集与命名**锁死（组件/钩子/服务三组必须齐全），
 * ④b 搬抽屉本体时再逐项收窄为具体签名；产品侧有一个同名的适配对象（挂在产品的页面目录），
 * 不属能力包。
 */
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
  'optionsExpiryTierCopy'
] as const)

export type MacroIndicatorDrawerComponentName = (typeof MACRO_INDICATOR_DRAWER_SLOT_COMPONENTS)[number]
export type MacroIndicatorDrawerHookName = (typeof MACRO_INDICATOR_DRAWER_SLOT_HOOKS)[number]
export type MacroIndicatorDrawerServiceName = (typeof MACRO_INDICATOR_DRAWER_SLOT_SERVICES)[number]

export type MacroIndicatorDrawerSlots = Readonly<{
  components: Readonly<Record<MacroIndicatorDrawerComponentName, unknown>>
  hooks: Readonly<Record<MacroIndicatorDrawerHookName, unknown>>
  services: Readonly<Record<MacroIndicatorDrawerServiceName, unknown>>
}>
