import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type {
  InstrumentVerdict,
  IntradayAnomaly,
  InvalidationCondition,
  RecordRevision,
  ResolvedInvalidation
} from '../contracts/verdictRecord'
import { intradayEventGroupIdOf, intradayTriggerEventKeyOf } from '../contracts/triggerKeys'
import { createMarketOpenVerdictStore, type MarketOpenVerdictStore } from '../store/marketOpenVerdictStore'
import { createVerdictWatcher, type VerdictWatchRunRow } from './verdictWatch'
import type { ConfirmedReading } from './watchableReadingReaders'

const PUBLISHED = '2026-12-26T08:00:00.000Z'
const EXPIRES = '2026-12-27T08:00:00.000Z'
const HOUR = 60 * 60 * 1_000

function priceCondition(overrides: Partial<Extract<InvalidationCondition, { kind: 'price' }>> = {}): Extract<InvalidationCondition, { kind: 'price' }> {
  return {
    kind: 'price',
    instrument: 'btc',
    confirmation: '1h-close',
    comparator: 'above',
    levelRef: '24h-high',
    windowEnd: EXPIRES,
    ...overrides
  }
}

function resolved(
  condition: InvalidationCondition,
  resolvedLevel?: number,
  baseline?: number
): ResolvedInvalidation {
  return {
    condition,
    ...(resolvedLevel === undefined ? {} : { resolvedLevel }),
    ...(baseline === undefined ? {} : { baseline: { value: baseline, observedAt: PUBLISHED, sourceId: 's' } })
  }
}

function instrumentOf(
  instrument: 'btc' | 'eth',
  input: Readonly<{
    publishedAt?: string
    direction?: 'bullish' | 'bearish' | 'range' | 'no-call'
    invalidation?: readonly ResolvedInvalidation[]
    sigma?: number | null
    above?: number | null
    below?: number | null
    startPrice?: number
  }> = {}
): InstrumentVerdict {
  const publishedAt = input.publishedAt ?? PUBLISHED
  const direction = input.direction ?? (instrument === 'btc' ? 'bearish' : 'range')
  const expiresAt = new Date(Date.parse(publishedAt) + 24 * HOUR).toISOString()
  const defaultAbove = instrument === 'btc' ? 93000 : 3200
  const defaultBelow = instrument === 'btc' ? 89000 : 2900
  const startPrice = input.startPrice ?? (instrument === 'btc' ? 90000 : 3000)
  const sigmaValue = input.sigma === undefined ? (instrument === 'btc' ? 0.024 : 0.02) : input.sigma
  return {
    instrument,
    priceBasis: {
      sourceId: 'binance-spot-market',
      symbol: instrument === 'btc' ? 'BTCUSDT' : 'ETHUSDT',
      kind: 'spot',
      quoteCurrency: 'USDT'
    },
    startPrice,
    sigma20d: {
      value: sigmaValue,
      sampleCount: sigmaValue === null ? 0 : 20,
      method: 'utc-day-close-returns-20d-v1',
      fromDay: '2026-12-01',
      toDay: '2026-12-21',
      resolution: '5m',
      ...(sigmaValue === null ? { missingReason: 'sigma-unavailable' } : {})
    },
    neutralReturnBand: sigmaValue === null ? null : { upper: sigmaValue * 0.5, lower: -sigmaValue * 0.5 },
    keyLevels: {
      above: (input.above === null ? null : input.above ?? defaultAbove) === null
        ? null
        : { price: input.above ?? defaultAbove, basis: '24h-high', observedAt: publishedAt },
      below: (input.below === null ? null : input.below ?? defaultBelow) === null
        ? null
        : { price: input.below ?? defaultBelow, basis: '24h-low', observedAt: publishedAt }
    },
    confidence: 'medium',
    confidenceReasons: [],
    horizons: [
      {
        horizon: '24h',
        direction,
        allocation: direction === 'no-call' ? null : 'normal',
        noCallReason: direction === 'no-call' ? { by: 'model', text: '不判断' } : null,
        expiresAt,
        invalidation: input.invalidation ?? [],
        watchpoints: []
      },
      {
        horizon: '7d',
        direction: 'range',
        allocation: null,
        noCallReason: null,
        expiresAt: new Date(Date.parse(publishedAt) + 7 * 24 * HOUR).toISOString(),
        invalidation: [],
        watchpoints: []
      },
      {
        horizon: '30d',
        direction: 'range',
        allocation: null,
        noCallReason: null,
        expiresAt: new Date(Date.parse(publishedAt) + 30 * 24 * HOUR).toISOString(),
        invalidation: [],
        watchpoints: []
      }
    ],
    why: { text: '测试', readingRefs: [] }
  }
}

function revisionOf(input: Readonly<{
  version?: number
  publishedAt?: string
  btc?: Readonly<Parameters<typeof instrumentOf>[1]>
  eth?: Readonly<Parameters<typeof instrumentOf>[1]>
  snapshotId?: string
}> = {}): RecordRevision {
  const publishedAt = input.publishedAt ?? PUBLISHED
  const version = input.version ?? 1
  return {
    recordId: 'zodiac-rooster:open08:2026-12-26',
    slotKey: 'zodiac-rooster:open08:2026-12-26',
    version,
    publishedAt,
    scheduledFor: '2026-12-26T08:00:00.000Z',
    dataCutoff: publishedAt,
    runId: `run-${version}`,
    snapshot: { id: input.snapshotId ?? `snap-${version}`, sha256: 'hash' },
    instruments: [
      instrumentOf('btc', { publishedAt, ...(input.btc ?? {}) }),
      instrumentOf('eth', { publishedAt, ...(input.eth ?? {}) })
    ]
  }
}

