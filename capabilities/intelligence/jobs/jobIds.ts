import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'

/**
 * intelligence 作业 id（§4.1.20.1；迁移期沿用产品命名空间，平台装配后收回）。
 *
 * 单独成文件的原因：manifest 会被渲染层经角色目录间接导入，不能拖入
 * `@capabilities/data-sources` 的 node 运行时；这里只依赖平台纯契约模块。
 */
export const SQUARE_HOT_TOPICS_JOB_ID = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collectSquareHotTopics')

export const INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'enrichNewsDocuments')
export const INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'scoreNewsSentiment')
export const INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'assessChangedItems')
export const INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshSentimentAggregates')
export const INTELLIGENCE_REEVALUATE_CLUSTERS_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'reevaluateClusters')
export const INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'reevaluateSentimentScopes')

export const INTELLIGENCE_SWEEP_NEWS_DISPATCH_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'sweepNewsAnalysisDispatch')

/** 每日「申猴情报摘要」（r57 P1）：每天 20:00 读者设置时区，按读者时区日期幂等。 */
export const INTELLIGENCE_DAILY_DIGEST_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'sendMonkeyDailyDigest')

/** 博主帖「信息价值」闸门（r55 §十二）：5 分钟一轮，判 keep/drop 并清理 drop。 */
export const INTELLIGENCE_BLOGGER_VALUE_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'judgeBloggerPostValue')

/** 博主帖浏览增速高提醒判定（r55 §8.3.4）：5 分钟一轮，手机通知 + 巳蛇 triggered 账本。 */
export const INTELLIGENCE_BLOGGER_GROWTH_JOB = jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'notifyBloggerHighGrowth')
