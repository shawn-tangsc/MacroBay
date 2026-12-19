import type { MacroIndicatorDrawerSlots } from '@capabilities/macro-research/ui'

import { ExpectationChart } from './ExpectationChart'
import { ExpectationMarketLink } from './ExpectationMarketLink'
import { MiniReleaseCalendar } from './calendarMinicalWithPush'
import { MappingRulesPanel } from './MappingRulesPanel'
import { CalendarDayEventList } from '../../features/macro/economic-calendar/CalendarDayEventList'
import { CalendarDayDetailLayers } from './CalendarDayDetailLayers'
import { DayStatusRows } from './DayStatusRows'
import { OxDivisionBlock } from './OxDivisionBlock'
import { useCalendarDrawerPosition } from './useCalendarDrawerPosition'
import { useDrawerPlotMeasure } from './useDrawerPlotMeasure'
import { useUnmappedMonthObservations } from './useUnmappedMonthObservations'
import { useCalendarDayBackfillEntry } from '../../features/macro/economic-calendar/CalendarDayBackfillEntry'
import { comparisonTextOf, expectationChartText, useExpectationSeries } from './useExpectationSeries'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import { mergeCalendarDaySources } from '../../features/macro/economic-calendar/unmappedCalendarMerge'
import { mappingRulesTextFrom } from './mappingRulesCopy'
import { holidayMarkersCopy } from './macroIndicatorDrawerText'
import { optionsExpiryCopyForDay } from './optionsExpiryForDay'
import { optionsExpiryTierCopy } from './optionsExpiryDayCopy'

/**
 * 宏观指标抽屉的**产品侧适配对象**（W3 第⑥层 ④a）：按能力包 `MacroIndicatorDrawerSlots`
 * 的成员闭集把产品现有的组件/hook/服务收拢在一处。本笔组件仍留产品、行为与挂载位不变，
 * ④b 搬抽屉本体时由产品挂载位把这个对象作为 `slots` 传入。
 */
export const macroIndicatorDrawerSlots: MacroIndicatorDrawerSlots = Object.freeze({
  components: Object.freeze({
    ExpectationChart, ExpectationMarketLink, MiniReleaseCalendar, MappingRulesPanel,
    CalendarDayEventList, CalendarDayDetailLayers, DayStatusRows, OxDivisionBlock
  }),
  hooks: Object.freeze({
    useCalendarDrawerPosition, useDrawerPlotMeasure, useUnmappedMonthObservations,
    useCalendarDayBackfillEntry, useExpectationSeries, useProductTextKey
  }),
  services: Object.freeze({
    macroEconomicCalendarClient, mergeCalendarDaySources, comparisonTextOf, expectationChartText,
    mappingRulesTextFrom, holidayMarkersCopy, optionsExpiryCopyForDay, optionsExpiryTierCopy
  })
})