function macroFacts(name: string, scheduledAt: string, importance = 'high', evidenceRefId = 'evt-1') {
  return [
    { domain: 'macro', metric: 'event-name', value: name, evidenceRefId, observedAt: PUBLISHED, sourceId: 'cal', subject: 'economic-indicator' },
    { domain: 'macro', metric: 'scheduled-at', value: scheduledAt, evidenceRefId, observedAt: PUBLISHED, sourceId: 'cal', subject: 'economic-indicator' },
    { domain: 'macro', metric: 'importance', value: importance, evidenceRefId, observedAt: PUBLISHED, sourceId: 'cal', subject: 'economic-indicator' }
  ]
}

function liquidationBars(latestBucketAt: string, latestTotalUsd: number, historyCount = 40, historyTotalUsd = 100) {
  const latestMs = Date.parse(latestBucketAt)
  const bars = [] as Array<{ bucketAt: string; longUsd: number; shortUsd: number }>
  for (let index = historyCount; index >= 1; index -= 1) {
    const bucketAt = new Date(latestMs - index * HOUR).toISOString()
    bars.push({ bucketAt, longUsd: historyTotalUsd / 2, shortUsd: historyTotalUsd / 2 })
  }
  bars.push({ bucketAt: latestBucketAt, longUsd: latestTotalUsd / 2, shortUsd: latestTotalUsd / 2 })
  return bars
}

type HarnessOptions = Readonly<{
  now?: string
  macroReleases?: unknown
  percentiles?: unknown
  liquidation?: Readonly<Record<'btc' | 'eth', unknown>>
  snapshot?: Readonly<{ facts?: readonly unknown[] }>
  runRows?: VerdictWatchRunRow[]
}>

function setup(options: HarnessOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mo-watch-'))
  const store = createMarketOpenVerdictStore(join(dir, 'market-open.sqlite'))
  let now = options.now ?? '2026-12-26T09:05:00.000Z'
  const closed = new Map<string, number>()
  const live = new Map<string, number>()
  const confirmed = new Map<string, ConfirmedReading>()
  const groups = new Map<string, unknown>()
  const runs: VerdictWatchRunRow[] = [...(options.runRows ?? [])]
  const notifyInvalidated = vi.fn(async () => ({ kind: 'accepted' }))
  const notifyIntraday = vi.fn(async () => ({ kind: 'accepted' }))
  const enqueue = vi.fn(async () => ({ eventGroupId: 'g', queued: true as const }))
  const logs: Array<{ level: string; event: string }> = []
  const watcher = createVerdictWatcher({
    now: () => now,
    timeZone: () => 'Asia/Shanghai',
    store,
    readClosedPrice: vi.fn(async (instrument, closeAt) => {
      const price = closed.get(`${instrument}|${closeAt}`)
      return price === undefined
        ? { ok: false as const, reason: 'no-bar-at-or-before' as const }
        : { ok: true as const, price, observedAt: closeAt, sourceId: 'binance-spot-market' }
    }),
    readLivePrice: vi.fn(async (instrument) => {
      const price = live.get(instrument)
      return price === undefined
        ? { ok: false as const, reason: 'not-wired' as const }
        : { ok: true as const, price, observedAt: now }
    }),
    readMacroReleases: options.macroReleases === undefined ? undefined : async () => options.macroReleases,
    readPercentileExtras: options.percentiles === undefined ? undefined : async () => options.percentiles,
    readLiquidationBars: options.liquidation === undefined
      ? undefined
      : async ({ asset }) => options.liquidation![asset],
    getSnapshot: options.snapshot === undefined ? undefined : () => options.snapshot,
    readConfirmedReading: async (reading) => confirmed.get(`${reading.capability}:${reading.metric}:${reading.subject}`),
    repository: {
      listRuns: () => runs,
      getEventGroup: (id) => groups.get(id),
      appendEventGroup: (group) => { groups.set((group as { id: string }).id, group) }
    },
    requestGroupCorrection: enqueue,
    notifyVerdictInvalidated: notifyInvalidated,
    notifyIntradayAlert: notifyIntraday,
    log: (level, event) => { logs.push({ level, event }) }
  })
  return {
    dir,
    store,
    watcher,
    closed,
    live,
    runs,
    groups,
    notifyInvalidated,
    notifyIntraday,
    enqueue,
    logs,
    setNow: (value: string) => { now = value },
    setClose: (instrument: 'btc' | 'eth', closeAt: string, price: number) => { closed.set(`${instrument}|${closeAt}`, price) },
    setLive: (instrument: 'btc' | 'eth', price: number) => { live.set(instrument, price) },
    setConfirmed: (capability: string, metric: string, subject: string, reading: ConfirmedReading) => {
      confirmed.set(`${capability}:${metric}:${subject}`, reading)
    },
    revision: (rev: RecordRevision) => store.appendRevision(rev),
    cleanup: () => { store.close(); rmSync(dir, { recursive: true, force: true }) }
  }
}

let cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups) cleanup()
  cleanups = []
})
function harness(options?: HarnessOptions) {
  const created = setup(options)
  cleanups.push(created.cleanup)
  return created
}

