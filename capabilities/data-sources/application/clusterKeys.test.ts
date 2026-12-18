import { describe, expect, it } from 'vitest'

import { buildExchangeAnnouncementClusterKey, buildStatuspageClusterKey } from './clusterKeys'

/**
 * 两个聚类键构造函数留在 data-sources（G11-5 S2，2026-12-19）：
 * 它们是纯字符串拼装，四个 adapter 在生产记录时就要用，聚类判断（`resolveCluster`）已随
 * intelligence 包走。判读侧只用键的字面值，不再依赖这里。
 */
describe('clusterKeys', () => {
  it('maps a statuspage vendor incident id to the statuspage key space', () => {
    expect(buildStatuspageClusterKey('inc-100')).toBe('statuspage:inc-100')
  })

  it('keeps exchange announcements scoped by source id', () => {
    expect(buildExchangeAnnouncementClusterKey('binance-announcements', 'article-1'))
      .toBe('exchange:binance-announcements:article-1')
    expect(buildExchangeAnnouncementClusterKey('okx-latest-announcements', 'article-1'))
      .toBe('exchange:okx-latest-announcements:article-1')
  })
})
