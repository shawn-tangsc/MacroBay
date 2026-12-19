/**
 * 转发壳：日报生成策略与文档预算的真源已随日报域搬进能力包
 * `capabilities/briefing/contracts/dailyBriefingPolicy.ts`。
 *
 * C8 删旧时删壳；在此之前产品侧只经 `@capabilities/briefing` 取同一份，不保留第二份数字。
 */
export {
  DEFAULT_PERIOD_ID,
  dailyBriefingGenerationGrid,
  dailyBriefingGenerationPolicy,
  dailyBriefingGenerationTimes,
  dailyBriefingPolicy,
  isDailyBriefingGenerationTime,
  isDailyBriefingWindowHours,
  type DailyBriefingWindowHours
} from '@capabilities/briefing/browser'
