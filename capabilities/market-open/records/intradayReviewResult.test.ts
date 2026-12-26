import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { configureMarketOpenRuntime, currentMarketOpenVerdictStore } from '../entry/configureMarketOpenRuntime'
import { intradayEventGroupIdOf, intradayTriggerEventKeyOf } from '../contracts/triggerKeys'
import type { IntradayAnomaly, IntradayReview, RecordRevision } from '../contracts/verdictRecord'
import { recordIntradayReviewResult } from './intradayReviewResult'
import { marketRuntimeLine } from '../../briefing/analysis/marketRuntimeLine'

let dispose: (() => void) | undefined
let dir: string | undefined

afterEach(() => {
  dispose?.()
  dispose = undefined
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  dir = undefined
})

const PUBLISHED = '2026-12-26T08:00:00.000Z'

function revisionOf(): RecordRevision {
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
      { horizon: '24h' as const, direction: 'bearish' as const, allocation: 'normal' as const, noCallReason: null, expiresAt: '2026-12-27T08:00:00.000Z', invalidation: [], watchpoints: [] },
      { horizon: '7d' as const, direction: 'range' as const, allocation: null, noCallReason: null, expiresAt: '2027-01-02T08:00:00.000Z', invalidation: [], watchpoints: [] },
      { horizon: '30d' as const, direction: 'range' as const, allocation: null, noCallReason: null, expiresAt: '2027-01-25T08:00:00.000Z', invalidation: [], watchpoints: [] }
    ],
    why: { text: '测试', readingRefs: [] }
  }
  return {
    recordId: 'zodiac-rooster:open08:2026-12-26',
    slotKey: 'zodiac-rooster:open08:2026-12-26',
    version: 1,
    publishedAt: PUBLISHED,
    scheduledFor: PUBLISHED,
    dataCutoff: PUBLISHED,
    runId: 'run-1',
    snapshot: { id: 'snap', sha256: 'hash' },
    instruments: [instrument]
  }
}

function anomalyOf(reviewId: string): IntradayAnomaly {
  return {
    anomalyId: 'a1',
    recordId: 'zodiac-rooster:open08:2026-12-26',
    version: 1,
    ruleId: 'R2',
    ruleVersion: 'intraday-anomalies.v1',
    asset: 'btc',
    triggerKey: '2026-12-26T09:00:00.000Z',
    dedupeKey: 'k1',
    createdAt: '2026-12-26T09:05:00.000Z',
    closeAt: '2026-12-26T09:00:00.000Z',
    observedAt: '2026-12-26T09:00:00.000Z',
    observedValue: 93100,
    reviewId,
    facts: { close: 93100, level: 93000, side: 'above' }
  }
}

function setupHarness() {
  dir = mkdtempSync(join(tmpdir(), 'mo-review-'))
  const store = { current: undefined as ReturnType<typeof currentMarketOpenVerdictStore> }
  const submit = vi.fn(async () => ({ kind: 'accepted' }))
  const configured = configureMarketOpenRuntime({
    now: () => '2026-12-26T09:10:00.000Z',
    dataDir: dir,
    readPorts: { get: () => undefined },
    notifications: { submit: submit as never },
    log: () => undefined
  })
  dispose = configured?.dispose
  store.current = currentMarketOpenVerdictStore()
  return { configured, submit }
}

const reviewShape = {
  schemaVersion: 1 as const,
  happened: { text: 'BTC 1 小时收在关键位上方', readingRefs: ['f1'] },
  implication: { text: '原判断仍可维持', readingRefs: ['f2'] },
  standing: [{ instrument: 'btc' as const, value: 'holds' as const }],
  watchNext: { text: '继续盯资金费率' }
}

