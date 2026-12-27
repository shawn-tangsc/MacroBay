import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { StrategyCallCall, StrategyCallDraft } from '@capabilities/market-open'
import { configureMarketOpenRuntime, marketOpenReadPorts, publishDailyStrategyVerdict } from '@capabilities/market-open'
import { readRoosterRevision, readRoosterToday } from './roosterReadModel'
import type { RoosterReadDeps } from './roosterReadModelShapes'

const AS_OF = '2026-12-26T00:00:00.000Z'
const NOW = '2026-12-26T00:01:30.000Z'
const RECORD_ID = 'zodiac-rooster:open08:2026-12-26'
let seq = 0
function fact(subject: string, metric: string, value: number | string, domain: string): AgentFact {
  seq += 1
  return {
    factId: `f${seq}`, domain, subject, metric, value, unit: null,
    sourceId: 'source', sourceLabel: '来源', observedAt: AS_OF, asOf: AS_OF,
    freshness: 'fresh', comparability: 'comparable', evidenceRefId: null
  }
}

function snapshotOf(): EvidenceSnapshot {
  seq = 0
  const facts: AgentFact[] = [
    fact('BTC', 'start-price', 90000, 'cross-asset'), fact('ETH', 'start-price', 3000, 'cross-asset'),
    fact('BTC', '24h-high', 93000, 'cross-asset'), fact('BTC', '24h-low', 88000, 'cross-asset'),
    fact('BTC', '7d-high', 95000, 'cross-asset'), fact('BTC', '7d-low', 85000, 'cross-asset'),
    fact('ETH', '24h-high', 3100, 'cross-asset'), fact('ETH', '24h-low', 2900, 'cross-asset'),
    fact('ETH', '7d-high', 3200, 'cross-asset'), fact('ETH', '7d-low', 2800, 'cross-asset'),
    fact('BTC', 'sigma20d', 0.024, 'cross-asset'), fact('BTC', 'sigma20d-sample-count', 21, 'cross-asset'),
    fact('BTC', 'sigma20d-from-day', '2026-11-25', 'cross-asset'), fact('BTC', 'sigma20d-to-day', '2026-12-25', 'cross-asset'),
    fact('BTC', 'sigma20d-resolution', '1h', 'cross-asset'),
    fact('ETH', 'sigma20d', 0.03, 'cross-asset'), fact('ETH', 'sigma20d-sample-count', 21, 'cross-asset'),
    fact('ETH', 'sigma20d-from-day', '2026-11-25', 'cross-asset'), fact('ETH', 'sigma20d-to-day', '2026-12-25', 'cross-asset'),
    fact('ETH', 'sigma20d-resolution', '1h', 'cross-asset'),
    fact('US10Y', 'us-10y-yield', 4.25, 'macro'),
    fact('BTC', 'previous-call-state', 'available', 'cross-asset'),
    fact('ETH', 'previous-call-state', 'none', 'cross-asset')
  ]
  return {
    id: 'snap-1', schemaVersion: 1, eventGroupId: 'grp-1', asOf: AS_OF, dataCutoff: AS_OF,
    snapshotHash: 'hash-1', profileId: 'market-analysis', facts, missingDomains: [],
    caveats: [], evidenceRefs: [], sourceHealth: [], createdAt: AS_OF, policyVersion: 'v1'
  } as unknown as EvidenceSnapshot
}

