import { describe, expect, it } from 'vitest'

import type { IntradayAnomaly, IntradayReview, InvalidationCondition, RecordRevision } from '../contracts/verdictRecord'
import { verdictInvalidatedPushCopyOf } from './verdictInvalidatedCopy'
import { intradayAlertPushCopyOf } from './intradayAlertCopy'
import { intradayAnomalySentenceOf } from './intradayAnomalySentence'

const PUBLISHED = '2026-12-26T08:00:00.000Z'

function revisionOf(version: number): RecordRevision {
  const instrument = {
    instrument: 'btc' as const,
    priceBasis: { sourceId: 'binance-spot-market', symbol: 'BTCUSDT', kind: 'spot' as const, quoteCurrency: 'USDT' as const },
    startPrice: 90000,
    sigma20d: { value: 0.024, sampleCount: 20, method: 'utc-day-close-returns-20d-v1' as const, fromDay: '2026-12-01', toDay: '2026-12-21', resolution: '5m' as const },
    neutralReturnBand: { upper: 0.012, lower: -0.012 },
    keyLevels: {
      above: { price: 93000, basis: '24h-high' as const, observedAt: PUBLISHED },
      below: { price: 89000, basis: '24h-low' as const, observedAt: PUBLISHED }
    },
    confidence: 'medium' as const,
    confidenceReasons: [],
    horizons: [
      {
        horizon: '24h' as const,
        direction: 'bearish' as const,
        allocation: 'normal' as const,
        noCallReason: null,
        expiresAt: '2026-12-27T08:00:00.000Z',
        invalidation: [{
          condition: {
            kind: 'price' as const, instrument: 'btc' as const, confirmation: '1h-close' as const,
            comparator: 'above' as const, levelRef: '24h-high' as const, windowEnd: '2026-12-27T08:00:00.000Z'
          },
          resolvedLevel: 93000
        }],
        watchpoints: []
      },
      { horizon: '7d' as const, direction: 'range' as const, allocation: null, noCallReason: null, expiresAt: '2027-01-02T08:00:00.000Z', invalidation: [], watchpoints: [] },
      { horizon: '30d' as const, direction: 'range' as const, allocation: null, noCallReason: null, expiresAt: '2027-01-25T08:00:00.000Z', invalidation: [], watchpoints: [] }
    ],
    why: { text: '测试', readingRefs: [] }
  }
  return {
    recordId: 'zodiac-rooster:open08:2026-12-26',
    slotKey: 'zodiac-rooster:open08:2026-12-26',
    version,
    publishedAt: PUBLISHED,
    scheduledFor: PUBLISHED,
    dataCutoff: PUBLISHED,
    runId: 'run-1',
    snapshot: { id: 'snap', sha256: 'hash' },
    instruments: [instrument]
  }
}

function invalidatedEvent(conditionIndex = 0) {
  return {
    recordId: 'zodiac-rooster:open08:2026-12-26',
    version: 1,
    instrument: 'btc' as const,
    horizon: '24h' as const,
    conditionIndex,
    triggeredAt: '2026-12-26T09:00:00.000Z',
    confirmation: '1h-close' as const,
    closeAt: '2026-12-26T09:00:00.000Z',
    observedAt: '2026-12-26T09:00:00.000Z',
    observedValue: 93010,
    sourceId: 'binance-spot-market'
  }
}

function anomalyOf(overrides: Partial<IntradayAnomaly>): IntradayAnomaly {
  return {
    anomalyId: 'a1',
    recordId: 'zodiac-rooster:open08:2026-12-26',
    version: 1,
    ruleId: 'R2',
    ruleVersion: 'intraday-anomalies.v1',
    asset: 'btc',
    triggerKey: '2026-12-26T09:00:00.000Z',
    dedupeKey: 'k',
    createdAt: '2026-12-26T09:05:00.000Z',
    closeAt: '2026-12-26T09:00:00.000Z',
    observedAt: '2026-12-26T09:00:00.000Z',
    observedValue: 93100,
    facts: { close: 93100, level: 93000, side: 'above', levelBasis: '24h-high' },
    ...overrides
  }
}

