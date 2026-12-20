/**
 * 产品侧薄装配：评分编排已迁 `capabilities/intelligence/news-sentiment/newsSentimentScoringService.ts`；
 * 这里只注入产品任务 id 前缀（能力包不持产品 id，旧值必须逐字不变）。
 */
import { createNewsSentimentScoringService as createCapabilityScoringService } from '@capabilities/intelligence'

export const NEWS_SENTIMENT_TASK_ID_PREFIX = 'market-intelligence.news-sentiment'
export const NEWS_ADMISSION_TASK_ID_PREFIX = 'market-intelligence.news-admission'

export { NEWS_SENTIMENT_FIELD_PROMPT_VERSION } from '@capabilities/intelligence'
export type {
  NewsSentimentInvoke,
  NewsSentimentInvokeText,
  NewsSentimentScoringResult
} from '@capabilities/intelligence'

export function createNewsSentimentScoringService(deps: Parameters<typeof createCapabilityScoringService>[0]) {
  return createCapabilityScoringService({
    ...deps,
    taskIdPrefixes: { sentiment: NEWS_SENTIMENT_TASK_ID_PREFIX, admission: NEWS_ADMISSION_TASK_ID_PREFIX }
  })
}
