/**
 * 稳定币三格与总供给的实现只有一处：`contracts/stablecoinDailySeries`。
 *
 * 这里只做转发——卡片、简报、AI 上下文与通知读的是同一个派生（用户 2026-11-26 的四个面同源要求）；
 * 谁在这条路径旁边再写一份求和，那条「删掉派生应当四个面同时坏」的判据就会变红。
 */
export {
  summarizeStablecoinSeries,
  STABLECOIN_WINDOWS,
  type StablecoinSeriesRow,
  type StablecoinSeriesSummary,
  type StablecoinWindowAmount,
  type StablecoinWindowDays
} from '../../../../contracts/stablecoinDailySeries'