function reviewOf(version = 1, status: IntradayReview['status'] = 'succeeded'): IntradayReview {
  return {
    reviewId: 'mi-ir-1',
    anomalyIds: ['a1'],
    recordId: 'zodiac-rooster:open08:2026-12-26',
    version,
    triggerKey: 'btc:2026-12-26T09:05:00.000Z',
    assetScope: 'btc',
    analysisRunId: 'run-r1',
    status,
    createdAt: '2026-12-26T09:05:00.000Z',
    completedAt: '2026-12-26T09:06:00.000Z',
    dataCutoff: '2026-12-26T09:05:00.000Z',
    output: {
      schemaVersion: 1,
      happened: { text: 'BTC 1 小时收在关键位上方', readingRefs: ['f1'] },
      implication: { text: '原判断仍可维持', readingRefs: ['f2'] },
      standing: [{ instrument: 'btc', value: 'holds' }, { instrument: 'eth', value: 'not-holds' }],
      watchNext: { text: '美国 PCE 与资金费率' }
    }
  }
}

describe('判断失效推送文案', () => {
  it('中文：v1 不写版本、含触发时刻与失效句和当时价格', () => {
    const revision = revisionOf(1)
    const copy = verdictInvalidatedPushCopyOf({
      revision,
      instrument: revision.instruments[0]!,
      event: invalidatedEvent(),
      timeZone: 'Asia/Shanghai'
    })
    expect(copy['zh-CN'].title).toBe('🐔 酉鸡 · 判断失效')
    expect(copy['zh-CN'].body).toBe('BTC 的 24 小时判断（看跌）已不算数：12-26 17:00 1 小时收在 93,000 以上（收 93,010）。')
    expect(copy['zh-CN'].body).not.toContain('免责声明')
    expect(copy['zh-CN'].body).not.toContain('有多确定')
  })

  it('中文：v2 写明第 N 版；英文同口径', () => {
    const revision = revisionOf(2)
    const copy = verdictInvalidatedPushCopyOf({
      revision,
      instrument: revision.instruments[0]!,
      event: { ...invalidatedEvent(), version: 2 },
      timeZone: 'Asia/Shanghai'
    })
    expect(copy['zh-CN'].body).toBe('BTC 的第 2 版 24 小时判断（看跌）已不算数：12-26 17:00 1 小时收在 93,000 以上（收 93,010）。')
    expect(copy['en-US'].title).toBe('🐔 Rooster · Call invalidated')
    expect(copy['en-US'].body).toBe("BTC's Version 2 24-hour call (Bearish) no longer counts: 12-26 17:00 a 1-hour close above 93,000 (closed at 93,010).")
  })

  it('quote 硬边界用「碰到」与当时价', () => {
    const revision = revisionOf(1)
    const condition: InvalidationCondition = {
      kind: 'price', instrument: 'btc', confirmation: 'quote', comparator: 'below', levelRef: '24h-low',
      windowEnd: '2026-12-27T08:00:00.000Z'
    }
    const instrument = {
      ...revision.instruments[0]!,
      horizons: revision.instruments[0]!.horizons.map((horizon) => horizon.horizon === '24h'
        ? { ...horizon, invalidation: [{ condition, resolvedLevel: 89000 }] }
        : horizon)
    }
    const copy = verdictInvalidatedPushCopyOf({
      revision,
      instrument,
      event: { ...invalidatedEvent(), confirmation: 'quote', conditionIndex: 0, observedValue: 88900 },
      timeZone: 'UTC'
    })
    expect(copy['zh-CN'].body).toContain('碰到 89,000 以下（当时 88,900）')
  })
})