describe('失效监听（失效优先 / 1h-close / 含边界 / undetermined）', () => {
  it('盘中插针不算失效：1h-close 只在整点收线后判，不以现价判', async () => {
    const h = harness()
    const condition = priceCondition({ comparator: 'above', levelRef: '24h-high' })
    h.revision(revisionOf({ btc: { invalidation: [resolved(condition, 93000)] } }))
    h.setNow('2026-12-26T09:05:00.000Z')
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 92500)
    h.setLive('btc', 99000)
    const result = await h.watcher.runTick()
    expect(result.invalidated).toEqual([])
    expect(h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
    expect(h.notifyInvalidated).not.toHaveBeenCalled()
    const checks = h.store.listInvalidationChecks('zodiac-rooster:open08:2026-12-26', 1)
    expect(checks.find((check) => check.conditionIndex === 0 && check.instrument === 'btc')).toMatchObject({
      state: 'not-met',
      observedAt: '2026-12-26T09:00:00.000Z'
    })
  })

  it('恰好等于阈值算命中（含边界），触发时刻为整点收线时刻', async () => {
    const h = harness()
    const condition = priceCondition({ comparator: 'above', levelRef: '24h-high' })
    h.revision(revisionOf({ btc: { invalidation: [resolved(condition, 93000)] } }))
    h.setNow('2026-12-26T09:05:00.000Z')
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 93000)
    const result = await h.watcher.runTick()
    expect(result.invalidated).toHaveLength(1)
    const events = h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      instrument: 'btc',
      conditionIndex: 0,
      confirmation: '1h-close',
      triggeredAt: '2026-12-26T09:00:00.000Z',
      closeAt: '2026-12-26T09:00:00.000Z',
      observedValue: 93000
    })
    expect(h.notifyInvalidated).toHaveBeenCalledTimes(1)
  })

  it('下边界 ≤ 含边界', async () => {
    const h = harness()
    const condition = priceCondition({ comparator: 'below', levelRef: '24h-low' })
    h.revision(revisionOf({ btc: { invalidation: [resolved(condition, 89000)] } }))
    h.setNow('2026-12-26T09:05:00.000Z')
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 89000)
    await h.watcher.runTick()
    expect(h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toHaveLength(1)
  })

  it('未到收线 / 读不到收线为 undetermined，不当失效', async () => {
    const h = harness()
    const condition = priceCondition()
    h.revision(revisionOf({ btc: { invalidation: [resolved(condition, 93000)] } }))
    h.setNow('2026-12-26T08:30:00.000Z') // 当根 1h 还没收
    await h.watcher.runTick()
    let checks = h.store.listInvalidationChecks('zodiac-rooster:open08:2026-12-26', 1)
    // 未收线是正常等待：不落求值行，页面不把它当「暂时查不到」。
    expect(checks.find((check) => check.instrument === 'btc')).toBeUndefined()
    expect(h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])

    h.setNow('2026-12-26T09:05:00.000Z')
    // 没有设置收线 → 读不到
    await h.watcher.runTick()
    checks = h.store.listInvalidationChecks('zodiac-rooster:open08:2026-12-26', 1)
    expect(checks.find((check) => check.instrument === 'btc' && check.conditionIndex === 0)?.state).toBe('undetermined')
    expect(h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
    expect(h.notifyInvalidated).not.toHaveBeenCalled()
  })

  it('同一根 1h 收线重复 tick 只判一次、只有一条事件一条通知', async () => {
    const h = harness()
    const condition = priceCondition()
    h.revision(revisionOf({ btc: { invalidation: [resolved(condition, 93000)] } }))
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 92500)
    h.setNow('2026-12-26T09:05:00.000Z')
    await h.watcher.runTick()
    const readsAfterFirst = (h.watcher as unknown)
    h.setNow('2026-12-26T09:06:00.000Z')
    await h.watcher.runTick()
    const checks = h.store.listInvalidationChecks('zodiac-rooster:open08:2026-12-26', 1)
    expect(checks.filter((check) => check.instrument === 'btc' && check.conditionIndex === 0)).toHaveLength(1)
    expect(h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
    void readsAfterFirst

    // 设为命中再 tick：只写一条事件、只通知一次
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 93500)
    h.setNow('2026-12-26T09:07:00.000Z')
    // 上一 tick 已判 not-met 的同一根收线不再重判 → 仍不命中（不因数据回补改写结论）
    await h.watcher.runTick()
    expect(h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
  })

  it('最早命中先赢：同拍多条条件命中只写编号最小的一条、一条通知', async () => {
    const h = harness()
    h.revision(revisionOf({
      btc: {
        invalidation: [
          resolved(priceCondition({ levelRef: '24h-high' }), 91000),
          resolved(priceCondition({ levelRef: '7d-high' }), 90000)
        ]
      }
    }))
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 92000)
    const result = await h.watcher.runTick()
    expect(result.invalidated).toEqual([
      { recordId: 'zodiac-rooster:open08:2026-12-26', version: 1, instrument: 'btc', conditionIndex: 0, inserted: true }
    ])
    expect(h.notifyInvalidated).toHaveBeenCalledTimes(1)
  })

  it('只监听最新版、到期后不监听；今天不判断不监听', async () => {
    const h = harness()
    const condition = priceCondition()
    // 旧版本有会命中的条件
    h.revision(revisionOf({ version: 1, publishedAt: '2026-12-25T08:00:00.000Z', btc: { invalidation: [resolved(condition, 93000)] } }))
    // 新版不设失效条件
    h.revision(revisionOf({ version: 2, publishedAt: '2026-12-26T08:00:00.000Z', btc: { invalidation: [] } }))
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 99999)
    await h.watcher.runTick()
    expect(h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
    expect(h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 2)).toEqual([])

    const h2 = harness()
    h2.revision(revisionOf({ btc: { invalidation: [resolved(condition, 93000)] } }))
    h2.setNow('2026-12-27T08:05:00.000Z') // 已到期
    h2.setClose('btc', '2026-12-27T08:00:00.000Z', 99999)
    await h2.watcher.runTick()
    expect(h2.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])

    const h3 = harness()
    h3.revision(revisionOf({ btc: { direction: 'no-call', invalidation: [] } }))
    h3.setClose('btc', '2026-12-26T09:00:00.000Z', 99999)
    await h3.watcher.runTick()
    expect(h3.notifyInvalidated).not.toHaveBeenCalled()
  })
})

