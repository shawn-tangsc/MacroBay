/**
 * 一次会话档运行要服务的开盘与时段简介（平台只认这一层结构，不 import 能力类型）。
 * 具体时段内容由能力声明提供，装配处注入。
 */
export type AnalysisSessionBriefLike = Readonly<{
  slot: string
  localTime: string
  label: string
  liquidity: string
  typicalVolatility: string
  dominantDrivers: readonly string[]
  typicalTradingStyle: string
  checkpoints: readonly string[]
}>

export type AnalysisSessionInput = Readonly<{
  brief: AnalysisSessionBriefLike
  /** The open this run serves. A delayed catch-up serves an open hours before the snapshot. */
  openInstant: string
}>