describe('盘中异动推送文案', () => {
  it('中文样张：触发事实固定句 + 逐只复判 + 原判断没有改 + 接下来盯 + 免责', () => {
    const copy = intradayAlertPushCopyOf({
      revision: revisionOf(1),
      review: reviewOf(1),
      anomalies: [anomalyOf({})],
      timeZone: 'Asia/Shanghai'
    })
    expect(copy['zh-CN'].title).toBe('🐔 酉鸡 · 盘中异动 · 12-26 17:00')
    expect(copy['zh-CN'].body).toBe([
      'BTC 1 小时收在 93,000 以上，升破上方价位（收 93,100）',
      '复判：BTC 仍成立 · ETH 不成立 · 原判断没有改',
      '接下来盯：美国 PCE 与资金费率',
      '仅供参考，不构成投资建议'
    ].join('\n'))
    expect(copy['zh-CN'].body).not.toContain('R2')
    expect(copy['zh-CN'].body).not.toContain('sigma')
    expect(copy['zh-CN'].body).not.toContain('已不算数')
    expect(copy['zh-CN'].body).not.toContain('发生了什么')
  })

  it('v2 标题带第 N 版；同一次复判多条异动只在一份文案里；英文同口径', () => {
    const copy = intradayAlertPushCopyOf({
      revision: revisionOf(2),
      review: reviewOf(2),
      anomalies: [
        anomalyOf({}),
        anomalyOf({
          anomalyId: 'a2', ruleId: 'R1', observedValue: 0.025,
          facts: { returnPct: 2.5, direction: 'up' }
        })
      ],
      timeZone: 'Asia/Shanghai'
    })
    expect(copy['zh-CN'].title).toBe('🐔 酉鸡 · 盘中异动 · 12-26 17:00 · 第 2 版')
    expect(copy['zh-CN'].body).toContain('BTC 1 小时涨了 2.5%（幅度明显大于平时）')
    expect(copy['zh-CN'].body.split('复判：')).toHaveLength(2)
    expect(copy['en-US'].title).toBe('🐔 Rooster · Intraday alert · 12-26 17:00 · Version 2')
    expect(copy['en-US'].body).toContain('Recheck: BTC still holds · ETH no longer holds · the call is unchanged')
    expect(copy['en-US'].body).toContain('For reference only; not investment advice.')
  })

  it('触发事实句：R3 一级数据、R5 分位与爆仓用读者人话，不露内部键', () => {
    const pce = intradayAnomalySentenceOf(anomalyOf({
      ruleId: 'R3', asset: 'market',
      facts: { title: '美国 11 月 PCE', actual: '3.1%', consensus: '2.8%', scheduledAt: '2026-12-26T13:30:00.000Z' }
    }), 'zh-CN', 'Asia/Shanghai')
    expect(pce).toBe('21:30 美国 11 月 PCE 发布：实际 3.1%，共识 2.8%')
    expect(pce).not.toContain('R3')

    const percentile = intradayAnomalySentenceOf(anomalyOf({
      ruleId: 'R5', asset: 'btc', observedValue: 96,
      facts: { fundingRatePercentile: 96, hitMetrics: 'fundingRatePercentile' }
    }), 'zh-CN', 'Asia/Shanghai')
    expect(percentile).toBe('BTC 资金费率到了近期最高 5% 区间')

    const liquidation = intradayAnomalySentenceOf(anomalyOf({
      ruleId: 'R5', asset: 'eth', observedValue: 10000,
      facts: { liquidationTotalUsd: 10000, liquidationSampleCount: 40, liquidationP99Usd: 100 }
    }), 'zh-CN', 'Asia/Shanghai')
    expect(liquidation).toBe('ETH 1 小时爆仓到了近期最高区间（10,000 美元）')
    expect(liquidation).not.toContain('99')
    expect(liquidation).not.toContain('分位')
  })

  it('复判没产出时不编四段：没有 watchNext 行，也不含结论', () => {
    const review = reviewOf(1)
    const copy = intradayAlertPushCopyOf({
      revision: revisionOf(1),
      review: { ...review, output: undefined },
      anomalies: [anomalyOf({})],
      timeZone: 'Asia/Shanghai'
    })
    expect(copy['zh-CN'].body).not.toContain('接下来盯')
    expect(copy['zh-CN'].body).toContain('复判：原判断没有改')
  })
})
