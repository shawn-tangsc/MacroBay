import { MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '../marketAnalysisContracts'

/**
 * 来源即指标名（技术方案 v2 §5）：值来自读者录入时，事实**换名字**而不是并列再加一条。
 *
 * 单独成文件不是为了好看：`marketAnalysisContracts.ts` 与日历投影都是「只减不增」的体积基线文件，
 * 而这条规则要在三处（actual / consensus / surprise）保持一致——写一处、三处读同一份判定。
 * 一句上下文级 caveat 让模型不知道是哪一条，于是「引用时要说明来源」变成不可执行；
 * 指标名本身说来源，模型逐条都判得出。
 */
export type CalendarFactMetricNames = Readonly<{
  actual: string
  consensus: string
  surprise: string
  /** 这一条里至少有一侧是读者填的：投影据此加那句汇总 caveat。 */
  readerEntered: boolean
}>

export function calendarFactMetricNames(valueSources?: Readonly<{ actual?: string; consensus?: string }>): CalendarFactMetricNames {
  const actual = valueSources?.actual === 'manual'
  const consensus = valueSources?.consensus === 'manual'
  return Object.freeze({
    actual: actual ? MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredActual : MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.actual,
    consensus: consensus ? MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredConsensus : MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.consensus,
    surprise: actual || consensus ? MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredSurprise : MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.surprise,
    readerEntered: actual || consensus
  })
}