function callOf(instrument: 'btc' | 'eth'): StrategyCallCall {
  return {
    instrument,
    direction24h: instrument === 'btc' ? 'bullish' : 'range', allocation24h: 'normal',
    direction7d: instrument === 'btc' ? 'bullish' : 'range', direction30d: instrument === 'btc' ? 'bullish' : 'range',
    impactOnInstrument: '影响这一只',
    why: { text: instrument === 'btc' ? '利率走低与资金面支持' : '自身没有独立驱动', readingRefs: [] },
    counterEvidence: { text: '最强反证', readingRefs: [] },
    weighBack: '为什么仍然这么看',
    flipConditions: [{ text: '反过来会怎样', toDirection: 'bearish', readingRefs: [] }],
    changeSinceLast: { verdict: 'maintain', changed: [], why: '维持', readingRefs: [] },
    invalidation24h: [{
      kind: 'price', instrument, confirmation: '1h-close', comparator: 'above',
      levelRef: '24h-high', windowEnd: '2026-12-27T00:00:00.000Z'
    }],
    watchpoints: [
      { horizon: '24h', text: '24h 盯' }, { horizon: '7d', text: '7d 盯' }, { horizon: '30d', text: '30d 盯' }
    ]
  }
}

const strategyOutput = {
  strategyCall: {
    schemaVersion: 1,
    transmission: {
      links: [{ text: '利率下行 → 美元走弱', readingRefs: [] }, { text: '美元走弱 → 风险资产', readingRefs: [] }],
      dominantDriver: { text: '美元与实际利率', readingRefs: [] }
    },
    calls: [callOf('btc'), callOf('eth')]
  } satisfies StrategyCallDraft
}

let dispose: (() => void) | undefined
afterEach(() => { dispose?.(); dispose = undefined })

function setup(timeZone = 'Asia/Shanghai', now = NOW, options: Readonly<{
  extraReadPorts?: Readonly<Record<string, unknown>>
  submit?: (request: unknown) => Promise<unknown>
}> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'mb-market-open-publish-'))
  const handle = configureMarketOpenRuntime({
    now: () => now,
    readPorts: {
      get: (id: string) => (id === 'market-open' ? marketOpenReadPorts : options.extraReadPorts?.[id])
    } as never,
    ...(options.submit === undefined ? {} : { notifications: { submit: options.submit } as never }),
    dataDir,
    getTimeZone: () => timeZone,
    analysisRepository: { listRuns: () => [] }
  })
  dispose = handle?.dispose
  return dataDir
}

const readDeps = (now = NOW): RoosterReadDeps => ({
  readPorts: { get: (id) => (id === 'market-open' ? marketOpenReadPorts : undefined) as never },
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => 'zh-CN',
  now: () => now
})

