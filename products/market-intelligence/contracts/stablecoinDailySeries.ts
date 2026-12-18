/**
 * 搬迁转发壳（W1 `funds-ledger`）：契约本体在 `capabilities/funds-ledger/contracts/stablecoinDailySeries.ts`。
 *
 * 产品消费者这一轮一行不改；C8 删旧时删本文件。
 */
export {
  STABLECOIN_WINDOWS,
  netFlowForWindow,
  snapshotFromStablecoinSeries,
  summarizeStablecoinSeries
} from '@capabilities/funds-ledger/browser'
export type {
  StablecoinSeriesRow,
  StablecoinSeriesSnapshot,
  StablecoinSeriesSummary,
  StablecoinWindowAmount,
  StablecoinWindowDays
} from '@capabilities/funds-ledger/browser'
