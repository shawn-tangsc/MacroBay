/**
 * 宏观指标抽屉的**宿主注入面**。
 *
 * 抽屉本体在能力包，不 import 产品：预期序列、预期图文案、政策卡与三张指标卡的读数由产品
 * 挂载位经这个对象传入。纯类型，不 import 任何实现。
 *
 * 日历/当日事件/期权到期/丑牛事业部等注入面已随对应区域删除（用户 2026-12-25）。
 */
import type { ComponentType } from 'react'

import type { PolicyPathOutcome } from '../../contracts/policyPath'
import type { PolicyPathReading } from '../../policy-path/policyPathQueryService'
import type { ExpectationChartText, ExpectationEvent, ExpectationPoint } from '../expectation/ExpectationChart'
import type { ExpectationSeries, ExpectationSeriesEvent } from '../expectation/useExpectationSeries'
import type { MacroIndicatorDrawerText } from './macroIndicatorDrawerText'

export type MacroIndicatorDrawerLocale = 'zh-CN' | 'en-US'

/** 产品文案表里抽屉本体读到的那一支（三张指标卡只用到日历源的显示名）。 */
export type MacroIndicatorDrawerProductText = Readonly<Record<MacroIndicatorDrawerLocale, Readonly<{
  pages: Readonly<{ intelligence: Readonly<{ portal: Readonly<{
    calendar: Readonly<{ market: Readonly<{ source: string }> }>
  }> }> }>
}>>>

export type ProductTextKeyResolver = (key: string, params?: Readonly<Record<string, string | number>>) => string

export type DrawerPlotMeasure = Readonly<{
  plotWidth: number
  plotHeight: number
  attachPlot: (node: HTMLDivElement | null) => void
  attachHero: (node: HTMLDivElement | null) => void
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

/** 抽屉右上角两个动作的宿主接线壳（产品把 IPC 客户端注入包内组件）。 */
export type MacroDrawerActionsProps = Readonly<{ locale: MacroIndicatorDrawerLocale }>

// ——— 成员闭集 ———

export const MACRO_INDICATOR_DRAWER_SLOT_COMPONENTS = Object.freeze([
  'ExpectationChart',
  'ExpectationMarketLink',
  'MacroDrawerActions'
] as const)

export const MACRO_INDICATOR_DRAWER_SLOT_HOOKS = Object.freeze([
  'useDrawerPlotMeasure',
  'useExpectationSeries',
  'useProductTextKey'
] as const)

export const MACRO_INDICATOR_DRAWER_SLOT_SERVICES = Object.freeze([
  'comparisonTextOf',
  'expectationChartText',
  'productText'
] as const)

export type MacroIndicatorDrawerComponentName = (typeof MACRO_INDICATOR_DRAWER_SLOT_COMPONENTS)[number]
export type MacroIndicatorDrawerHookName = (typeof MACRO_INDICATOR_DRAWER_SLOT_HOOKS)[number]
export type MacroIndicatorDrawerServiceName = (typeof MACRO_INDICATOR_DRAWER_SLOT_SERVICES)[number]

export type MacroIndicatorDrawerSlots = Readonly<{
  components: Readonly<{
    ExpectationChart: ComponentType<ExpectationChartProps>
    ExpectationMarketLink: ComponentType<ExpectationMarketLinkProps>
    MacroDrawerActions: ComponentType<MacroDrawerActionsProps>
  }>
  hooks: Readonly<{
    useDrawerPlotMeasure: () => DrawerPlotMeasure
    useExpectationSeries: (
      policyReading: PolicyPathReading | undefined,
      releaseEvents: readonly ExpectationSeriesEvent[] | undefined,
      text: MacroIndicatorDrawerText
    ) => ExpectationSeries
    useProductTextKey: () => ProductTextKeyResolver
  }>
  services: Readonly<{
    comparisonTextOf: (
      series: Readonly<{ points: readonly ExpectationPoint[]; delta?: number }>,
      text: MacroIndicatorDrawerText
    ) => string | undefined
    expectationChartText: (
      text: MacroIndicatorDrawerText,
      shortOutcomes: Readonly<Record<PolicyPathOutcome, string>>,
      locale: MacroIndicatorDrawerLocale
    ) => ExpectationChartText
    productText: MacroIndicatorDrawerProductText
  }>
}>
