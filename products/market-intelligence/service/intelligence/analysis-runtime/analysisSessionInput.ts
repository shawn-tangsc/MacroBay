import type { AnalysisSessionBrief } from '@capabilities/market-open'

/** 一次会话档运行要服务的开盘与时段简介（产品装配注入的上下文）。 */
export type AnalysisSessionInput = Readonly<{
  brief: AnalysisSessionBrief
  /** The open this run serves. A delayed catch-up serves an open hours before the snapshot. */
  openInstant: string
}>