describe('失效优先与异动规则', () => {
  it('同一标的同时命中失效与异动 → 只走失效，不起复判；其他标的照常', async () => {
    const h = harness()
    const btcCondition = priceCondition({ levelRef: '24h-high' })
    const ethCondition = priceCondition({ instrument: 'eth', levelRef: '24h-high' })
    h.revision(revisionOf({
      btc: { invalidation: [resolved(btcCondition, 93000)], above: 93000, below: 89000, sigma: 0.024 },
      eth: { invalidation: [resolved(ethCondition, 3500)], above: 3200, below: 2900, sigma: 0.02 }
    }))
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 94000)
    h.setClose('btc', '2026-12-26T08:00:00.000Z', 90000)
    h.setClose('eth', '2026-12-26T09:00:00.000Z', 3300)
    h.setClose('eth', '2026-12-26T08:00:00.000Z', 3600)
    const result = await h.watcher.runTick()
    const invalidated = h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)
    expect(invalidated.map((event) => event.instrument)).toEqual(['btc'])
    expect(result.invalidated.filter((entry) => entry.instrument === 'btc')).toHaveLength(1)
    const anomalies = h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)
    expect(anomalies.every((anomaly) => anomaly.asset === 'eth')).toBe(true)
    expect(anomalies.some((anomaly) => anomaly.asset === 'eth' && anomaly.ruleId === 'R2')).toBe(true)
    const reviews = h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)
    expect(reviews).toHaveLength(1)
    expect(reviews[0]!.assetScope).toBe('eth')
    expect(h.enqueue).toHaveBeenCalledTimes(1)
  })

  it('R1：1 小时收盘相对上一根收盘的 |r| >= 2σ/√24 命中；无 σ 不启用', async () => {
    const h = harness()
    h.revision(revisionOf({ btc: { above: 200000, below: 1000, sigma: 0.024 } }))
    h.setClose('btc', '2026-12-26T08:00:00.000Z', 90000)
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 91000)
    await h.watcher.runTick()
    const anomalies = h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)
    const r1 = anomalies.find((anomaly) => anomaly.ruleId === 'R1' && anomaly.asset === 'btc')
    expect(r1).toBeDefined()
    expect(r1!.triggerKey).toBe('2026-12-26T09:00:00.000Z')
    expect(r1!.facts?.returnPct).toBeCloseTo((91000 / 90000 - 1) * 100, 6)

    const h2 = harness()
    h2.revision(revisionOf({ btc: { above: 200000, below: 1000, sigma: null } }))
    h2.setClose('btc', '2026-12-26T08:00:00.000Z', 90000)
    h2.setClose('btc', '2026-12-26T09:00:00.000Z', 91000)
    await h2.watcher.runTick()
    expect(h2.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1).some((anomaly) => anomaly.ruleId === 'R1')).toBe(false)
  })

  it('R2：收线破冻结上下方价位（含边界），缺哪侧不判哪侧', async () => {
    const h = harness()
    h.revision(revisionOf({ btc: { above: 93000, below: null } }))
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 93000)
    await h.watcher.runTick()
    expect(h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1).find((anomaly) => anomaly.ruleId === 'R2' && anomaly.asset === 'btc')).toBeDefined()

    const h2 = harness()
    h2.revision(revisionOf({ btc: { above: null, below: 89000 } }))
    h2.setClose('btc', '2026-12-26T09:00:00.000Z', 89000)
    await h2.watcher.runTick()
    const r2 = h2.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1).find((anomaly) => anomaly.ruleId === 'R2' && anomaly.asset === 'btc')
    expect(r2?.facts?.side).toBe('below')
  })

  it('同拍同标的多条规则合并成一次复判；不同时点各自分析；同一异动只一次', async () => {
    const h = harness()
    h.revision(revisionOf({ btc: { above: 93000, below: 1000, sigma: 0.024 } }))
    h.setClose('btc', '2026-12-26T08:00:00.000Z', 90000)
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 94000) // R1 + R2 同时命中
    h.setNow('2026-12-26T09:05:00.000Z')
    await h.watcher.runTick()
    let anomalies = h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)
    expect(anomalies.map((anomaly) => anomaly.ruleId).sort()).toEqual(['R1', 'R2'])
    let reviews = h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)
    expect(reviews).toHaveLength(1)
    expect(reviews[0]!.assetScope).toBe('btc')
    expect(reviews[0]!.anomalyIds).toHaveLength(2)
    expect(h.enqueue).toHaveBeenCalledTimes(1)
    const [groupId, triggerKey, moduleId, retryOf, triggeredEventKey] = h.enqueue.mock.calls[0] as unknown as [string, string, undefined, undefined, string]
    expect(groupId).toBe(intradayEventGroupIdOf(reviews[0]!.reviewId))
    expect(triggerKey).toBe('market-open.intraday-review')
    expect(moduleId).toBeUndefined()
    expect(retryOf).toBeUndefined()
    expect(triggeredEventKey).toBe(intradayTriggerEventKeyOf(reviews[0]!.reviewId))
    expect(h.groups.get(groupId)).toMatchObject({ groupType: 'cross-asset', id: groupId })

    // 同一时点重复 tick：不再产生新异动/新复判/新入队
    h.setNow('2026-12-26T09:06:00.000Z')
    await h.watcher.runTick()
    anomalies = h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)
    expect(anomalies).toHaveLength(2)
    expect(h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)).toHaveLength(1)
    expect(h.enqueue).toHaveBeenCalledTimes(1)

    // 下一个小时（不同时点）：各自再分析一次（不设每日上限 / 冷却）
    h.setNow('2026-12-26T10:05:00.000Z')
    h.setClose('btc', '2026-12-26T10:00:00.000Z', 95000)
    await h.watcher.runTick()
    anomalies = h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)
    reviews = h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)
    expect(anomalies.some((anomaly) => anomaly.triggerKey === '2026-12-26T10:00:00.000Z')).toBe(true)
    expect(reviews).toHaveLength(2)
    expect(h.enqueue).toHaveBeenCalledTimes(2)
  })

  it('R3：只认冻结日程里的一级事件、actual ≠ consensus、缺 consensus 不触发、同一事件只一次', async () => {
    const baseOptions = {
      snapshot: { facts: macroFacts('美国 11 月 PCE', '2026-12-26T13:30:00.000Z') },
      macroReleases: {
        state: 'available',
        releases: [{
          releaseKey: 'us-pce|nov',
          title: '美国 11 月 PCE',
          importance: 'high',
          scheduledAt: '2026-12-26T13:30:00.000Z',
          releaseStatus: 'published',
          publishedAt: { state: 'present', value: '2026-12-26T13:30:05.000Z' },
          primaryMeasure: { actual: { state: 'present', value: '3.1%' }, consensus: { state: 'present', value: '2.8%' } }
        }]
      }
    }
    const h = harness({ ...baseOptions, now: '2026-12-26T13:35:00.000Z' })
    h.revision(revisionOf({ btc: { above: 200000, below: 1000 }, eth: { above: 4000, below: 1000 } }))
    await h.watcher.runTick()
    let anomalies = h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)
    const r3 = anomalies.find((anomaly) => anomaly.ruleId === 'R3')
    expect(r3).toMatchObject({ asset: 'market', triggerKey: 'release:us-pce|nov' })
    expect(r3!.facts).toMatchObject({ title: '美国 11 月 PCE', actual: '3.1%', consensus: '2.8%' })
    const reviews = h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)
    expect(reviews).toHaveLength(1)
    expect(reviews[0]!.assetScope).toBe('market')

    // 重复 tick：同一事件只一次
    h.setNow('2026-12-26T13:36:00.000Z')
    await h.watcher.runTick()
    anomalies = h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)
    expect(anomalies.filter((anomaly) => anomaly.ruleId === 'R3')).toHaveLength(1)
    expect(h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)).toHaveLength(1)
    expect(h.enqueue).toHaveBeenCalledTimes(1)

    // 缺 consensus 不触发
    const h2 = harness({
      ...baseOptions,
      now: '2026-12-26T13:35:00.000Z',
      macroReleases: {
        state: 'available',
        releases: [{
          ...baseOptions.macroReleases.releases[0],
          primaryMeasure: { actual: { state: 'present', value: '3.1%' }, consensus: { state: 'missing' } }
        }]
      }
    })
    h2.revision(revisionOf())
    await h2.watcher.runTick()
    expect(h2.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])

    // 实际 = 共识不触发
    const h3 = harness({
      ...baseOptions,
      now: '2026-12-26T13:35:00.000Z',
      macroReleases: {
        state: 'available',
        releases: [{
          ...baseOptions.macroReleases.releases[0],
          primaryMeasure: { actual: { state: 'present', value: '2.8%' }, consensus: { state: 'present', value: '2.8%' } }
        }]
      }
    })
    h3.revision(revisionOf())
    await h3.watcher.runTick()
    expect(h3.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])

    // 二级事件不触发
    const h4 = harness({
      ...baseOptions,
      now: '2026-12-26T13:35:00.000Z',
      snapshot: { facts: macroFacts('美国 11 月 PCE', '2026-12-26T13:30:00.000Z', 'medium') },
      macroReleases: {
        state: 'available',
        releases: [{ ...baseOptions.macroReleases.releases[0], importance: 'medium' }]
      }
    })
    h4.revision(revisionOf())
    await h4.watcher.runTick()
    expect(h4.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])

    // 不在该版冻结日程里的事件不触发
    const h5 = harness({
      ...baseOptions,
      now: '2026-12-26T13:35:00.000Z',
      snapshot: { facts: macroFacts('另一个事件', '2026-12-26T13:30:00.000Z') }
    })
    h5.revision(revisionOf())
    await h5.watcher.runTick()
    expect(h5.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
  })

  it('R5 分位：>=95% 或 <=5% 命中、只用查询时刻的新一期读数、同一期只一次', async () => {
    const percentileExtras = {
      percentiles: {
        state: 'available',
        btc: { state: 'available', observedAt: '2026-12-26T09:00:00.000Z', value: { fundingRatePercentile: 96, openInterestChange4hPercentile: 50 } },
        eth: { state: 'available', observedAt: '2026-12-26T09:00:00.000Z', value: { ratioTopPositionsPercentile: 4 } }
      }
    }
    const h = harness({ now: '2026-12-26T09:05:00.000Z', percentiles: percentileExtras })
    h.revision(revisionOf({ btc: { above: 200000, below: 1000 }, eth: { above: 4000, below: 1000 } }))
    await h.watcher.runTick()
    const anomalies = h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)
    const r5btc = anomalies.find((anomaly) => anomaly.ruleId === 'R5' && anomaly.asset === 'btc')
    const r5eth = anomalies.find((anomaly) => anomaly.ruleId === 'R5' && anomaly.asset === 'eth')
    expect(r5btc?.triggerKey).toBe('percentiles:btc:fundingRatePercentile@2026-12-26T09:00:00.000Z')
    expect(r5btc?.observedAt).toBe('2026-12-26T09:00:00.000Z')
    expect(r5eth?.facts).toMatchObject({ ratioTopPositionsPercentile: 4 })
    expect(r5eth?.facts?.fundingRatePercentile).toBeUndefined()
    expect(h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)).toHaveLength(2)

    h.setNow('2026-12-26T09:06:00.000Z')
    await h.watcher.runTick()
    expect(h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toHaveLength(2)
    expect(h.enqueue).toHaveBeenCalledTimes(2)

    // 跨到下一小时但读数 observedAt 未变（同一期）：不再触发第二次复判
    h.setNow('2026-12-26T10:05:00.000Z')
    await h.watcher.runTick()
    expect(h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toHaveLength(2)
    expect(h.enqueue).toHaveBeenCalledTimes(2)

    // 新一期（observedAt 变了）才可再触发
    percentileExtras.percentiles.btc.observedAt = '2026-12-26T10:00:00.000Z'
    percentileExtras.percentiles.eth.observedAt = '2026-12-26T10:00:00.000Z'
    await h.watcher.runTick()
    expect(h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toHaveLength(4) // btc 与 eth 各自新一期
    expect(h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)).toHaveLength(4)
    // 读数 stale → 不触发
    const hStale = harness({
      now: '2026-12-26T09:05:00.000Z',
      percentiles: { percentiles: { state: 'available', btc: { state: 'stale', observedAt: '2026-12-26T09:00:00.000Z' }, eth: { state: 'stale', observedAt: '2026-12-26T09:00:00.000Z' } } }
    })
    hStale.revision(revisionOf({ btc: { above: 200000, below: 1000 }, eth: { above: 4000, below: 1000 } }))
    await hStale.watcher.runTick()
    expect(hStale.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])

    // 生产形状：observedAt 是查询时刻但 periodByMetric 带底层期次 → 同一期跨拍只一次
    const hProd = harness({
      now: '2026-12-26T09:05:00.000Z',
      percentiles: { percentiles: {
        state: 'available',
        btc: { state: 'available', observedAt: '2026-12-26T09:05:00.000Z', periodByMetric: { fundingRatePercentile: '2026-12-26T09:00:00.000Z' }, value: { fundingRatePercentile: 96 } },
        eth: { state: 'empty' }
      } }
    })
    hProd.revision(revisionOf({ btc: { above: 200000, below: 1000 }, eth: { above: 4000, below: 1000 } }))
    await hProd.watcher.runTick()
    await hProd.watcher.runTick()
    expect(hProd.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toHaveLength(1)
    expect(hProd.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)[0]?.observedAt).toBe('2026-12-26T09:00:00.000Z')

    // 读数读不到 → 不触发
    const h2 = harness({ now: '2026-12-26T09:05:00.000Z', percentiles: { percentiles: { state: 'unavailable' } } })
    h2.revision(revisionOf())
    await h2.watcher.runTick()
    expect(h2.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
  })

  it('R5 实际爆仓：1 小时桶 >= 可得历史（最长 48h）99 分位；样本不足 / stale / 只读实际值', async () => {
    const bars = liquidationBars('2026-12-26T09:00:00.000Z', 10000, 40, 100)
    const h = harness({
      now: '2026-12-26T09:05:00.000Z',
      liquidation: { btc: { state: 'available', stale: false, value: bars }, eth: { state: 'empty' } }
    })
    h.revision(revisionOf({ btc: { above: 200000, below: 1000 }, eth: { above: 4000, below: 1000 } }))
    await h.watcher.runTick()
    const anomaly = h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)
      .find((entry) => entry.ruleId === 'R5' && entry.asset === 'btc' && entry.triggerKey.startsWith('liquidation:'))
    expect(anomaly).toBeDefined()
    expect(anomaly!.facts).toMatchObject({ liquidationTotalUsd: 10000, liquidationSampleCount: 40 })

    const low = liquidationBars('2026-12-26T09:00:00.000Z', 50, 40, 100)
    const h2 = harness({
      now: '2026-12-26T09:05:00.000Z',
      liquidation: { btc: { state: 'available', stale: false, value: low }, eth: { state: 'empty' } }
    })
    h2.revision(revisionOf({ btc: { above: 200000, below: 1000 }, eth: { above: 4000, below: 1000 } }))
    await h2.watcher.runTick()
    expect(h2.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])

    const few = liquidationBars('2026-12-26T09:00:00.000Z', 10000, 20, 100)
    const h3 = harness({
      now: '2026-12-26T09:05:00.000Z',
      liquidation: { btc: { state: 'available', stale: false, value: few }, eth: { state: 'empty' } }
    })
    h3.revision(revisionOf({ btc: { above: 200000, below: 1000 }, eth: { above: 4000, below: 1000 } }))
    await h3.watcher.runTick()
    expect(h3.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])

    const stale = harness({
      now: '2026-12-26T09:05:00.000Z',
      liquidation: { btc: { state: 'available', stale: true, value: bars }, eth: { state: 'empty' } }
    })
    stale.revision(revisionOf({ btc: { above: 200000, below: 1000 }, eth: { above: 4000, below: 1000 } }))
    await stale.watcher.runTick()
    expect(stale.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
  })

  it('已失效的标的不再触发异动，已有复判保留', async () => {
    const h = harness()
    const condition = priceCondition({ levelRef: '24h-high' })
    h.revision(revisionOf({
      btc: { invalidation: [resolved(condition, 93000)], above: 93000, below: 89000, sigma: 0.024 }
    }))
    h.setClose('btc', '2026-12-26T08:00:00.000Z', 90000)
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 94000)
    h.setNow('2026-12-26T09:05:00.000Z')
    await h.watcher.runTick()
    expect(h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
    // 下一小时也不监听已失效的 btc
    h.setNow('2026-12-26T10:05:00.000Z')
    h.setClose('btc', '2026-12-26T10:00:00.000Z', 95000)
    await h.watcher.runTick()
    expect(h.store.listIntradayAnomalies('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
    expect(h.enqueue).not.toHaveBeenCalled()
  })
})

