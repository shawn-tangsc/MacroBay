import { describe, expect, it } from 'vitest'

import { NEWS_SENTIMENT_BODY_SOURCE_IDS, NEWS_SENTIMENT_SOURCE_IDS } from './newsSentiment'

/**
 * 2026-12-24：`NEWS_SENTIMENT_SOURCE_IDS`（准入/评分/归一化入队）与
 * `NEWS_SENTIMENT_BODY_SOURCE_IDS`（抓正文的过滤名单）是两份同值的字面量。
 *
 * 两者一旦漂开，症状和 12-22 那次源清单漂移完全一样：条目进了准入、被判了
 * `sentimentEligible`，却因为不在 BODY 名单里被 `enrichItems` 跳过——没有正文、
 * 不落 `news_document`、不评分、不触发分析，而且全程不报错。
 *
 * 所以这里不是「两份必须一直相等」的偏好，而是那一类静默漏评分的判据：新增一个
 * 舆情源时，若它确实不能抓正文，必须同时改掉这条用例并写清理由，不能靠漏改漂走。
 */
describe('news sentiment body sources match the sentiment source list', () => {
  it('names every sentiment source as body-fetchable exactly once, with no extra body source', () => {
    expect(new Set(NEWS_SENTIMENT_SOURCE_IDS).size).toBe(NEWS_SENTIMENT_SOURCE_IDS.length)
    expect(new Set(NEWS_SENTIMENT_BODY_SOURCE_IDS).size).toBe(NEWS_SENTIMENT_BODY_SOURCE_IDS.length)
    expect([...NEWS_SENTIMENT_BODY_SOURCE_IDS].sort()).toEqual([...NEWS_SENTIMENT_SOURCE_IDS].sort())
  })
})
