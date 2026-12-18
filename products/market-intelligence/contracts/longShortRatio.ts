/**
 * 搬迁转发壳（W1 `derivatives`）：契约本体在 `capabilities/derivatives/contracts/longShortRatio.ts`。
 *
 * 产品消费者这一轮一行不改；C8 删旧时删本文件。
 */
export {
  coversRatioWindow,
  hasAcceptableGaps,
  isLongShortRatioPoint,
  isLongShortRatioSeries,
  longShortRatioPolicy,
  longShortRatioUnavailable,
  longestConsecutiveGapMs
} from '@capabilities/derivatives'
export type { LongShortRatioPoint, LongShortRatioResult, LongShortRatioSeriesId } from '@capabilities/derivatives'
