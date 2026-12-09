import { describe, expect, it } from 'vitest'

import { createNewsSentimentSignalQuery } from './newsSentimentSignals'
import { newsSentimentTriggerPolicy } from '../analysis/newsSentimentTriggerPolicy'

/**
 * 一天只放行 N 条自动分析（2026-12-09 用户：频道额度撤掉，各模块自己的闸留着）。
 *
 * 实测背景：新闻线此前没有上限，一天 39–51 条「4–5 档 + 3 小时内」全部各起一次，
 * 把结论推送通道吃光、其他生肖下半天一条都投不出去。
 */
const at = '2026-12-09T10:00:00.000Z'

function record(index: number, publishedAt = '2026-12-09T09:00:00.000Z') {
  return {
    itemId: `item-${index}`,
    sourceId: 'binance-square-news',
    title: `标题 ${index}`,
    publishedAt,
    scoredAt: '2026-12-09T09:59:00.000Z',
    polarity: 'bearish',
    strength: 4,
    storyKey: `story:2026-12-09:item-${index}`,
    engine: 'model'
  }
}

function queryWith(records: unknown[]) {
  return createNewsSentimentSignalQuery({
    readRecent: () => records as never,
    readBaseline: () => '2026-12-01T00:00:00.000Z'
  })
}

describe('新闻线的日闸（模块自己的上限）', () => {
  it('lets only the daily limit through when 40 strong stories qualify', async () => {
    const records = Array.from({ length: 40 }, (_, index) => record(index))
    const signals = await queryWith(records).query({ asOf: at })
    // 40 → 10：中位量级（近 6 天中位 11）。
    expect(signals).toHaveLength(newsSentimentTriggerPolicy.dailyEligibleLimit)
    expect(newsSentimentTriggerPolicy.dailyEligibleLimit).toBe(10)
  })

})
