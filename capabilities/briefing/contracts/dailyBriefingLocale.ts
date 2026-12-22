/**
 * 日报的两种版次语言（闭集）。
 *
 * 真源随日报域进 `briefing` 包；产品 `contracts/dailyBriefing/readings.ts` 与 `guards.ts`
 * 只转发这里的类型与判据，不保留第二份定义。
 */
export type DailyBriefingLocale = 'zh-CN' | 'en-US'

export function isDailyBriefingLocale(value: unknown): value is DailyBriefingLocale {
  return value === 'zh-CN' || value === 'en-US'
}
