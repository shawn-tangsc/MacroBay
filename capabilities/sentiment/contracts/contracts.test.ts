import { describe, expect, it } from 'vitest'

import {
  fearGreedBucketTone,
  fearGreedSnapshotPolicy,
  isCanonicalFearGreedSnapshotTime,
  isFearGreedSnapshotScore,
  resolveFearGreedSnapshotBucket,
  SENTIMENT_PUBLIC_QUERY_METHODS,
  volatilityWindowOf
} from './index'

describe('sentiment 包内纯契约', () => {
  it('恐惧贪婪读口的身份、边界与档位色只有这一份', () => {
    expect(fearGreedSnapshotPolicy.sourceId).toBe('alternative-fear-greed')
    expect(fearGreedSnapshotPolicy.metricKey).toBe('FEAR_GREED_INDEX')
    expect(resolveFearGreedSnapshotBucket(0)).toBe('extreme-fear')
    expect(resolveFearGreedSnapshotBucket(25)).toBe('fear')
    expect(resolveFearGreedSnapshotBucket(50)).toBe('neutral')
    expect(resolveFearGreedSnapshotBucket(51)).toBe('greed')
    expect(resolveFearGreedSnapshotBucket(100)).toBe('extreme-greed')
    expect(resolveFearGreedSnapshotBucket(101)).toBeUndefined()
    expect(isFearGreedSnapshotScore(50)).toBe(true)
    expect(isFearGreedSnapshotScore(50.5)).toBe(false)
    expect(fearGreedBucketTone(10)).toBe('down')
    expect(fearGreedBucketTone(90)).toBe('up')
    expect(isCanonicalFearGreedSnapshotTime('2026-12-19T00:00:00.000Z')).toBe(true)
    expect(isCanonicalFearGreedSnapshotTime('2026-12-19T00:00:00Z')).toBe(false)
  })

  it('叠线窗口取两条线的共同首末日', () => {
    expect(volatilityWindowOf(['2026-12-01', '2026-12-02', '2026-12-03'], ['2026-12-02', '2026-12-03']))
      .toEqual({ baseDay: '2026-12-02', endDay: '2026-12-03' })
    expect(volatilityWindowOf(['2026-12-01'], ['2026-12-01'])).toBeUndefined()
  })

  it('公开查询方法 id 只在包内定义一次', () => {
    expect(SENTIMENT_PUBLIC_QUERY_METHODS).toEqual({
      queryFearGreedSnapshot: 'intelligence.queryFearGreedSnapshot',
      querySentimentOptionsCard: 'intelligence.querySentimentOptionsCard'
    })
  })
})
