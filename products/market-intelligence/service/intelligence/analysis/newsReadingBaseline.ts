/** 产品旧路径转发壳（§4.1.11 第 3 类）：新闻读数基线已迁 `capabilities/intelligence/analysis/newsReadingBaseline.ts`，经 `@capabilities/intelligence` 转出；到期随旧路径清理批删除。 */
export {
  NEWS_READING_BASELINE_MAX_GAP_MS,
  newsNoBaselineNoticeOf,
  newsReadingBaselineLineOf,
  newsReadingBaselinesHaveComparison,
  newsReadingBaselinesOf,
  newsReadingGapTextOf,
  type NewsReadingBaseline,
  type NewsReadingHistoryLookup,
  type NewsReadingHistoryPoint
} from '@capabilities/intelligence'
