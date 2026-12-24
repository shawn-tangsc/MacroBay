import {
  comparisonTextOf,
  ExpectationChart,
  ExpectationMarketLink,
  expectationChartText,
  useDrawerPlotMeasure,
  useExpectationSeries,
  type MacroIndicatorDrawerSlots
} from '@capabilities/macro-research/ui'

import { productText } from '../../shared/i18n/productText'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { MacroDrawerActions } from './MacroDrawerActions'

/**
 * 宏观指标抽屉的产品侧适配对象：只交抽屉还用到的三样——预期图、政策卡与三张指标卡。
 * 日历/当日事件/期权到期/丑牛事业部的注入面已随对应区域删除（用户 2026-12-25）。
 */
export const macroIndicatorDrawerSlots: MacroIndicatorDrawerSlots = Object.freeze({
  components: Object.freeze({
    ExpectationChart, ExpectationMarketLink, MacroDrawerActions
  }),
  hooks: Object.freeze({
    useDrawerPlotMeasure, useExpectationSeries, useProductTextKey
  }),
  services: Object.freeze({
    comparisonTextOf, expectationChartText, productText
  })
})
