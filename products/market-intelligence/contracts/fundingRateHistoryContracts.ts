/**
 * 搬迁转发壳（W1 `derivatives`）：契约本体在 `capabilities/derivatives/contracts/fundingRateHistoryContracts.ts`。
 *
 * 产品消费者这一轮一行不改；C8 删旧时删本文件。
 */
export {
  fundingRateHistoryPolicy,
  isCanonicalFundingRateHistoryTime,
  isFundingRateHistoryRate
} from '@capabilities/derivatives'
export type {
  FundingRateDayCloses,
  FundingRateHistoryPoint,
  FundingRateHistoryQueryInput,
  FundingRateHistoryResult
} from '@capabilities/derivatives'
