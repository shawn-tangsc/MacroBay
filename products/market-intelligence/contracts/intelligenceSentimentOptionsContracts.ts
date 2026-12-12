import type {
  FearGreedCardSection,
  OptionSkewCardSection,
  SentimentOptionsWindowDays
} from './intelligenceQueryContracts'

/**
 * 情绪期权卡（含叠在恐惧贪婪走势上的 VIX 段）的响应形状。
 *
 * 单独成文件：`intelligenceQueryContracts.ts` 贴着体积基线（只减不增），新段搬出来才装得下；
 * 读者侧从原文件 re-export，照旧从那一个入口取类型。
 */
export type SentimentOptionsCardResult = {
  asOf: string
  windowDays: SentimentOptionsWindowDays
  timeZone: string
  fearGreed: FearGreedCardSection
  optionSkew: OptionSkewCardSection
  /**
   * VIX 的日频读数（用户 2026-12-13：叠在恐惧贪婪走势上的第二条线）。
   *
   * **与恐惧贪婪不是一把尺子**：它只回答「同一时段里恐慌速度往哪走」，不参与档位与分数；
   * 缺读数与读不到分开（`empty` / `unavailable`），缺的时候整块不画，不画成 0。
   */
  vix: VixCardSection
}

/** 一条 VIX 日读数。`day` 是源自己的 UTC 日标签，不是读者本地日。 */
export type VixSeriesPoint = {
  day: string
  value: number
}

export type VixCardSection =
  | {
      state: 'available'
      unit: 'index'
      /** 最新一个有值的 UTC 日（图上「截至」就是它）。 */
      latestDay: string
      /** 新的在前，一天一个点；周末与假日没有行，不补值。 */
      readings: readonly VixSeriesPoint[]
    }
  | { state: 'empty' }
  | { state: 'unavailable'; failureCode: 'vix-query-unavailable' }
