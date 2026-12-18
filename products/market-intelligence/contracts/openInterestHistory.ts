/**
 * 搬迁转发壳（W1 `derivatives`）：契约本体在 `capabilities/derivatives/contracts/openInterestHistory.ts`。
 *
 * 产品消费者这一轮一行不改；C8 删旧时删本文件。
 */
export {
  batchesForSpan,
  bucketPeriodLabel,
  bucketsInSpan,
  isBucketPolicyValid,
  isCanonicalOpenInterestTime,
  isOpenInterestChange,
  isOpenInterestHistoryResult,
  isOpenInterestNotional,
  isOpenInterestSeries,
  isOpenInterestWindow,
  openInterestBucketPolicy,
  openInterestHistoryPolicy,
  openInterestUnavailable,
  openInterestWindows
} from '@capabilities/derivatives/browser'
export type {
  OpenInterestChange,
  OpenInterestHistoryResult,
  OpenInterestLiquidationHint,
  OpenInterestPoint,
  OpenInterestWindow
} from '@capabilities/derivatives/browser'