describe('酉鸡 08:00 发布路径（快照 → strategyCall → RecordRevision → 页面读模型）', () => {
  it('发布 v1 后可读：读口、槽位状态、殿开发读模型 today/revision 都拿到真实记录', async () => {
    setup()
    const published = await publishDailyStrategyVerdict({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' },
      output: strategyOutput, snapshot: snapshotOf(), now: NOW, timeZone: 'Asia/Shanghai'
    })
    expect(published).toMatchObject({ recordId: RECORD_ID, version: 1 })
    expect(published.revision.manualRefresh).toBeUndefined()

    // 读口三态
    expect(await marketOpenReadPorts.queryMarketOpenRecord({ recordId: RECORD_ID })).toMatchObject({
      state: 'available', record: { latestPublishedVersion: 1, versions: [{ version: 1, manualRefresh: false }] }
    })
    const revision = await marketOpenReadPorts.queryMarketOpenRevision({ recordId: RECORD_ID, version: 1 })
    expect(revision).toMatchObject({ state: 'available', revision: { recordId: RECORD_ID, version: 1 } })
    expect((await marketOpenReadPorts.queryMarketOpenReadings({ recordId: RECORD_ID, version: 1 })).state).toBe('available')
    expect((await marketOpenReadPorts.queryMarketOpenChartSeries({ recordId: RECORD_ID, version: 1 })).state).toBe('available')

    // 槽位状态：该档已发布
    const slots = await marketOpenReadPorts.queryMarketOpenSlotStatus({
      from: '2026-12-25T00:00:00.000Z', to: '2026-12-27T00:00:00.000Z'
    })
    expect(slots).toMatchObject({ state: 'available' })
    if (slots.state === 'available') {
      expect(slots.slots).toContainEqual(expect.objectContaining({
        scheduledFor: '2026-12-26T00:00:00.000Z', state: 'published', recordId: RECORD_ID, latestVersion: 1
      }))
    }

    // 殿开发的产品读模型：今天 = published；完整分析 = 真实定调与 1h-close 失效句
    const today = await readRoosterToday(readDeps())
    expect(today).toEqual({ state: 'published', recordId: RECORD_ID, latestVersion: 1, generating: false })
    const view = await readRoosterRevision(readDeps(), { recordId: RECORD_ID, version: 1 })
    expect(view).not.toBeNull()
    const btc = view!.calls.find((call) => call.instrument === 'btc')!
    expect(btc).toMatchObject({
      symbol: 'BTCUSDT', startPrice: 90000, direction24h: 'bullish', allocation24h: 'normal',
      status: 'pending-review', why: '利率走低与资金面支持', confidence: expect.any(String)
    })
    expect(btc.invalidation.map((entry) => entry.sentence)).toContain('1 小时收在 93,000 以上就不算数')
    expect(view!.mainline.state).toBe('available')
    expect(view!.readings.state).toBe('available')
    expect(view!.charts.state).toBe('available')
    expect(view!.canRefresh).toBe(true)
  })

  it('手动刷新另起 version 并标 manualRefresh；上一版按同记录上一版查', async () => {
    setup()
    await publishDailyStrategyVerdict({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' },
      output: strategyOutput, snapshot: snapshotOf(), now: NOW, timeZone: 'Asia/Shanghai'
    })
    expect(await marketOpenReadPorts.queryMarketOpenPreviousForNewRevision({ recordId: RECORD_ID }))
      .toMatchObject({ state: 'available', revision: { version: 1 } })

    const manual = await publishDailyStrategyVerdict({
      run: { id: 'run-2', triggerKey: 'manual.refresh', queuedAt: '2026-12-26T04:00:05.000Z' },
      output: strategyOutput, snapshot: snapshotOf(), now: '2026-12-26T04:01:00.000Z', timeZone: 'Asia/Shanghai'
    })
    expect(manual.version).toBe(2)
    expect(manual.revision.manualRefresh).toBe(true)
    expect(manual.revision.scheduledFor).toBe('2026-12-26T00:00:00.000Z')
    expect(manual.revision.publishedAt).toBe('2026-12-26T04:01:00.000Z')
    expect(await marketOpenReadPorts.queryMarketOpenPreviousRevision({ recordId: RECORD_ID, version: 2 }))
      .toMatchObject({ state: 'available', revision: { version: 1 } })
    const today = await readRoosterToday(readDeps('2026-12-26T04:10:00.000Z'))
    expect(today).toMatchObject({ state: 'published', recordId: RECORD_ID, latestVersion: 2 })
  })

  it('槽位状态区分还没出/进行中/没出来（失败用运行行的失败码）', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mb-market-open-slot-'))
    let runs: Array<{ triggerKey: string; status: string; queuedAt: string; failureCode?: string | null }> = []
    const handle = configureMarketOpenRuntime({
      now: () => '2026-12-26T00:30:00.000Z',
      readPorts: { get: () => undefined } as never,
      dataDir, getTimeZone: () => 'Asia/Shanghai',
      analysisRepository: { listRuns: () => runs }
    })
    try {
      const slotAt = (from = '2026-12-26T00:00:00.000Z', to = '2026-12-26T00:01:00.000Z') =>
        marketOpenReadPorts.queryMarketOpenSlotStatus({ from, to })
      // 08:30 本地：还没有任何运行 → 还没出（not-due/retrying 都不是 failed）
      const before = await slotAt()
      expect(before).toMatchObject({ state: 'available', slots: [expect.objectContaining({ state: 'running' })] })

      runs = [{ triggerKey: 'schedule.daily.open', status: 'running', queuedAt: '2026-12-26T00:00:10.000Z' }]
      expect(await slotAt()).toMatchObject({ state: 'available', slots: [expect.objectContaining({ state: 'running' })] })

      runs = [{ triggerKey: 'schedule.daily.open', status: 'failed', queuedAt: '2026-12-26T00:00:10.000Z', failureCode: 'provider-error' }]
      expect(await slotAt()).toMatchObject({
        state: 'available',
        slots: [expect.objectContaining({ state: 'retrying', retry: expect.objectContaining({ attempt: 1 }) })]
      })

      runs = [
        { triggerKey: 'schedule.daily.open', status: 'failed', queuedAt: '2026-12-26T00:00:10.000Z', failureCode: 'provider-error' },
        { triggerKey: 'schedule.daily.open', status: 'failed', queuedAt: '2026-12-26T00:05:10.000Z', failureCode: 'provider-error' },
        { triggerKey: 'schedule.daily.open', status: 'invalid-output', queuedAt: '2026-12-26T00:15:10.000Z', failureCode: 'invalid-output-schema' }
      ]
      expect(await slotAt()).toMatchObject({
        state: 'available',
        slots: [expect.objectContaining({ state: 'failed', failureCode: 'invalid-output-schema' })]
      })
    } finally { handle?.dispose() }
  })

  it('通知：发布成功后发一条 verdict.ready（一次发布一条，rendered 中英齐全，含标题/期限/每只块/不算数句/价位/为什么/免责）', async () => {
    const submitted: Array<Record<string, unknown>> = []
    setup('Asia/Shanghai', NOW, {
      submit: async (request) => { submitted.push(request as Record<string, unknown>); return { kind: 'accepted' } }
    })
    await publishDailyStrategyVerdict({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' },
      output: strategyOutput, snapshot: snapshotOf(), now: NOW, timeZone: 'Asia/Shanghai'
    })
    expect(submitted).toHaveLength(1)
    const request = submitted[0]!
    expect(request.eventTypeId).toBe('market-intelligence.market-open.verdict.ready')
    expect(request.dedupeVars).toEqual({ builder: 'template', vars: { recordId: RECORD_ID, version: '1' } })
    const rendered = request.rendered as Record<string, { title: string; body: string; reason: string }>
    // NOW = 00:01:30Z，相对 08:00 慢 1.5 分钟 → 晚 1 分钟。
    expect(rendered['zh-CN']!.title).toBe('🐔 酉鸡 · 开盘定调 · 12-26 08:01 · 晚 1 分钟')
    const zhLines = rendered['zh-CN']!.body.split('\n')
    expect(zhLines[0]).toBe('看多久 24 小时')
    expect(zhLines).toContain('BTC 看涨 · 投入照常 · 1 小时收在 93,000 以上就不算数')
    expect(zhLines).toContain('上方 93,000 · 下方 88,000')
    expect(zhLines.some((line) => line.startsWith('为什么这么看：'))).toBe(true)
    expect(zhLines.some((line) => line.startsWith('有多确定：'))).toBe(true)
    expect(zhLines.some((line) => line.startsWith('今日关注：'))).toBe(true)
    expect(zhLines[zhLines.length - 1]).toBe('仅供参考，不构成投资建议')
    expect(rendered['en-US']!.title).toContain('🐔 Rooster · Opening Call')
    expect(rendered['en-US']!.body).toContain('For reference only; not investment advice.')
    // 缺价不再整跑失败：该只 no-call、另一只照常，发布成功仍是一条推送。
    const before = submitted.length
    const missingPrice = snapshotOf().facts.filter((f: AgentFact) => !(f.subject === 'BTC' && f.metric === 'start-price'))
    const published = await publishDailyStrategyVerdict({
      run: { id: 'run-2', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-27T00:00:05.000Z' },
      output: strategyOutput, snapshot: { ...snapshotOf(), facts: missingPrice }, now: '2026-12-27T00:01:00.000Z', timeZone: 'Asia/Shanghai'
    })
    expect(published.revision.instruments.find((entry) => entry.instrument === 'btc')!.horizons[0]!.direction).toBe('no-call')
    expect(submitted).toHaveLength(before + 1)
  })

  it('冻结图表序列：BTC/ETH 24h·7d、10Y、DXY、黄金取真实读口；纳指/读不到显式标缺不画假线', async () => {
    const priceCalls: string[] = []
    const extraReadPorts = {
      'market-watch': {
        readPriceSeries: async (request: { instrument: string; range: string }) => {
          priceCalls.push(`${request.instrument}-${request.range}`)
          if (request.instrument === 'eth') return { ok: false, reason: 'no-bar-at-or-before' }
          return {
            ok: true, priceBasis: { sourceId: 'binance-spot-market' },
            points: [{ at: '2026-12-25T23:55:00.000Z', close: 89900 }, { at: '2026-12-26T00:00:00.000Z', close: 90050 }]
          }
        },
        readMacroMarketSeries: (request: { seriesId: string }) => request.seriesId === 'xau-usd'
          ? { ok: true, seriesId: 'xau-usd', synthetic: false, points: [{ at: '2026-12-20T00:00:00.000Z', value: 2650 }, { at: '2026-12-25T00:00:00.000Z', value: 2660 }] }
          : { ok: false, seriesId: request.seriesId, reason: 'instrument-unsupported' },
        readIndexPriceSeries: (request: { range: string; asOf: string }) => ({
          ok: true, instrument: 'index', indexSource: 'proxy', proxy: true,
          symbol: 'QQQUSDT', sourceId: 'binance-futures-positioning',
          range: request.range, asOf: request.asOf,
          points: [{ at: '2026-12-25T23:00:00.000Z', close: 510.2 }, { at: '2026-12-26T00:00:00.000Z', close: 511.4 }]
        })
      },
      'macro-research': {
        queryMacroRatesSnapshot: () => ({
          state: 'available',
          readings: [{ seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', window: [
            { period: '2026-12-23', value: 4.2 }, { period: '2026-12-24', value: 4.25 }, { period: '2026-12-25', value: 4.3 }
          ] }]
        })
      },
      'event-trade': {
        queryDxyHistory: () => ({
          state: 'available', seriesId: 'dxy-real', synthetic: false, to: '2026-12-26T00:00:00.000Z',
          points: [{ at: '2026-12-20T00:00:00.000Z', value: 100.1 }, { at: '2026-12-25T00:00:00.000Z', value: 100.4 }]
        })
      }
    }
    setup('Asia/Shanghai', NOW, { extraReadPorts })
    const published = await publishDailyStrategyVerdict({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' },
      output: strategyOutput, snapshot: snapshotOf(), now: NOW, timeZone: 'Asia/Shanghai'
    })
    expect(priceCalls.sort()).toEqual(['btc-24h', 'btc-7d', 'eth-24h', 'eth-7d', 'sol-24h'])
    expect(published.revision.instruments.map((entry) => entry.instrument)).toEqual(['btc', 'eth'])
    const charts = await marketOpenReadPorts.queryMarketOpenChartSeries({ recordId: RECORD_ID, version: 1 })
    expect(charts.state).toBe('available')
    if (charts.state !== 'available') return
    const series = charts.charts.series
    const btc24 = series.find((entry) => entry.key === 'btc-24h')!
    expect(btc24).toMatchObject({ state: 'available', sourceId: 'binance-spot-market', resolution: '5m' })
    expect(btc24.points.map((point) => point.value)).toEqual([89900, 90050])
    expect(series.find((entry) => entry.key === 'btc-7d')?.state).toBe('available')
    expect(series.find((entry) => entry.key === 'eth-24h')).toMatchObject({ state: 'missing', reasonCode: 'no-bar-at-or-before' })
    expect(series.find((entry) => entry.key === 'sol-24h')).toMatchObject({ state: 'available', owner: 'market-watch' })
    expect(series.find((entry) => entry.key === 'ust10-30d')).toMatchObject({ state: 'available', resolution: '1d' })
    expect(series.find((entry) => entry.key === 'ust10-30d')?.points.map((point) => point.value)).toEqual([4.2, 4.25, 4.3])
    expect(series.find((entry) => entry.key === 'dxy-7d')).toMatchObject({ state: 'available', sourceId: 'dxy-real', flags: { synthetic: false }, resolution: '15m' })
    expect(series.find((entry) => entry.key === 'gold-7d')).toMatchObject({ state: 'available', sourceId: 'xau-usd', resolution: '15m' })
    expect(series.find((entry) => entry.key === 'ndx-7d')).toMatchObject({
      state: 'available', sourceId: 'binance-futures-positioning', resolution: '1h', flags: { proxy: true }
    })
    expect(series.find((entry) => entry.key === 'ndx-7d')?.points.map((point) => point.value)).toEqual([510.2, 511.4])
  })

  it('缺核心价单只 no-call：BTC 缺 start-price 不给 startPrice、三周期 no-call、ETH 照常发布；通知同口径', async () => {
    const submitted: Array<Record<string, unknown>> = []
    setup('Asia/Shanghai', NOW, {
      submit: async (request) => { submitted.push(request as Record<string, unknown>); return { kind: 'accepted' } }
    })
    const base = snapshotOf()
    const filtered = {
      ...base,
      facts: base.facts.filter((entry) => !(entry.subject === 'BTC' && entry.metric === 'start-price'))
    } as EvidenceSnapshot
    const published = await publishDailyStrategyVerdict({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' },
      output: strategyOutput, snapshot: filtered, now: NOW, timeZone: 'Asia/Shanghai'
    })
    const btc = published.revision.instruments.find((entry) => entry.instrument === 'btc')!
    expect('startPrice' in btc).toBe(false)
    expect(btc.horizons.map((horizon) => horizon.direction)).toEqual(['no-call', 'no-call', 'no-call'])
    expect(btc.horizons[0]!.noCallReason).toEqual({ by: 'code', codes: ['price-unavailable'] })
    expect(btc.horizons[0]!.allocation).toBeNull()
    expect(btc.horizons[0]!.invalidation).toEqual([])
    expect(btc.keyLevels).toEqual({ above: null, below: null })
    expect(btc.confidence).toBeNull()
    const eth = published.revision.instruments.find((entry) => entry.instrument === 'eth')!
    expect(eth).toMatchObject({ startPrice: 3000 })
    expect(eth.horizons[0]!.direction).toBe('range')

    // 读口与页面读模型照常读到；缺价不补 0、不拿别的资产顶
    const revisionOutcome = await marketOpenReadPorts.queryMarketOpenRevision({ recordId: RECORD_ID, version: 1 })
    expect(revisionOutcome.state).toBe('available')
    if (revisionOutcome.state === 'available') {
      const storedBtc = revisionOutcome.revision.instruments.find((entry) => entry.instrument === 'btc')!
      expect('startPrice' in storedBtc).toBe(false)
    }
    const view = await readRoosterRevision(readDeps(), { recordId: RECORD_ID, version: 1 })
    expect(view).not.toBeNull()
    const viewBtc = view!.calls.find((call) => call.instrument === 'btc')!
    expect(viewBtc.direction24h).toBe('no-call')
    expect(viewBtc.noCallReason24hCode).toBe('price-unavailable')
    expect(viewBtc.allocation24h).toBeNull()
    expect(viewBtc.invalidation).toEqual([])

    const rendered = submitted[0]!.rendered as Record<string, { body: string }>
    const lines = rendered['zh-CN']!.body.split('\n')
    expect(lines).toContain('BTC 今天不判断 · 原因：同源价读不到')
    expect(lines.some((line) => line.startsWith('上方 ') && line.includes('93,000'))).toBe(false)
    expect(lines).toContain('ETH 震荡 · 投入照常 · 1 小时收在 3,100 以上就不算数')
  })

  it('缺历史高低：BTC 仍给 startPrice、关键位 null、三周期 no-call(price-history-unavailable)', async () => {
    setup()
    const base = snapshotOf()
    const filtered = {
      ...base,
      facts: base.facts.filter((entry) => !(entry.subject === 'BTC' && ['24h-high', '24h-low', '7d-high', '7d-low'].includes(entry.metric)))
    } as EvidenceSnapshot
    const published = await publishDailyStrategyVerdict({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' },
      output: strategyOutput, snapshot: filtered, now: NOW, timeZone: 'Asia/Shanghai'
    })
    const btc = published.revision.instruments.find((entry) => entry.instrument === 'btc')!
    expect(btc.startPrice).toBe(90000)
    expect(btc.keyLevels).toEqual({ above: null, below: null })
    expect(btc.horizons.map((horizon) => horizon.direction)).toEqual(['no-call', 'no-call', 'no-call'])
    expect(btc.horizons[0]!.noCallReason).toEqual({ by: 'code', codes: ['price-history-unavailable'] })
    expect(published.revision.instruments.find((entry) => entry.instrument === 'eth')!.horizons[0]!.direction).toBe('range')
  })

  it('缺 σ 给 missing-reason（不补 0）；三周期 no-call(sigma-unavailable)，另一只照常', async () => {
    setup()
    const base = snapshotOf()
    const filtered = {
      ...base,
      facts: base.facts.filter((entry) => !(entry.subject === 'BTC' && entry.metric.startsWith('sigma20d')))
    } as EvidenceSnapshot
    const published = await publishDailyStrategyVerdict({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' },
      output: strategyOutput, snapshot: filtered, now: NOW, timeZone: 'Asia/Shanghai'
    })
    const btc = published.revision.instruments.find((entry) => entry.instrument === 'btc')!
    expect(btc.sigma20d.value).toBeNull()
    expect(btc.sigma20d.missingReason).toBe('sigma-unavailable')
    expect(btc.neutralReturnBand).toBeNull()
    expect(btc.horizons.map((horizon) => horizon.direction)).toEqual(['no-call', 'no-call', 'no-call'])
    expect(btc.horizons[0]!.noCallReason).toEqual({ by: 'code', codes: ['sigma-unavailable'] })
    expect(btc.startPrice).toBe(90000)
    expect(published.revision.instruments.find((entry) => entry.instrument === 'eth')!.horizons[0]!.direction).toBe('range')
  })

  it('三样都缺：codes 按 price-unavailable / price-history-unavailable / sigma-unavailable，仍照出 ETH', async () => {
    setup()
    const base = snapshotOf()
    const filtered = {
      ...base,
      facts: base.facts.filter((entry) => !(entry.subject === 'BTC' && (
        entry.metric === 'start-price' || entry.metric.startsWith('sigma20d')
        || ['24h-high', '24h-low', '7d-high', '7d-low'].includes(entry.metric)
      )))
    } as EvidenceSnapshot
    const published = await publishDailyStrategyVerdict({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: '2026-12-26T00:00:05.000Z' },
      output: strategyOutput, snapshot: filtered, now: NOW, timeZone: 'Asia/Shanghai'
    })
    const btc = published.revision.instruments.find((entry) => entry.instrument === 'btc')!
    expect('startPrice' in btc).toBe(false)
    expect(btc.horizons[0]!.noCallReason).toEqual({
      by: 'code', codes: ['price-unavailable', 'price-history-unavailable', 'sigma-unavailable']
    })
    expect(published.revision.instruments.find((entry) => entry.instrument === 'eth')!.horizons[0]!.direction).toBe('range')
  })
})
