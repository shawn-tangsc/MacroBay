/**
 * 产品侧薄转发壳（到期 C8 删旧）：寅虎自审的领域实现与调用契约已迁入
 * `@capabilities/sentiment`（公开入口）；这里只保留旧导入路径，不再有自己的实现。
 */
export {
  applySelfReview,
  buildSelfReviewMessages,
  parseSelfReview,
  runSelfReview,
  type SelfReviewInvokeText,
  type SelfReviewIssue,
  type SelfReviewRecord,
  type SelfReviewResult,
  type SelfReviewVerdict
} from '@capabilities/sentiment'
