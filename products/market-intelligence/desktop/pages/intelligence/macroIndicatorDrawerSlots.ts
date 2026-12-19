import type {
  EconomicCalendarText as DrawerEconomicCalendarText,
  ExpectationPoint as DrawerExpectationPoint,
  MacroIndicatorDrawerSlots,
  MappingRulesText as DrawerMappingRulesText,
  OptionsExpiryTierCopy as DrawerOptionsExpiryTierCopy
} from '@capabilities/macro-research/ui'

import { ExpectationChart, type ExpectationPoint } from './ExpectationChart'
import { ExpectationMarketLink } from './ExpectationMarketLink'
import { MiniReleaseCalendar } from './calendarMinicalWithPush'
import { MappingRulesPanel } from './MappingRulesPanel'
import type { MappingRulesText } from './MappingRulesDialog'
import { CalendarDayEventList } from '../../features/macro/economic-calendar/CalendarDayEventList'
import type { EconomicCalendarText } from '../../features/macro/economic-calendar/economicCalendarText'
import { CalendarDayDetailLayers } from './CalendarDayDetailLayers'
import { DayStatusRows } from './DayStatusRows'
import { OxDivisionBlock } from './OxDivisionBlock'
import { useCalendarDrawerPosition } from './useCalendarDrawerPosition'
import { useDrawerPlotMeasure } from './useDrawerPlotMeasure'
import { useUnmappedMonthObservations } from './useUnmappedMonthObservations'
import { useCalendarDayBackfillEntry } from '../../features/macro/economic-calendar/CalendarDayBackfillEntry'
import { comparisonTextOf, expectationChartText, useExpectationSeries } from './useExpectationSeries'
import { resolveProductTextKey, useProductTextKey } from '../../shared/i18n/productTextKey'
import { productText } from '../../shared/i18n/productText'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import { mergeCalendarDaySources } from '../../features/macro/economic-calendar/unmappedCalendarMerge'
import { mappingRulesTextFrom } from './mappingRulesCopy'
import { holidayMarkersCopy } from './macroIndicatorDrawerText'
import { optionsExpiryCopyForDay } from './optionsExpiryForDay'
import { optionsExpiryTierCopy, type OptionsExpiryTierCopy } from './optionsExpiryDayCopy'

/**
 * 编译期核对（W3 第⑥层 ④b-1）：产品侧的原类型必须满足能力包注入面的结构别名。
 * 只要哪边多了必填字段或改了字段形状，这里先红，不等到 ④b-2 搬抽屉时才发现。
 */
type Conforms<To, From extends To> = From
export type MacroIndicatorDrawerSlotTypeConformance = [
  Conforms<DrawerEconomicCalendarText, EconomicCalendarText>,
  Conforms<DrawerMappingRulesText, MappingRulesText>,
  Conforms<DrawerOptionsExpiryTierCopy, OptionsExpiryTierCopy>,
  Conforms<DrawerExpectationPoint, ExpectationPoint>
]

/**
 * 宏观指标抽屉的**产品侧适配对象**（W3 第⑥层 ④a/④b-1）：按能力包 `MacroIndicatorDrawerSlots`
 * 的成员闭集把产品现有的组件/hook/服务/文案收拢在一处。组件仍留产品、行为与挂载位不变，
 * ④b-2 搬抽屉本体时由产品挂载位把这个对象作为 `slots` 传入。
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
    mappingRulesTextFrom, holidayMarkersCopy, optionsExpiryCopyForDay, optionsExpiryTierCopy,
    productText, resolveProductTextKey
  })
})
