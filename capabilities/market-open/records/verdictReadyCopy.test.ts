import { describe, expect, it } from 'vitest'

import type { AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { DerivationSnapshot } from './dailyStrategyDerivation'
import type { RecordRevision } from '../contracts/verdictRecord'
import { verdictReadyPushCopyOf } from './verdictReadyCopy'

const AS_OF = '2026-12-26T00:00:00.000Z'

function fact(subject: string, metric: string, value: number | string, extra: Partial<AgentFact> = {}): AgentFact {
  return {
    factId: `f-${subject}-${metric}`, domain: 'macro', subject, metric, value, unit: null,
    sourceId: 'source', sourceLabel: '来源', observedAt: AS_OF, asOf: AS_OF,
    freshness: 'fresh', comparability: 'comparable', evidenceRefId: extra.evidenceRefId ?? null,
    ...extra
  }
}

function snapshotOf(facts: AgentFact[], caveats: readonly string[] = []): DerivationSnapshot {
  return { id: 'snap-1', snapshotHash: 'hash-1', asOf: AS_OF, facts, missingDomains: [], caveats } as unknown as DerivationSnapshot
}

function revisionOf(overrides: Partial<RecordRevision> = {}): RecordRevision {
  return {
    recordId: 'zodiac-rooster:open08:2026-12-26', slotKey: 'zodiac-rooster:open08:2026-12-26', version: 1,
    publishedAt: '2026-12-26T00:00:00.000Z', scheduledFor: '2026-12-26T00:00:00.000Z', dataCutoff: AS_OF,
    runId: 'run-1', snapshot: { id: 'snap-1', sha256: 'hash-1' },
    instruments: [
      {
        instrument: 'btc', priceBasis: { sourceId: 'binance-spot-market', symbol: 'BTCUSDT', kind: 'spot', quoteCurrency: 'USDT' },
        startPrice: 90000,
        sigma20d: { value: 0.024, sampleCount: 21, method: 'utc-day-close-returns-20d-v1', fromDay: '2026-11-25', toDay: '2026-12-25', resolution: '1h' },
        neutralReturnBand: { upper: 0.012, lower: -0.012 },
        keyLevels: { above: { price: 93000, basis: '24h-high', observedAt: AS_OF }, below: { price: 88000, basis: '24h-low', observedAt: AS_OF } },
        confidence: 'low', confidenceReasons: [{ code: 'few-support', supportDomains: 1, opposeDomains: 0 }],
        horizons: [{
          horizon: '24h', direction: 'bearish', noCallReason: null, allocation: 'normal', expiresAt: '2026-12-27T00:00:00.000Z',
          invalidation: [{
            condition: { kind: 'price', instrument: 'btc', confirmation: '1h-close', comparator: 'above', levelRef: '24h-high', windowEnd: '2026-12-27T00:00:00.000Z' },
            resolvedLevel: 93000
          }],
          watchpoints: [{ text: '盯', windowEnd: '2026-12-27T00:00:00.000Z' }]
        }, { horizon: '7d', direction: 'bearish', noCallReason: null, allocation: null, expiresAt: '2027-01-02T00:00:00.000Z', invalidation: [], watchpoints: [] },
          { horizon: '30d', direction: 'bearish', noCallReason: null, allocation: null, expiresAt: '2027-01-25T00:00:00.000Z', invalidation: [], watchpoints: [] }],
        why: { text: '实际利率与美元走强、ETF 净流出' },
        counterEvidence: { text: '反证', readingRefs: [] }, weighBack: '权衡', flipConditions: [],
        changeSinceLast: { state: 'present', verdict: 'changed', changed: ['direction'], why: '改口', readingRefs: [] }
      },
      {
        instrument: 'eth', priceBasis: { sourceId: 'binance-spot-market', symbol: 'ETHUSDT', kind: 'spot', quoteCurrency: 'USDT' },
        startPrice: 3000,
        sigma20d: { value: null, sampleCount: 0, method: 'utc-day-close-returns-20d-v1', fromDay: '', toDay: '', resolution: null, missingReason: 'sigma-unavailable' },
        neutralReturnBand: null,
        keyLevels: { above: { price: 3180, basis: '24h-high', observedAt: AS_OF }, below: null },
        confidence: null, confidenceReasons: [],
        horizons: [{
          horizon: '24h', direction: 'no-call', noCallReason: { by: 'code', codes: ['sigma-unavailable'] }, allocation: null, expiresAt: '2026-12-27T00:00:00.000Z',
          invalidation: [], watchpoints: []
        }, { horizon: '7d', direction: 'no-call', noCallReason: { by: 'code', codes: ['sigma-unavailable'] }, allocation: null, expiresAt: '2027-01-02T00:00:00.000Z', invalidation: [], watchpoints: [] },
          { horizon: '30d', direction: 'no-call', noCallReason: { by: 'code', codes: ['sigma-unavailable'] }, allocation: null, expiresAt: '2027-01-25T00:00:00.000Z', invalidation: [], watchpoints: [] }],
        why: { text: '随大盘' }, counterEvidence: { text: '反证', readingRefs: [] }, weighBack: '权衡', flipConditions: [],
        changeSinceLast: { state: 'first' }
      }
    ],
    transmission: { links: [{ text: '环1', readingRefs: [] }, { text: '环2', readingRefs: [] }], dominantDriver: { text: '主导', readingRefs: [] } },
    ...overrides
  }
}

describe('开盘定调推送文案（产品 §17）', () => {
  it('正常 + 改口 + 今天不判断 + 今日关注 + 有多确定；不写解释段/内部字段', () => {
    const facts: AgentFact[] = [
      fact('BTC', 'previous-call-direction-24h', 'bullish'),
      fact('ETH', 'previous-call-direction-24h', 'range'),
      fact('economic-indicator', 'event-name', 'us.pce', { subjectLabel: '美国 11 月 PCE', evidenceRefId: 'macro-calendar:x:ev1' }),
      fact('economic-indicator', 'scheduled-at', '2026-12-26T13:30:00.000Z', { subjectLabel: '美国 11 月 PCE', evidenceRefId: 'macro-calendar:x:ev1' }),
      fact('economic-indicator', 'importance', 'high', { subjectLabel: '美国 11 月 PCE', evidenceRefId: 'macro-calendar:x:ev1' })
    ]
    const copy = verdictReadyPushCopyOf({ revision: revisionOf(), snapshot: snapshotOf(facts), timeZone: 'Asia/Shanghai', lateMinutes: 0 })
    const zh = copy['zh-CN']
    expect(zh.title).toBe('🐔 酉鸡 · 开盘定调 · 12-26 08:00')
    expect(zh.body.split('\n')).toEqual([
      '看多久 24 小时',
      'BTC 看跌 · 投入照常 · 1 小时收在 93,000 以上就不算数',
      '上方 93,000 · 下方 88,000',
      '为什么这么看：实际利率与美元走强、ETF 净流出',
      '和上次比：改口（上次看涨）',
      'ETH 今天不判断 · 原因：波动数据不够',
      '上方 3,180',
      '有多确定：BTC 低',
      '今日关注：21:30 美国 11 月 PCE（一级）',
      '仅供参考，不构成投资建议'
    ])
    expect(zh.body).not.toContain('快照')
    const en = copy['en-US']
    expect(en.title).toBe('🐔 Rooster · Opening Call · 12-26 08:00')
    expect(en.body.split('\n')).toEqual([
      'How long: 24 hours',
      'BTC Bearish · size: as usual · no longer counts if a 1-hour close is above 93,000',
      'Upper 93,000 · Lower 88,000',
      'Why this call: 实际利率与美元走强、ETF 净流出',
      'vs last call: Flipped (was Bullish)',
      'ETH No call today · reason: not enough volatility data',
      'Upper 3,180',
      'How sure: BTC Low',
      "Today's focus: 21:30 美国 11 月 PCE (Tier 1)",
      'For reference only; not investment advice.'
    ])
  })

  it('迟到/手动刷新标题；日程读不到 vs 确实没有；无一级日程', () => {
    const late = verdictReadyPushCopyOf({
      revision: revisionOf({ publishedAt: '2026-12-26T00:12:00.000Z' }), snapshot: snapshotOf([]), timeZone: 'Asia/Shanghai', lateMinutes: 12
    })
    expect(late['zh-CN'].title).toBe('🐔 酉鸡 · 开盘定调 · 12-26 08:12 · 晚 12 分钟')
    expect(late['zh-CN'].body.split('\n')).toContain('今日关注：今天没有重要日程')

    const manual = verdictReadyPushCopyOf({
      revision: revisionOf({ version: 2, manualRefresh: true, publishedAt: '2026-12-26T03:00:00.000Z' }),
      snapshot: snapshotOf([], ['macro-calendar-unavailable']), timeZone: 'Asia/Shanghai', lateMinutes: 0
    })
    expect(manual['zh-CN'].title).toBe('🐔 酉鸡 · 开盘定调 · 12-26 11:00 · 手动刷新 · 第 2 版')
    expect(manual['zh-CN'].body.split('\n')).toContain('今日关注：日程没读到')
    expect(manual['en-US'].title).toBe('🐔 Rooster · Opening Call · 12-26 11:00 · Manual refresh · Version 2')

    // 手动刷新即使距 08:00 很远也不标「晚 X 分钟」
    const manualLate = verdictReadyPushCopyOf({
      revision: revisionOf({ version: 2, manualRefresh: true, publishedAt: '2026-12-26T03:00:00.000Z' }),
      snapshot: snapshotOf([]), timeZone: 'Asia/Shanghai', lateMinutes: 241
    })
    expect(manualLate['zh-CN'].title).toBe('🐔 酉鸡 · 开盘定调 · 12-26 11:00 · 手动刷新 · 第 2 版')
    expect(manualLate['zh-CN'].title).not.toContain('晚')
    expect(manualLate['en-US'].title).not.toContain('late')
  })

  it('只有日期的一级日程不丢：按读者时区今天/明天写「今天/明天」不补时刻，不误报没有日程', () => {
    const facts: AgentFact[] = [
      fact('economic-indicator', 'event-name', 'us.pce', { subjectLabel: '美国 11 月 PCE', evidenceRefId: 'macro-calendar:x:date-only' }),
      fact('economic-indicator', 'scheduled-date', '2026-12-27', { subjectLabel: '美国 11 月 PCE', evidenceRefId: 'macro-calendar:x:date-only' }),
      fact('economic-indicator', 'importance', 'high', { subjectLabel: '美国 11 月 PCE', evidenceRefId: 'macro-calendar:x:date-only' })
    ]
    const copy = verdictReadyPushCopyOf({
      revision: revisionOf(), snapshot: snapshotOf(facts), timeZone: 'Asia/Shanghai', lateMinutes: 0
    })
    expect(copy['zh-CN'].body.split('\n')).toContain('今日关注：明天 美国 11 月 PCE（一级）')
    expect(copy['en-US'].body.split('\n')).toContain("Today's focus: tomorrow 美国 11 月 PCE (Tier 1)")
    expect(copy['zh-CN'].body).not.toContain('今天没有重要日程')
  })

  it('已发布的一级日程不再进今日关注：有 actual 或已 released 的跳过，其余照常', () => {
    const publishedByActual: AgentFact[] = [
      fact('economic-indicator', 'event-name', 'us.pce', { subjectLabel: '美国 11 月 PCE', evidenceRefId: 'macro-calendar:x:actual' }),
      fact('economic-indicator', 'scheduled-date', '2026-12-27', { evidenceRefId: 'macro-calendar:x:actual' }),
      fact('economic-indicator', 'importance', 'high', { evidenceRefId: 'macro-calendar:x:actual' }),
      fact('economic-indicator', 'actual', '2.4%', { evidenceRefId: 'macro-calendar:x:actual' })
    ]
    const onlyPublished = verdictReadyPushCopyOf({
      revision: revisionOf(), snapshot: snapshotOf(publishedByActual), timeZone: 'Asia/Shanghai', lateMinutes: 0
    })
    expect(onlyPublished['zh-CN'].body.split('\n')).toContain('今日关注：今天没有重要日程')

    const publishedByLifecycle: AgentFact[] = [
      fact('economic-indicator', 'event-name', 'us.pce', { subjectLabel: '美国 11 月 PCE', evidenceRefId: 'macro-calendar:x:released' }),
      fact('economic-indicator', 'scheduled-date', '2026-12-27', { evidenceRefId: 'macro-calendar:x:released' }),
      fact('economic-indicator', 'importance', 'high', { evidenceRefId: 'macro-calendar:x:released' }),
      fact('economic-indicator', 'lifecycle-state', 'released', { evidenceRefId: 'macro-calendar:x:released' })
    ]
    const withUpcoming: AgentFact[] = [
      ...publishedByLifecycle,
      fact('economic-indicator', 'event-name', 'us.gdp', { subjectLabel: '美国三季度 GDP', evidenceRefId: 'macro-calendar:x:upcoming' }),
      fact('economic-indicator', 'scheduled-date', '2026-12-27', { evidenceRefId: 'macro-calendar:x:upcoming' }),
      fact('economic-indicator', 'importance', 'high', { evidenceRefId: 'macro-calendar:x:upcoming' })
    ]
    const mixed = verdictReadyPushCopyOf({
      revision: revisionOf(), snapshot: snapshotOf(withUpcoming), timeZone: 'Asia/Shanghai', lateMinutes: 0
    })
    expect(mixed['zh-CN'].body.split('\n')).toContain('今日关注：明天 美国三季度 GDP（一级）')
    expect(mixed['zh-CN'].body).not.toContain('美国 11 月 PCE')
  })
})
