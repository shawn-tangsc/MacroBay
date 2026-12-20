/** 产品旧路径转发壳（§4.1.11 第 3 类）：新闻分析线构造器已迁 `capabilities/intelligence/analysis/newsAnalysisLine.ts`，经 `@capabilities/intelligence` 转出；产品装配在 `analysisLineRegistry.ts` 注入资源；到期随旧路径清理批删除。 */
export {
  createNewsAnalysisLine,
  type NewsAnalysisLine,
  type NewsAnalysisLineOptions,
  type NewsAnalysisPersistDeps
} from '@capabilities/intelligence'
