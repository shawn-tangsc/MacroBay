/** 产品旧路径转发壳（§4.1.10）：深评选题包库已迁 `capabilities/intelligence/store/newsDeepReviewStore.ts`，经 `@capabilities/intelligence` 转出；到期随旧路径清理批删除。 */
export {
  createNewsDeepReviewStore,
  createNewsDeepReviewStoreOrUndefined,
  deepReviewDayKeyOf,
  type NewsDeepReviewPending,
  type NewsDeepReviewStore,
  type NewsDeepReviewTransferResult,
  type NewsDeepReviewTransferState
} from '@capabilities/intelligence'
