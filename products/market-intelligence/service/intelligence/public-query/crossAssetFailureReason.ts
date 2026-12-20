/**
 * 搬迁转发壳（A4 `market-watch`）：正文在 `capabilities/market-watch/public-query/crossAssetFailureReason.ts`。
 *
 * 产品旧消费方这一轮一行不改；A9 删旧时删本文件。
 */
export {
  crossAssetNotWired,
  crossAssetRejected,
  crossAssetThrew,
  readCrossAssetFailure,
  recordCrossAssetFailure,
  type CrossAssetFailureReason
} from '@capabilities/market-watch'
