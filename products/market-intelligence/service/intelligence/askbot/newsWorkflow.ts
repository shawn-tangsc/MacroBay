/** 搬迁转发壳（§11.4.1）：新闻四跳工作流已迁 `capabilities/intelligence/askbot/newsWorkflow.ts`，经 `@capabilities/intelligence` 转出。 */
export {
  NEWS_DIGEST_BOT,
  NEWS_DIGEST_QUESTION,
  NEWS_FETCH_BOT,
  NEWS_FETCH_QUESTION,
  NEWS_REVIEW_QUESTION,
  createNewsWorkflow,
  digestGoalOf,
  fetchGoalOf,
  parseLabelled,
  reviewGoalOf,
  type NewsWorkflowDeps,
  type NewsWorkflowRecord
} from '@capabilities/intelligence'