describe('盘中复判写回原记录版本', () => {
  it('成功写回复判条目：不改 RecordRevision、不出新版、不改判断状态', () => {
    setupHarness()
    const store = currentMarketOpenVerdictStore()!
    expect(store.appendRevision(revisionOf())).toBe('inserted')
    const reviewId = 'mi-ir-1'
    const review: IntradayReview = {
      reviewId,
      anomalyIds: ['a1'],
      recordId: 'zodiac-rooster:open08:2026-12-26',
      version: 1,
      triggerKey: 'btc:2026-12-26T09:05:00.000Z',
      assetScope: 'btc',
      analysisRunId: null,
      status: 'pending',
      createdAt: '2026-12-26T09:05:00.000Z'
    }
    expect(store.appendIntradayReview(review)).toBe('inserted')
    expect(store.appendIntradayAnomaly(anomalyOf(reviewId))).toBe('inserted')
    const revisionBefore = JSON.stringify(store.readRevision('zodiac-rooster:open08:2026-12-26', 1))
    const versionsBefore = store.versionsOf('zodiac-rooster:open08:2026-12-26').length

    const result = recordIntradayReviewResult({
      run: {
        id: 'run-r1',
        triggerEventKey: intradayTriggerEventKeyOf(reviewId),
        eventGroupId: intradayEventGroupIdOf(reviewId)
      },
      output: { intradayReview: reviewShape },
      now: '2026-12-26T09:11:00.000Z',
      dataCutoff: '2026-12-26T09:10:00.000Z'
    })
    expect(result.state).toBe('updated')
    expect(result.review).toMatchObject({
      status: 'succeeded',
      analysisRunId: 'run-r1',
      completedAt: '2026-12-26T09:11:00.000Z',
      dataCutoff: '2026-12-26T09:10:00.000Z'
    })
    expect(store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)[0]).toMatchObject({
      status: 'succeeded',
      output: reviewShape
    })
    expect(JSON.stringify(store.readRevision('zodiac-rooster:open08:2026-12-26', 1))).toBe(revisionBefore)
    expect(store.versionsOf('zodiac-rooster:open08:2026-12-26')).toHaveLength(versionsBefore)
    expect(store.latestRevisionOf('zodiac-rooster:open08:2026-12-26')?.instruments[0]?.horizons[0]?.direction).toBe('bearish')
    expect(store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])

    // 重复写回不产生第二条、返回 existing（调用方据此不重复推送）
    const second = recordIntradayReviewResult({
      run: { id: 'run-r1', triggerEventKey: intradayTriggerEventKeyOf(reviewId), eventGroupId: intradayEventGroupIdOf(reviewId) },
      output: { intradayReview: reviewShape },
      now: '2026-12-26T09:12:00.000Z'
    })
    expect(second.state).toBe('existing')
  })

  it('复判条目不存在 / 输出形状不合法 → 抛具名错误，不静默成功', () => {
    setupHarness()
    const store = currentMarketOpenVerdictStore()!
    store.appendRevision(revisionOf())
    expect(() => recordIntradayReviewResult({
      run: { id: 'run-r1', triggerEventKey: intradayTriggerEventKeyOf('missing'), eventGroupId: intradayEventGroupIdOf('missing') },
      output: { intradayReview: reviewShape },
      now: '2026-12-26T09:11:00.000Z'
    })).toThrow('market-open-intraday-review-missing')
    expect(() => recordIntradayReviewResult({
      run: { id: 'run-r1', triggerEventKey: null, eventGroupId: null },
      output: {},
      now: '2026-12-26T09:11:00.000Z'
    })).toThrow('market-open-intraday-output-invalid')
  })

  it('发布路径（marketRuntimeLine.persist）：复判成功写回并提交运行摘要，成功后推一条盘中异动', async () => {
    const { submit } = setupHarness()
    const store = currentMarketOpenVerdictStore()!
    store.appendRevision(revisionOf())
    const reviewId = 'mi-ir-persist'
    const review: IntradayReview = {
      reviewId,
      anomalyIds: ['a1'],
      recordId: 'zodiac-rooster:open08:2026-12-26',
      version: 1,
      triggerKey: 'btc:2026-12-26T09:05:00.000Z',
      assetScope: 'btc',
      analysisRunId: null,
      status: 'running',
      createdAt: '2026-12-26T09:05:00.000Z'
    }
    store.appendIntradayReview(review)
    store.appendIntradayAnomaly(anomalyOf(reviewId))
    const commitSuccessfulAnalysis = vi.fn()
    const run = {
      id: 'run-r1',
      analysisKind: 'market',
      analysisPhase: 'correction',
      eventGroupId: intradayEventGroupIdOf(reviewId),
      triggerKey: 'market-open.intraday-review',
      triggerEventKey: intradayTriggerEventKeyOf(reviewId),
      queuedAt: '2026-12-26T09:05:00.000Z'
    } as never
    await marketRuntimeLine.persist(run, { intradayReview: reviewShape } as never, {
      repository: {
        getEventGroup: () => ({ id: intradayEventGroupIdOf(reviewId), currentSummaryId: null }),
        latestSummaryVersion: () => 0,
        commitSuccessfulAnalysis
      },
      snapshot: { asOf: '2026-12-26T09:10:00.000Z' },
      now: '2026-12-26T09:11:00.000Z',
      idFactory: () => 'id-1',
      proseLanguage: 'zh-CN',
      timeZone: 'Asia/Shanghai'
    } as never)
    expect(commitSuccessfulAnalysis).toHaveBeenCalledTimes(1)
    const stored = store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)[0]!
    expect(stored.status).toBe('succeeded')
    expect(submit).toHaveBeenCalledTimes(1)
    const request = (submit.mock.calls[0] as unknown[])[0] as { eventTypeId: string; rendered: Record<string, { title: string }>; dedupeVars: { vars: Record<string, string> } }
    expect(request.eventTypeId).toBe('market-intelligence.market-open.intraday.alert')
    expect(request.dedupeVars.vars).toEqual({ recordId: 'zodiac-rooster:open08:2026-12-26', version: '1', reviewId })
    expect(request.rendered['zh-CN']!.title).toContain('盘中异动')
  })

  it('发布路径：复判失败（输出形状不合法）不写成功、不推盘中异动', async () => {
    const { submit } = setupHarness()
    const store = currentMarketOpenVerdictStore()!
    store.appendRevision(revisionOf())
    const reviewId = 'mi-ir-bad'
    store.appendIntradayReview({
      reviewId,
      anomalyIds: ['a1'],
      recordId: 'zodiac-rooster:open08:2026-12-26',
      version: 1,
      triggerKey: 'btc:2026-12-26T09:05:00.000Z',
      assetScope: 'btc',
      analysisRunId: null,
      status: 'running',
      createdAt: '2026-12-26T09:05:00.000Z'
    })
    store.appendIntradayAnomaly(anomalyOf(reviewId))
    const commitSuccessfulAnalysis = vi.fn()
    await expect(marketRuntimeLine.persist({
      id: 'run-r1',
      analysisKind: 'market',
      analysisPhase: 'correction',
      eventGroupId: intradayEventGroupIdOf(reviewId),
      triggerKey: 'market-open.intraday-review',
      triggerEventKey: intradayTriggerEventKeyOf(reviewId),
      queuedAt: '2026-12-26T09:05:00.000Z'
    } as never, {} as never, {
      repository: {
        getEventGroup: () => ({ id: intradayEventGroupIdOf(reviewId), currentSummaryId: null }),
        latestSummaryVersion: () => 0,
        commitSuccessfulAnalysis
      },
      snapshot: { asOf: '2026-12-26T09:10:00.000Z' },
      now: '2026-12-26T09:11:00.000Z',
      idFactory: () => 'id-1',
      proseLanguage: 'zh-CN',
      timeZone: 'Asia/Shanghai'
    } as never)).rejects.toThrow('market-open-intraday-output-invalid')
    expect(commitSuccessfulAnalysis).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
    expect(store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)[0]!.status).toBe('running')
  })
})
