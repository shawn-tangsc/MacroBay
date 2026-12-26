import { describe, expect, it } from 'vitest'

import {
  watchableReadingEntryOf,
  watchableReadings,
  watchableReadingsOfSnapshotFacts
} from './watchableReadings'

describe('酉鸡可监听读数注册表（闭集）', () => {
  it('每行有 capability/metric/subject/reader/confirmation=period-close/period，且键唯一', () => {
    expect(watchableReadings.length).toBeGreaterThan(0)
    const keys = new Set<string>()
    for (const entry of watchableReadings) {
      expect(entry.capability).toBeTruthy()
      expect(entry.metric).toBeTruthy()
      expect(entry.subject).toBeTruthy()
      expect(entry.reader).toContain('.')
      expect(entry.confirmation).toBe('period-close')
      expect(['1h', '8h', '1d']).toContain(entry.period)
      expect(['percent', 'usd', 'points', 'vol-points', 'percentage-points']).toContain(entry.unit)
      const key = `${entry.capability}:${entry.metric}:${entry.subject}`
      expect(keys.has(key)).toBe(false)
      keys.add(key)
    }
    expect(watchableReadingEntryOf('derivatives', 'funding-rate-percent', 'BTC')).toMatchObject({
      confirmation: 'period-close', period: '8h'
    })
    expect(watchableReadingEntryOf('derivatives', 'funding-rate-percent', 'SOL')).toBeUndefined()
  })

  it('只把冻结快照里实际带到的读数列给模型（快照没有的键不提供）', () => {
    const offered = watchableReadingsOfSnapshotFacts([
      { domain: 'funding', metric: 'funding-rate-percent', subject: 'BTC' },
      { domain: 'funding', metric: 'funding-rate-percent', subject: 'BTC' },
      { domain: 'sentiment', metric: 'fear-greed-index', subject: 'market' },
      { domain: 'macro', metric: 'us-10y-yield', subject: 'us-treasury' },
      { domain: 'macro', metric: 'scheduled-at', subject: 'economic-indicator' }
    ])
    expect(offered.map((entry) => `${entry.capability}:${entry.metric}:${entry.subject}`).sort()).toEqual([
      'derivatives:funding-rate-percent:BTC',
      'macro-research:us-10y-yield:us-treasury',
      'sentiment:fear-greed-index:market'
    ])
    // ETH 未在快照里 → 不提供；未注册的 metric 不提供
    expect(offered.some((entry) => entry.subject === 'ETH')).toBe(false)
    expect(watchableReadingsOfSnapshotFacts([
      { domain: 'funding', metric: 'open-interest-change-24h-pct', subject: 'BTC' }
    ])).toEqual([])
  })
})
