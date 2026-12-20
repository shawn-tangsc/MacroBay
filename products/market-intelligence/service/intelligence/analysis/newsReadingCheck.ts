/** 产品旧路径转发壳（§4.1.11 第 3 类）：新闻读数核对已迁 `capabilities/intelligence/analysis/newsReadingCheck.ts`，经 `@capabilities/intelligence` 转出；到期随旧路径清理批删除。 */
export {
  checkNewsReadings,
  readingFactKeyOf,
  readingFactsOf,
  type NewsReadingCheckInput,
  type NewsReadingCheckResult,
  type NewsReadingCheckUnitKind,
  type NewsReadingCheckVerdict,
  type NewsReadingClaim,
  type ReadingCheckFact
} from '@capabilities/intelligence'
