/** 首页日期标题的 DSH 全天总用量视图（平台读口按读者时区日期返回整天全部会话值）。 */
export type HomeDshDayUsage = Readonly<{ totalTokens: number; calls: number }>

export type HomeDshUsageByDay = Readonly<Record<string, HomeDshDayUsage>>

export type HomeDshUsageView =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'ready'; byDay: HomeDshUsageByDay }>
  | Readonly<{ status: 'unavailable'; reasonCode: string }>
