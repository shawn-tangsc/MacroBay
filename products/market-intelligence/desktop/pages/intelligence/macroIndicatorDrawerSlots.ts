import { createElement } from 'react'

import {
  comparisonTextOf,
  ExpectationChart,
  ExpectationMarketLink,
  expectationChartText,
  mappingRulesTextFrom,
  useDrawerPlotMeasure,
  useExpectationSeries,
  type CalendarDayBackfillEntryInput,
  type EconomicCalendarText as DrawerEconomicCalendarText,
  type ExpectationPoint,
  type ExpectationPoint as DrawerExpectationPoint,
  type MacroIndicatorDrawerSlots,
  type MappingRulesText as DrawerMappingRulesText,
  type OptionsExpiryDayCopy as DrawerOptionsExpiryDayCopy,
  type OptionsExpiryTierCopy as DrawerOptionsExpiryTierCopy
} from '@capabilities/macro-research/ui'

import { MappingRulesPanel } from './MappingRulesPanel'
import type { MappingRulesText } from './MappingRulesDialog'
import {
  CalendarClientsProvider,
  CalendarDayDetailLayers as CapabilityCalendarDayDetailLayers,
  CalendarDayEventList as CapabilityCalendarDayEventList,
  CalendarTextProvider,
  MiniReleaseCalendarWithPush as CapabilityMiniReleaseCalendarWithPush,
  macroEconomicCalendarClient,
  marketCalendarClient,
  mergeCalendarDaySources,
  useCalendarDayBackfillEntry as useCapabilityCalendarDayBackfillEntry,
  useUnmappedMonthObservations as useCapabilityUnmappedMonthObservations,
  type EconomicCalendarText
} from '@capabilities/event-watch/ui'
import { DayStatusRows } from '@capabilities/event-watch/ui'
import { MacroDrawerActions } from './MacroDrawerActions'
import { OxDivisionBlock as ProductOxDivisionBlock } from './OxDivisionBlock'
import { useCalendarDrawerPosition } from '@capabilities/event-watch/ui'
import { resolveProductTextKey, useProductTextKey } from '../../shared/i18n/productTextKey'
import { useAnalysisConclusionSendReadiness } from '@platform/ai/analysis-run/ui/useAnalysisConclusionSendReadiness'
import { productText } from '../../shared/i18n/productText'
import { holidayMarkersCopy } from './cryptoDashboardText'
import { optionsExpiryCopyForDay } from '@capabilities/event-watch/ui'
import {
  optionsExpiryTierCopy,
  type OptionsExpiryDayCopy,
  type OptionsExpiryTierCopy
} from '@capabilities/event-watch/ui'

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
const CalendarDayEventList: MacroIndicatorDrawerSlots['components']['CalendarDayEventList'] = (props) => {
  const resolveText = useProductTextKey()
  return createElement(CalendarTextProvider, {
    resolveText,
    children: createElement(CapabilityCalendarDayEventList, { ...props, text: props.text as EconomicCalendarText })
  })
}

const CalendarDayDetailLayers: MacroIndicatorDrawerSlots['components']['CalendarDayDetailLayers'] = (props) => {
  const resolveText = useProductTextKey()
  return createElement(CalendarClientsProvider, {
    macro: macroEconomicCalendarClient,
    market: marketCalendarClient,
    children: createElement(CalendarTextProvider, {
      resolveText,
      children: createElement(CapabilityCalendarDayDetailLayers, {
        ...props,
        text: props.text as EconomicCalendarText,
        expiryCopy: props.expiryCopy as OptionsExpiryDayCopy | undefined,
        tierCopy: props.tierCopy as OptionsExpiryTierCopy | undefined
      })
    })
  })
}

const MiniReleaseCalendar: MacroIndicatorDrawerSlots['components']['MiniReleaseCalendar'] = (props) => {
  const readiness = useAnalysisConclusionSendReadiness({ open: true })
  return createElement(CapabilityMiniReleaseCalendarWithPush, {
    ...props,
    readiness,
    pushUpcoming: () => macroEconomicCalendarClient.pushUpcomingToPhone()
  })
}

const useUnmappedMonthObservations: MacroIndicatorDrawerSlots['hooks']['useUnmappedMonthObservations'] = (input) =>
  useCapabilityUnmappedMonthObservations({
    ...input,
    read: (month, locale) => marketCalendarClient.queryUnmappedMonth({ month, locale })
  })

const OxDivisionBlock: MacroIndicatorDrawerSlots['components']['OxDivisionBlock'] = (props) =>
  createElement(ProductOxDivisionBlock, { ...props, backfillText: props.backfillText as EconomicCalendarText })

const useCalendarDayBackfillEntry: MacroIndicatorDrawerSlots['hooks']['useCalendarDayBackfillEntry'] = (input: CalendarDayBackfillEntryInput) =>
  useCapabilityCalendarDayBackfillEntry({
    ...input, text: input.text as EconomicCalendarText,
    client: (input as Readonly<{ client?: typeof macroEconomicCalendarClient }>).client ?? macroEconomicCalendarClient
  })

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
