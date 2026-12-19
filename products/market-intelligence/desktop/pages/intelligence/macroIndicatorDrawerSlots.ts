import { createElement } from 'react'

import type {
  CalendarDayBackfillEntryInput,
  EconomicCalendarText as DrawerEconomicCalendarText,
  ExpectationPoint as DrawerExpectationPoint,
  MacroIndicatorDrawerSlots,
  MappingRulesText as DrawerMappingRulesText,
  OptionsExpiryDayCopy as DrawerOptionsExpiryDayCopy,
  OptionsExpiryTierCopy as DrawerOptionsExpiryTierCopy
} from '@capabilities/macro-research/ui'

import { ExpectationChart, type ExpectationPoint } from './ExpectationChart'
import { ExpectationMarketLink } from './ExpectationMarketLink'
import { MiniReleaseCalendar } from './calendarMinicalWithPush'
import { MappingRulesPanel } from './MappingRulesPanel'
import type { MappingRulesText } from './MappingRulesDialog'
import { CalendarDayEventList as ProductCalendarDayEventList } from '../../features/macro/economic-calendar/CalendarDayEventList'
import type { EconomicCalendarText } from '../../features/macro/economic-calendar/economicCalendarText'
import { CalendarDayDetailLayers as ProductCalendarDayDetailLayers } from './CalendarDayDetailLayers'
import { DayStatusRows } from './DayStatusRows'
import { MacroDrawerActions } from './MacroDrawerActions'
import { OxDivisionBlock as ProductOxDivisionBlock } from './OxDivisionBlock'
import { useCalendarDrawerPosition } from './useCalendarDrawerPosition'
import { useDrawerPlotMeasure } from './useDrawerPlotMeasure'
import { useUnmappedMonthObservations } from './useUnmappedMonthObservations'
import { useCalendarDayBackfillEntry as useProductCalendarDayBackfillEntry } from '../../features/macro/economic-calendar/CalendarDayBackfillEntry'
import { comparisonTextOf, expectationChartText, useExpectationSeries } from './useExpectationSeries'
import { resolveProductTextKey, useProductTextKey } from '../../shared/i18n/productTextKey'
import { productText } from '../../shared/i18n/productText'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import { mergeCalendarDaySources } from '../../features/macro/economic-calendar/unmappedCalendarMerge'
import { mappingRulesTextFrom } from './mappingRulesCopy'
import { holidayMarkersCopy } from './macroIndicatorDrawerText'
import { optionsExpiryCopyForDay } from './optionsExpiryForDay'
import {
  optionsExpiryTierCopy,
  type OptionsExpiryDayCopy,
  type OptionsExpiryTierCopy
} from './optionsExpiryDayCopy'

/**
 * 编译期核对（W3 第⑥层 ④b-1/④b-2）：产品侧的原类型必须与能力包注入面的结构别名一致
 * （日历文案那份只要求产品整表能喂进能力包用到的子集）。哪边多了必填字段或改了字段形状，
 * 这里先红，不等到抽屉搬包时才发现。
 */
type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type AssertTrue<T extends true> = T
export type MacroIndicatorDrawerSlotTypeConformance = [
  AssertTrue<[EconomicCalendarText] extends [DrawerEconomicCalendarText] ? true : false>,
  AssertTrue<Mutual<MappingRulesText, DrawerMappingRulesText>>,
  AssertTrue<Mutual<OptionsExpiryTierCopy, DrawerOptionsExpiryTierCopy>>,
  AssertTrue<Mutual<OptionsExpiryDayCopy, DrawerOptionsExpiryDayCopy>>,
  AssertTrue<Mutual<ExpectationPoint, DrawerExpectationPoint>>
]

/**
 * 产品组件 / hook 的适配壳：它们收产品自己的整张日历文案，能力包只声明用到的子集。
 * 运行时传进来的就是产品 `productText` 里那一份对象，这里只把类型收窄回产品类型；
 * 行为、DOM 与 props 一项不改（零可见变化）。
 */
const CalendarDayEventList: MacroIndicatorDrawerSlots['components']['CalendarDayEventList'] = (props) =>
  createElement(ProductCalendarDayEventList, { ...props, text: props.text as EconomicCalendarText })

const CalendarDayDetailLayers: MacroIndicatorDrawerSlots['components']['CalendarDayDetailLayers'] = (props) =>
  createElement(ProductCalendarDayDetailLayers, {
    ...props,
    text: props.text as EconomicCalendarText,
    expiryCopy: props.expiryCopy as OptionsExpiryDayCopy | undefined,
    tierCopy: props.tierCopy as OptionsExpiryTierCopy | undefined
  })

const OxDivisionBlock: MacroIndicatorDrawerSlots['components']['OxDivisionBlock'] = (props) =>
  createElement(ProductOxDivisionBlock, { ...props, backfillText: props.backfillText as EconomicCalendarText })

const useCalendarDayBackfillEntry: MacroIndicatorDrawerSlots['hooks']['useCalendarDayBackfillEntry'] = (input: CalendarDayBackfillEntryInput) =>
  useProductCalendarDayBackfillEntry({ ...input, text: input.text as EconomicCalendarText })

/**
 * 宏观指标抽屉的**产品侧适配对象**（W3 第⑥层 ④a/④b-1/④b-2）：按能力包 `MacroIndicatorDrawerSlots`
 * 的成员闭集把产品现有的组件/hook/服务/文案收拢在一处，由产品挂载位作为 `slots` 传入。
 */
export const macroIndicatorDrawerSlots: MacroIndicatorDrawerSlots = Object.freeze({
  components: Object.freeze({
    ExpectationChart, ExpectationMarketLink, MiniReleaseCalendar, MappingRulesPanel,
    CalendarDayEventList, CalendarDayDetailLayers, DayStatusRows, OxDivisionBlock, MacroDrawerActions
  }),
  hooks: Object.freeze({
    useCalendarDrawerPosition, useDrawerPlotMeasure, useUnmappedMonthObservations,
    useCalendarDayBackfillEntry, useExpectationSeries, useProductTextKey
  }),
  services: Object.freeze({
    macroEconomicCalendarClient, mergeCalendarDaySources, comparisonTextOf, expectationChartText,
    mappingRulesTextFrom, holidayMarkersCopy, optionsExpiryCopyForDay, optionsExpiryTierCopy,
    productText, resolveProductTextKey
  })
})