describe('复判结果与失败对账', () => {
  it('复判运行失败：复判记 failed、不推、不自动重试、不改原判断', async () => {
    const h = harness()
    h.revision(revisionOf({ btc: { above: 92000, below: 1000 } }))
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 93000)
    h.setNow('2026-12-26T09:05:00.000Z')
    await h.watcher.runTick()
    const reviewBefore = h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)[0]!
    expect(reviewBefore.status).toBe('running')
    const revisionBefore = JSON.stringify(h.store.readRevision('zodiac-rooster:open08:2026-12-26', 1))
    h.enqueue.mockClear()

    h.runs.push({
      id: 'run-review-1',
      eventGroupId: intradayEventGroupIdOf(reviewBefore.reviewId),
      triggerEventKey: intradayTriggerEventKeyOf(reviewBefore.reviewId),
      status: 'failed',
      failureCode: 'analysis-invalid-output-schema'
    })
    h.setNow('2026-12-26T09:06:00.000Z')
    const result = await h.watcher.runTick()
    expect(result.reviewsMarkedFailed).toBe(1)
    const reviewAfter = h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)[0]!
    expect(reviewAfter).toMatchObject({ status: 'failed', failureCode: 'analysis-invalid-output-schema', analysisRunId: 'run-review-1' })
    expect(h.notifyIntraday).not.toHaveBeenCalled()
    expect(h.enqueue).not.toHaveBeenCalled()
    expect(JSON.stringify(h.store.readRevision('zodiac-rooster:open08:2026-12-26', 1))).toBe(revisionBefore)
    expect(h.store.listRevisionsOutcome()).toMatchObject({ state: 'available', revisions: expect.any(Array) })
    expect(h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
  })

  it('运行成功但复判没写回：记 review-output-missing、不推、不重试', async () => {
    const h = harness()
    h.revision(revisionOf({ btc: { above: 92000, below: 1000 } }))
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 93000)
    await h.watcher.runTick()
    const review = h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)[0]!
    h.enqueue.mockClear()
    h.runs.push({
      id: 'run-review-2',
      eventGroupId: intradayEventGroupIdOf(review.reviewId),
      triggerEventKey: intradayTriggerEventKeyOf(review.reviewId),
      status: 'succeeded',
      failureCode: null
    })
    h.setNow('2026-12-26T09:06:00.000Z')
    await h.watcher.runTick()
    const after = h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)[0]!
    expect(after).toMatchObject({ status: 'failed', failureCode: 'review-output-missing' })
    expect(h.notifyIntraday).not.toHaveBeenCalled()
    expect(h.enqueue).not.toHaveBeenCalled()
  })

  it('运行进行中只记 running 与 analysisRunId，不重复入队', async () => {
    const h = harness()
    h.revision(revisionOf({ btc: { above: 92000, below: 1000 } }))
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 93000)
    await h.watcher.runTick()
    const review = h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)[0]!
    h.enqueue.mockClear()
    h.runs.push({
      id: 'run-review-3',
      eventGroupId: intradayEventGroupIdOf(review.reviewId),
      triggerEventKey: intradayTriggerEventKeyOf(review.reviewId),
      status: 'queued',
      failureCode: null
    })
    h.setNow('2026-12-26T09:06:00.000Z')
    await h.watcher.runTick()
    const after = h.store.listIntradayReviews('zodiac-rooster:open08:2026-12-26', 1)[0]!
    expect(after).toMatchObject({ status: 'running', analysisRunId: 'run-review-3' })
    expect(h.enqueue).not.toHaveBeenCalled()
  })

  it('读数类条件（reading-level）：按注册表确认读数判定，发布后新读数命中 → 事件 confirmation=reading', async () => {
    const h = harness()
    const condition: InvalidationCondition = {
      kind: 'reading-level',
      reading: { capability: 'derivatives', metric: 'funding-rate-percent', subject: 'BTC' },
      comparator: 'above',
      level: 0.05,
      windowEnd: EXPIRES
    }
    h.revision(revisionOf({ btc: { invalidation: [resolved(condition)] } }))
    h.setConfirmed('derivatives', 'funding-rate-percent', 'BTC', {
      value: 0.06, observedAt: '2026-12-26T09:02:00.000Z', sourceId: 'binance-futures-positioning'
    })
    h.setNow('2026-12-26T09:05:00.000Z')
    await h.watcher.runTick()
    const events = h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      instrument: 'btc', conditionIndex: 0, confirmation: 'reading',
      triggeredAt: '2026-12-26T09:02:00.000Z', observedAt: '2026-12-26T09:02:00.000Z',
      observedValue: 0.06, sourceId: 'binance-futures-positioning'
    })
    expect(events[0]).not.toHaveProperty('closeAt')
    expect(h.notifyInvalidated).toHaveBeenCalledTimes(1)

    // 同一确认读数重复 tick：不再写第二条事件、不再推
    h.setNow('2026-12-26T09:06:00.000Z')
    await h.watcher.runTick()
    expect(h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toHaveLength(1)
    expect(h.notifyInvalidated).toHaveBeenCalledTimes(1)
  })

  it('读数类条件（reading-change）：以发布时冻结基准算变化；未到新确认读数 / 读不到为 undetermined', async () => {
    const h = harness()
    const condition: InvalidationCondition = {
      kind: 'reading-change',
      reading: { capability: 'sentiment', metric: 'fear-greed-index', subject: 'market' },
      comparator: 'above',
      delta: 5,
      windowEnd: EXPIRES
    }
    h.revision(revisionOf({ btc: { invalidation: [resolved(condition, undefined, 50)] } }))
    h.setNow('2026-12-26T09:05:00.000Z')
    h.setConfirmed('sentiment', 'fear-greed-index', 'market', {
      value: 56, observedAt: '2026-12-26T09:03:00.000Z', sourceId: 'alternative-fear-greed'
    })
    await h.watcher.runTick()
    expect(h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)[0]).toMatchObject({
      confirmation: 'reading', observedValue: 56, triggeredAt: '2026-12-26T09:03:00.000Z'
    })

    const h2 = harness()
    h2.revision(revisionOf({ btc: { invalidation: [resolved(condition, undefined, 50)] } }))
    h2.setNow('2026-12-26T09:05:00.000Z')
    h2.setConfirmed('sentiment', 'fear-greed-index', 'market', {
      value: 60, observedAt: '2026-12-26T08:00:00.000Z', sourceId: 'alternative-fear-greed'
    })
    await h2.watcher.runTick()
    expect(h2.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
    // 还没有发布后的新一期读数：正常等待，不落求值行。
    expect(h2.store.listInvalidationChecks('zodiac-rooster:open08:2026-12-26', 1)
      .find((check) => check.instrument === 'btc' && check.conditionIndex === 0)).toBeUndefined()

    const h3 = harness()
    h3.revision(revisionOf({ btc: { invalidation: [resolved(condition, undefined, 50)] } }))
    h3.setNow('2026-12-26T09:05:00.000Z')
    await h3.watcher.runTick()
    expect(h3.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
    expect(h3.store.listInvalidationChecks('zodiac-rooster:open08:2026-12-26', 1)
      .find((check) => check.instrument === 'btc' && check.conditionIndex === 0)).toMatchObject({
      state: 'undetermined', reasonCode: 'reading-missing'
    })
  })

  it('日频读数（macro 利率 observedAt=交易日 00:00Z）：发布后新一期在窗内可确认并触发，发布当时的旧期不算新读数', async () => {
    const h = harness()
    const condition: InvalidationCondition = {
      kind: 'reading-level',
      reading: { capability: 'macro-research', metric: 'us-10y-yield', subject: 'us-treasury' },
      comparator: 'above',
      level: 4.5,
      windowEnd: EXPIRES
    }
    // 发布时冻结基准是前一交易日（2026-12-25T00:00:00Z）
    h.revision(revisionOf({
      btc: { invalidation: [{ ...resolved(condition), baseline: { value: 4.2, observedAt: '2026-12-25T00:00:00.000Z', sourceId: 'fred-rates-liquidity' } }] }
    }))
    // 新一期是发布当日 2026-12-26 的读数（owner 给的 observedAt 仍是交易日 00:00Z，与 publishedAt 相同）
    h.setConfirmed('macro-research', 'us-10y-yield', 'us-treasury', {
      value: 4.6, observedAt: '2026-12-26T00:00:00.000Z', sourceId: 'fred-rates-liquidity'
    })
    h.setNow('2026-12-26T21:16:00.000Z') // 新一期发布后的监听拍，仍在 24h 窗内
    await h.watcher.runTick()
    const events = h.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      confirmation: 'reading', observedAt: '2026-12-26T21:16:00.000Z',
      triggeredAt: '2026-12-26T21:16:00.000Z', observedValue: 4.6
    })
    expect(events[0]?.readable?.['zh-CN'].condition).toContain('美债 10 年期收益率')
    expect(events[0]?.readable?.['zh-CN'].condition).toContain('每日确认')
    expect(events[0]?.readable?.['zh-CN'].condition).not.toContain('macro-research')
    expect(events[0]?.readable?.['zh-CN'].observed).toBe('读数 4.6')

    // 发布时就已经在快照里的旧期读数（与基准同 observedAt）不算「发布后新读数」
    const hOld = harness()
    hOld.revision(revisionOf({
      btc: { invalidation: [{ ...resolved(condition), baseline: { value: 4.2, observedAt: '2026-12-25T00:00:00.000Z', sourceId: 'fred-rates-liquidity' } }] }
    }))
    hOld.setConfirmed('macro-research', 'us-10y-yield', 'us-treasury', {
      value: 4.6, observedAt: '2026-12-25T00:00:00.000Z', sourceId: 'fred-rates-liquidity'
    })
    hOld.setNow('2026-12-26T09:05:00.000Z')
    await hOld.watcher.runTick()
    expect(hOld.store.listInvalidationEvents('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
    expect(hOld.store.listInvalidationChecks('zodiac-rooster:open08:2026-12-26', 1)).toEqual([])
  })

  it('检查状态：作业每拍写 checkedAt 与真实没检查的类别（不拿失效求值行猜）', async () => {
    const h = harness()
    h.revision(revisionOf())
    h.setClose('btc', '2026-12-26T08:00:00.000Z', 90000)
    h.setClose('btc', '2026-12-26T09:00:00.000Z', 90100)
    h.setClose('eth', '2026-12-26T08:00:00.000Z', 3000)
    h.setClose('eth', '2026-12-26T09:00:00.000Z', 3010)
    await h.watcher.runTick()
    expect(h.store.readIntradayWatchStatusOutcome('zodiac-rooster:open08:2026-12-26', 1)).toEqual({
      state: 'available',
      status: {
        recordId: 'zodiac-rooster:open08:2026-12-26', version: 1,
        checkedAt: '2026-12-26T09:05:00.000Z',
        // 价格为真读到并判过 → 不在里面；宏观/仓位读口没接 → 没检查；新闻规则未接 → 永远没检查。
        uncheckedCategories: ['macro', 'positioning', 'news']
      }
    })

    // 三类读口都可用时只报新闻没检查；价格读失败时补上 price。
    const full = harness({
      snapshot: { facts: macroFacts('美国 11 月 PCE', '2026-12-26T13:30:00.000Z') },
      macroReleases: { state: 'available', releases: [] },
      percentiles: {
        percentiles: {
          state: 'available',
          btc: {
            state: 'available', stale: false, observedAt: '2026-12-26T09:00:00.000Z',
            value: { fundingRatePercentile: 50, openInterestChange4hPercentile: 50, openInterestChange24hPercentile: 50, ratioTopPositionsPercentile: 50 }
          },
          eth: {
            state: 'available', stale: false, observedAt: '2026-12-26T09:00:00.000Z',
            value: { fundingRatePercentile: 50, openInterestChange4hPercentile: 50, openInterestChange24hPercentile: 50, ratioTopPositionsPercentile: 50 }
          }
        }
      },
      liquidation: {
        btc: { state: 'available', stale: false, value: liquidationBars('2026-12-26T08:00:00.000Z', 100) },
        eth: { state: 'available', stale: false, value: liquidationBars('2026-12-26T08:00:00.000Z', 100) }
      }
    })
    full.revision(revisionOf())
    full.setClose('btc', '2026-12-26T08:00:00.000Z', 90000)
    full.setClose('btc', '2026-12-26T09:00:00.000Z', 90100)
    full.setClose('eth', '2026-12-26T08:00:00.000Z', 3000)
    full.setClose('eth', '2026-12-26T09:00:00.000Z', 3010)
    await full.watcher.runTick()
    const fullStatus = full.store.readIntradayWatchStatusOutcome('zodiac-rooster:open08:2026-12-26', 1)
    expect(fullStatus).toMatchObject({ state: 'available', status: { uncheckedCategories: ['news'] } })

    const failed = harness()
    failed.revision(revisionOf())
    await failed.watcher.runTick()
    expect(failed.store.readIntradayWatchStatusOutcome('zodiac-rooster:open08:2026-12-26', 1)).toMatchObject({
      state: 'available', status: { uncheckedCategories: ['price', 'macro', 'positioning', 'news'] }
    })
  })
})
