import { describe, expect, it } from 'vitest'

import { NEWS_ADMISSION_TASK_ID_PREFIX, NEWS_SENTIMENT_TASK_ID_PREFIX } from '../application/newsSentimentScoringService'

/**
 * P4 身份值级断言（2026-12-19）。
 *
 * 能力包不再持产品 id：`newsSentimentItemJudge` 与 `newsSentimentTranslationAdmission`
 * 收的是调用方拼好的前缀。这里钉住拼出来的任务 id **逐字等于搬移前的旧值**——
 * 看到「格式看起来一样」不算，字符必须相等。
 */
describe('news sentiment task id identity', () => {
  it('composes the sentiment item task ids exactly as before the move', () => {
    expect(`${NEWS_SENTIMENT_TASK_ID_PREFIX}:item-1`).toBe('market-intelligence.news-sentiment:item-1')
    expect(`${NEWS_SENTIMENT_TASK_ID_PREFIX}:item-1:sentiment`).toBe('market-intelligence.news-sentiment:item-1:sentiment')
  })

  it('composes the admission title task id exactly as before the move', () => {
    expect(`${NEWS_ADMISSION_TASK_ID_PREFIX}:item-1:title`)
      .toBe('market-intelligence.news-admission:item-1:title')
  })
})
