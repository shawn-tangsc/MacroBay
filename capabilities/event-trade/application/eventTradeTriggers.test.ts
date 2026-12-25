import { afterEach, describe, expect, it } from 'vitest'

import { configureInstrumentPriceReads } from './instrumentPriceReader'
import { configureEventWatchReleaseRead } from './macroReleases'
import { configureEventTradeStore } from './readModels'
import { createEventTradeSqliteStore } from '../store/eventTradeStore'
import {
  eventGroupOf,
  listDueEventTradeWork,
  publishCompletedEventTradeConclusions,
  runEventTradeWorkSweep,
  type EventTradeTriggerRuntime
} from './eventTradeTriggers'
import type { EventWorkRecord } from '../contracts/monkeyHandoff'

const NOW = '2026-12-24T12:00:00.000Z'

function release(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    releaseKey: 'US.CORE_PCE.2026-11',
    title: '美国 · 11 月核心 PCE 年率',
    countryCode: 'US',
    isFomc: false,
    scheduledAt: '2026-12-24T15:30:00.000Z',
    publishedAt: { state: 'missing' },
    eligibility: { eligible: true, rule: 'event-watch:us-tier1-12-codes-or-fomc' },
    primaryMeasure: { title: '核心 PCE 年率', unit: '%' },
    measures: [],
    branchTemplate: [],
    threshold: null,
    polymarketConsensus: { state: 'not-applicable' },
    coverage: 'available',
    sourceObservedAt: NOW,
    asOf: NOW,
    ...overrides
  }
}

function work(overrides: Partial<EventWorkRecord> = {}): EventWorkRecord {
  return {
    eventKey: 'monkey:h-1', handoffId: 'h-1', kind: 'event', status: 'triggered', title: '英伟达 · CEO 黄仁勋复职',
    type: 'personnel', confirmation: 'official', confirmedAt: '2026-12-24T11:55:00.000Z',
    magnitude: 'high', sensitivity: 'high', firstSeenAt: '2026-12-24T11:50:00.000Z',
    dataCutoff: '2026-12-24T11:54:00.000Z', updatedAt: '2026-12-24T11:55:00.000Z',
    affectedSymbols: ['NVDA'], eligibleInstruments: ['NVDA'], outOfPool: [], triggeredAt: '2026-12-24T11:55:00.000Z',
    ...overrides
  }
}

/** 一条最小的已发布纸面判断（只有 recordId 参与到期复盘的门控）。 */
function conclusionRevision(eventKey: string): never {
  return {
    recordId: `zodiac-dragon:${eventKey}:btc`, version: 1, action: 'buy', confidence: 'medium', directionProbability: 60,
    publishedAt: '2026-12-24T10:45:00.000Z', expiryDueAt: '2026-12-24T11:30:00.000Z',
    entry: { price: 100, at: '2026-12-24T10:45:00.000Z', observedAt: '2026-12-24T10:45:00.000Z', resolution: '5m' },
    priceBasis: {}
  } as never
}

function setup(releases: readonly Record<string, unknown>[], works: readonly EventWorkRecord[] = []) {
  const store = createEventTradeSqliteStore(':memory:')
  configureEventTradeStore(store)
  for (const item of works) store.upsertEventWork(item)
  configureEventWatchReleaseRead({
    queryMacroReleases: async (input) => {
      const query = input as { from: string; to: string; asOf: string }
      return { state: 'available', asOf: query.asOf, from: query.from, to: query.to, releases: releases as never }
    }
  })
  configureInstrumentPriceReads({
    marketWatch: {
      readCryptoSpotPriceAt: async (at) => ({
        ok: true, price: 90000, observedAt: at.at, resolution: '5m', session: 'continuous',
        sourceId: at.priceBasis.sourceId, symbol: at.priceBasis.symbol, priceBasis: at.priceBasis
      })
    }
  })
  return store
}

function fakeRuntime(input: {
  conclusions?: readonly { analysisRunId: string; summaryRef: string | null }[]
  run?: unknown
  summary?: unknown
  listRuns?: () => readonly Readonly<{ id?: string; eventGroupId?: string; status?: string; triggerKey?: string }>[]
} = {}): { runtime: EventTradeTriggerRuntime; requested: string[] } {
  const requested: string[] = []
  return {
    requested,
    runtime: {
      requestAnalysis: async ({ eventKey, phase, triggerKey }) => {
        requested.push(`${eventKey}:${phase}:${triggerKey}`)
        return 'queued'
      },
      listConclusions: () => input.conclusions ?? [],
      getRun: () => input.run,
      getSummary: () => input.summary,
      getEventGroup: () => ({ eventRefs: ['bull:US.CORE_PCE.2026-11'] }),
      ...(input.listRuns === undefined ? {} : { listRuns: input.listRuns })
    }
  }
}

afterEach(() => {
  configureEventTradeStore(undefined)
  configureEventWatchReleaseRead(undefined)
  configureInstrumentPriceReads(undefined)
})

describe('事件交易相位触发与结论发布', () => {
  it('事件组 id 以 mi-eg- 开头（平台 appendEventGroup 要求，否则真实运行永远入不了队）', () => {
    expect(eventGroupOf('bull:US.FOMC.2027-01-27', NOW).id).toMatch(/^mi-eg-/)
  })

  it('T−6h 预案 / 发布 +15m 结论 / 结论 +60m 到期复盘按相位各入队一次；二三级（eligible=false）不进', async () => {
    const store = setup([
      release({ releaseKey: 'US.CORE_PCE.2026-11', scheduledAt: '2026-12-24T17:00:00.000Z' }), // T−5h → 预案
      release({ releaseKey: 'US.CPI.2026-11', publishedAt: { state: 'present', value: '2026-12-24T11:40:00.000Z', origin: 'source' }, scheduledAt: '2026-12-24T11:30:00.000Z' }), // +20m → 结论
      release({ releaseKey: 'US.NFP.2026-11', publishedAt: { state: 'present', value: '2026-12-24T10:30:00.000Z', origin: 'source' }, scheduledAt: '2026-12-24T10:30:00.000Z' }), // +75m 已过、+90m 内 → 到期复盘
      release({ releaseKey: 'US.RETAIL.2026-11', eligibility: { eligible: false }, scheduledAt: '2026-12-24T16:00:00.000Z' })
    ])
    store.appendRevision(conclusionRevision('bull:US.NFP.2026-11'))
    const { runtime, requested } = fakeRuntime()
    const due = await listDueEventTradeWork(NOW)
    expect(due.map((request) => `${request.eventKey}:${request.phase}`).sort()).toEqual([
      'bull:US.CORE_PCE.2026-11:plan',
      'bull:US.CPI.2026-11:conclusion',
      'bull:US.NFP.2026-11:expiry-review'
    ])
    const swept = await runEventTradeWorkSweep({ now: NOW, runtime })
    expect(swept.state).toBe('completed')
    expect(swept.queued).toBe(3)
    expect(requested.sort()).toEqual([
      'bull:US.CORE_PCE.2026-11:plan:event-trade.plan',
      'bull:US.CPI.2026-11:conclusion:event-trade.conclusion',
      'bull:US.NFP.2026-11:expiry-review:event-trade.expiry-review'
    ])
    // 同拍再扫不重复入队
    const again = await runEventTradeWorkSweep({ now: NOW, runtime })
    expect(again.queued).toBe(0)
    expect(await listDueEventTradeWork(NOW)).toEqual([])
    expect(store.listPhaseRuns()).toHaveLength(3)
    expect(store.listPhaseRuns()?.find((run) => run.phase === 'plan')?.eventName).toBe('美国 · 11 月核心 PCE 年率')
  })

  it('结论失败或没有已发布纸面判断时，不触发到期复盘', async () => {
    const store = setup([
      release({ releaseKey: 'US.NFP.2026-11', publishedAt: { state: 'present', value: '2026-12-24T10:30:00.000Z', origin: 'source' }, scheduledAt: '2026-12-24T10:30:00.000Z' })
    ])
    // 10:30 发布 → 结论 10:45、到期 11:45；NOW 12:00 已过到期时刻但仍无任何已发布纸面判断。
    expect(await listDueEventTradeWork(NOW)).toEqual([])
    store.appendRevision(conclusionRevision('bull:US.NFP.2026-11'))
    expect((await listDueEventTradeWork(NOW)).map((request) => `${request.eventKey}:${request.phase}`)).toEqual(['bull:US.NFP.2026-11:expiry-review'])
  })

  it('重点二级：发布前照常写预案；发布后只有意外幅度过线才出结论，一级仍照常出结论', async () => {
    const extended = { eligible: true, rule: 'event-watch:us-tier1-12-codes-or-fomc-or-event-trade-tier2', tier: 2 }
    const surprise = (direction: string, difference: number, unit: 'pp' | 'relative-percent' = 'pp') => ({
      direction, absoluteDifference: difference, relativeDifferencePercent: 5,
      presentation: { unit, value: difference }, reason: null
    })
    setup([
      release({
        releaseKey: 'US.ISM.2026-11', scheduledAt: '2026-12-24T17:00:00.000Z', eligibility: extended,
        primaryMeasure: { title: 'ISM 服务业 PMI', unit: 'index' }
      }),
      release({
        releaseKey: 'US.RETAIL.2026-11', scheduledAt: '2026-12-24T11:30:00.000Z',
        publishedAt: { state: 'present', value: '2026-12-24T11:40:00.000Z', origin: 'source' },
        eligibility: extended, primaryMeasure: { title: '零售销售月率', unit: '%', surprise: surprise('inline', 0) }
      }),
      release({
        releaseKey: 'US.GDP.2026-Q3', scheduledAt: '2026-12-24T11:30:00.000Z',
        publishedAt: { state: 'present', value: '2026-12-24T11:40:00.000Z', origin: 'source' },
        eligibility: extended, primaryMeasure: { title: 'GDP 终值', unit: '%', surprise: null }
      }),
      release({
        releaseKey: 'US.JOLTS.2026-11', scheduledAt: '2026-12-24T11:30:00.000Z',
        publishedAt: { state: 'present', value: '2026-12-24T11:40:00.000Z', origin: 'source' },
        eligibility: extended, primaryMeasure: { title: 'JOLTS 职位空缺', unit: 'k', surprise: surprise('beat', 0.5, 'relative-percent') }
      }),
      release({
        releaseKey: 'US.CPI.2026-11', scheduledAt: '2026-12-24T11:30:00.000Z',
        publishedAt: { state: 'present', value: '2026-12-24T11:40:00.000Z', origin: 'source' },
        primaryMeasure: { title: 'CPI 年率', unit: '%', surprise: surprise('inline', 0) }
      })
    ])
    const due = (await listDueEventTradeWork(NOW)).map((request) => `${request.eventKey}:${request.phase}`).sort()
    expect(due).toEqual([
      'bull:US.CPI.2026-11:conclusion',
      'bull:US.ISM.2026-11:plan',
      'bull:US.JOLTS.2026-11:conclusion'
    ])
  })

  it('结构日：执行收盘前 60 分钟出预案、收盘后 15 分钟复盘；生效开盘前 60 分钟出预案', async () => {
    setup([])
    const before = '2026-12-18T19:59:00.000Z' // 12-18 15:00 ET（20:00Z）收盘前 61 分钟
    expect(await listDueEventTradeWork(before)).toEqual([])
    const due = await listDueEventTradeWork('2026-12-18T20:00:00.000Z')
    expect(due.map((request) => `${request.eventKey}:${request.phase}`).sort()).toEqual([
      'structure:market.index-rebalance-annual:2026-12-18:execution:plan',
      'structure:market.index-rebalance-quarterly:2026-12-18:execution:plan',
      'structure:market.quad-witching:2026-12-18:execution:plan'
    ])
    expect(due.map((request) => request.eventName).sort()).toEqual(['四巫日 · 执行', '指数季度调整 · 执行', '纳指100年度重排 · 执行'])
    // 收盘 +15 分钟（12-18 21:15Z）才请求复盘（conclusion）；同一拍再扫不重复。
    const afterClose = await listDueEventTradeWork('2026-12-18T21:15:00.000Z')
    expect(afterClose.map((request) => `${request.eventKey}:${request.phase}`).sort()).toEqual([
      'structure:market.index-rebalance-annual:2026-12-18:execution:conclusion',
      'structure:market.index-rebalance-quarterly:2026-12-18:execution:conclusion',
      'structure:market.quad-witching:2026-12-18:execution:conclusion'
    ])
    // 生效日开盘前 60 分钟（12-21 08:30 ET = 13:30Z）请求生效预案；开盘 +15 分钟（14:45Z）请求复盘。
    const effectivePlan = await listDueEventTradeWork('2026-12-21T13:30:00.000Z')
    expect(effectivePlan.map((request) => `${request.eventKey}:${request.phase}`).sort()).toEqual([
      'structure:market.index-rebalance-annual:2026-12-21:effective:plan',
      'structure:market.index-rebalance-quarterly:2026-12-21:effective:plan'
    ])
    const effectiveConclusion = await listDueEventTradeWork('2026-12-21T14:45:00.000Z')
    expect(effectiveConclusion.map((request) => `${request.eventKey}:${request.phase}`).sort()).toEqual([
      'structure:market.index-rebalance-annual:2026-12-21:effective:conclusion',
      'structure:market.index-rebalance-quarterly:2026-12-21:effective:conclusion'
    ])
    // 纳指年度重排公告：收盘后 15 分钟（12-11 16:15 ET = 21:15Z）请求一次预案。
    expect(await listDueEventTradeWork('2026-12-11T21:14:00.000Z')).toEqual([])
    const announcement = await listDueEventTradeWork('2026-12-11T21:15:00.000Z')
    expect(announcement.map((request) => `${request.eventKey}:${request.phase}`)).toEqual([
      'structure:market.index-rebalance-annual:2026-12-11:announcement:plan'
    ])
  })

  it('申猴确认事件（triggered）触发即结论；lead（lead-observed）零触发', async () => {
    const store = setup([], [
      work({ eventKey: 'monkey:h-1', status: 'triggered', triggeredAt: '2026-12-24T11:58:00.000Z' }),
      {
        eventKey: 'monkey:lead-1', handoffId: 'lead-1', kind: 'lead', status: 'lead-observed', title: '线索',
        sourceKind: 'news', sourceRef: { itemId: 'i-1' }, confirmation: null, confirmedAt: null,
        firstSeenAt: '2026-12-24T11:50:00.000Z', dataCutoff: '2026-12-24T11:55:00.000Z', updatedAt: '2026-12-24T11:55:00.000Z',
        affectedSymbols: ['BTC'], eligibleInstruments: ['btc'], outOfPool: [], reason: '可能影响价格交易'
      }
    ])
    const { runtime, requested } = fakeRuntime()
    const swept = await runEventTradeWorkSweep({ now: NOW, runtime })
    expect(swept.queued).toBe(1)
    expect(requested).toEqual(['monkey:h-1:conclusion:event-trade.conclusion'])
    expect(store.getPhaseRun('monkey:h-1', 'conclusion')?.status).toBe('requested')
    expect(store.getPhaseRun('monkey:lead-1', 'conclusion')).toBeUndefined()
  })

  it('已完成的 event-trade.conclusion 运行（verdict=act）→ publishEventTradeRevisions 落不可变判断记录；重复扫不重复', async () => {
    const store = setup([release({
      releaseKey: 'US.CORE_PCE.2026-11',
      scheduledAt: '2026-12-24T11:30:00.000Z',
      publishedAt: { state: 'present', value: '2026-12-24T11:40:00.000Z', origin: 'source' }
    })])
    store.recordPhaseRun({ eventKey: 'bull:US.CORE_PCE.2026-11', phase: 'conclusion', requestedAt: NOW, status: 'requested', eventName: '美国 · 11 月核心 PCE 年率' })
    const { runtime } = fakeRuntime({
      conclusions: [{ analysisRunId: 'run-1', summaryRef: 'sum-1' }],
      run: {
        id: 'run-1', status: 'succeeded', triggerKey: 'event-trade.conclusion', triggerEventKey: null,
        eventGroupId: 'group-1', snapshotId: 'snap-1', snapshotHash: 'a'.repeat(64), completedAt: '2026-12-24T11:56:00.000Z'
      },
      summary: {
        eventTradeCall: {
          schemaVersion: 1, kind: 'conclusion', verdict: 'act', why: '事件依据',
          calls: [{
            instrument: 'btc', action: 'buy', allocation: 'less', horizon: '60m',
            stop: [{ kind: 'price', instrument: 'btc', comparator: 'below', levelRef: '24h-low' }],
            directionProbability: 61, directionProbabilityBasis: '依据', confidence: 'medium', confidenceBasis: '依据',
            basis: '依据', evidenceRefIds: ['ev-1']
          }]
        }
      }
    })
    const result = await publishCompletedEventTradeConclusions({ now: NOW, runtime })
    expect(result).toEqual({ state: 'completed', published: 1, skipped: 0 })
    const revisions = store.readRevisions()!
    expect(revisions).toHaveLength(1)
    expect(revisions[0]).toMatchObject({
      recordId: 'zodiac-dragon:bull:US.CORE_PCE.2026-11:btc',
      eventName: '美国 · 11 月核心 PCE 年率',
      eventSourceType: 'scheduled',
      instrumentKind: 'crypto-spot',
      action: 'buy',
      directionProbability: 61,
      entry: { price: 90000 },
      expiryDueAt: '2026-12-24T12:56:00.000Z'
    })
    const again = await publishCompletedEventTradeConclusions({ now: NOW, runtime })
    expect(again.published).toBe(0)
    expect(store.readRevisions()).toHaveLength(1)
  })

  it('跨源同题归并后：bull: 事件工作不走突发相位；别名事件已出过结论时日程不再重复出结论', async () => {
    const store = setup([release({
      releaseKey: 'US.CORE_PCE.2026-11',
      scheduledAt: '2026-12-24T11:30:00.000Z',
      publishedAt: { state: 'present', value: '2026-12-24T11:40:00.000Z', origin: 'source' }
    })], [
      work({
        eventKey: 'bull:US.CORE_PCE.2026-11', status: 'triggered', triggeredAt: '2026-12-24T11:45:00.000Z',
        eligibleInstruments: ['NVDA'], relatedReleaseKey: 'US.CORE_PCE.2026-11', aliasKeys: ['monkey:h-1']
      })
    ])
    store.upsertEventKeyAlias({
      aliasKey: 'monkey:h-1', canonicalEventKey: 'bull:US.CORE_PCE.2026-11', handoffId: 'h-1',
      releaseKey: 'US.CORE_PCE.2026-11', createdAt: '2026-12-24T11:45:00.000Z', source: 'intelligence-handoff'
    })
    // 未跑过结论：日程照常入队一次，bull: 工作不会被当突发再触发一次
    const first = await listDueEventTradeWork(NOW)
    expect(first.map((request) => `${request.eventKey}:${request.phase}`)).toEqual(['bull:US.CORE_PCE.2026-11:conclusion'])
    // 别名 monkey: 已请求过 conclusion → 日程不再重复出新结论
    store.recordPhaseRun({
      eventKey: 'monkey:h-1', phase: 'conclusion', requestedAt: '2026-12-24T11:45:05.000Z', status: 'requested', eventName: '申猴同题结论'
    })
    expect(await listDueEventTradeWork(NOW)).toEqual([])
  })
})


describe('预案持续刷新与日期型事件', () => {
  const DAY = 24 * 60 * 60 * 1000
  const FOMC_KEY = 'us-fomc-decision|2027-01-27'

  it('只有 scheduledDate、待排时刻的事件也能出预案：7 天内每天一次、更远每周一次（不每拍狂跑）', async () => {
    const store = setup([release({
      releaseKey: FOMC_KEY, title: '美联储议息会议', isFomc: true,
      scheduledAt: undefined, scheduledDate: '2027-01-27', publishedAt: { state: 'missing' }
    })])
    // 距发布 33 天：首次立即入队，之后按周刷新。
    const at = '2026-12-25T07:00:00.000Z'
    const due = await listDueEventTradeWork(at)
    expect(due.map((request) => `${request.eventKey}:${request.phase}`)).toEqual([`bull:${FOMC_KEY}:plan`])
    const { runtime, requested } = fakeRuntime()
    expect(await runEventTradeWorkSweep({ now: at, runtime })).toMatchObject({ queued: 1 })
    expect(requested).toEqual([`bull:${FOMC_KEY}:plan:event-trade.plan`])
    expect(store.getPhaseRun(`bull:${FOMC_KEY}`, 'plan')?.requestedAt).toBe(at)
    // 同一拍不重复入队；超过 24 小时也不到刷新时点（远日期走每周档）
    expect(await runEventTradeWorkSweep({ now: at, runtime })).toMatchObject({ queued: 0 })
    expect(await listDueEventTradeWork(new Date(Date.parse(at) + DAY - 60_000).toISOString())).toEqual([])
    expect(await listDueEventTradeWork(new Date(Date.parse(at) + DAY + 60_000).toISOString())).toEqual([])
    expect(await listDueEventTradeWork(new Date(Date.parse(at) + 7 * DAY - 60_000).toISOString())).toEqual([])
    // 7 天后刷新出最新预案
    const nextWeek = new Date(Date.parse(at) + 7 * DAY + 60_000).toISOString()
    expect((await listDueEventTradeWork(nextWeek)).map((request) => request.phase)).toEqual(['plan'])
    expect(await runEventTradeWorkSweep({ now: nextWeek, runtime })).toMatchObject({ queued: 1 })
    expect(store.getPhaseRun(`bull:${FOMC_KEY}`, 'plan')?.requestedAt).toBe(nextWeek)
    // 进入 7 天内改为每天一次
    const sixDaysOut = '2027-01-21T07:00:00.000Z'
    expect(await runEventTradeWorkSweep({ now: sixDaysOut, runtime })).toMatchObject({ queued: 1 })
    const oneDayLater = new Date(Date.parse(sixDaysOut) + DAY + 60_000).toISOString()
    expect((await listDueEventTradeWork(oneDayLater)).map((request) => request.phase)).toEqual(['plan'])
    expect(await listDueEventTradeWork(new Date(Date.parse(sixDaysOut) + DAY - 60_000).toISOString())).toEqual([])
    // 日期已过不再刷新
    expect(await listDueEventTradeWork('2027-01-28T00:00:00.000Z')).toEqual([])
  })

  it('精确时刻事件：14 天窗口内首次出预案；剩余 2 小时内按 1 小时档刷新，发布后不再出预案', async () => {
    const at = '2026-12-24T12:30:00.000Z'
    const scheduledAt = '2026-12-24T14:00:00.000Z' // 约 1.5 小时后，≤2 小时档（1 小时）
    const store = setup([release({ releaseKey: 'US.CORE_PCE.2026-11', scheduledAt })])
    expect((await listDueEventTradeWork(at)).map((request) => request.phase)).toEqual(['plan'])
    const { runtime } = fakeRuntime()
    expect(await runEventTradeWorkSweep({ now: at, runtime })).toMatchObject({ queued: 1 })
    // 1 小时内不重复
    expect(await listDueEventTradeWork('2026-12-24T12:35:00.000Z')).toEqual([])
    expect(await listDueEventTradeWork('2026-12-24T13:20:00.000Z')).toEqual([])
    // 过 1 小时刷新
    expect((await listDueEventTradeWork('2026-12-24T13:31:00.000Z')).map((request) => request.phase)).toEqual(['plan'])
    expect(await runEventTradeWorkSweep({ now: '2026-12-24T13:31:00.000Z', runtime })).toMatchObject({ queued: 1 })
    // 发布后（publishedAt present）不再出 plan，只走 conclusion/expiry
    const published = setup([release({
      releaseKey: 'US.CORE_PCE.2026-11', scheduledAt,
      publishedAt: { state: 'present', value: '2026-12-24T13:00:00.000Z', origin: 'source' }
    })])
    void published
    expect((await listDueEventTradeWork('2026-12-24T13:20:00.000Z')).map((request) => request.phase)).toEqual(['conclusion'])
  })

  it('精确时刻事件：剩余超过 24 小时按 24 小时档刷新，不按小时重跑', async () => {
    const at = '2026-12-22T12:00:00.000Z'
    const scheduledAt = '2026-12-24T12:00:00.000Z' // 2 天后
    const store = setup([release({ releaseKey: 'US.CORE_PCE.2026-11', scheduledAt })])
    expect((await listDueEventTradeWork(at)).map((request) => request.phase)).toEqual(['plan'])
    const { runtime } = fakeRuntime()
    expect(await runEventTradeWorkSweep({ now: at, runtime })).toMatchObject({ queued: 1 })
    // 6 小时后、24 小时内都不重复
    expect(await listDueEventTradeWork('2026-12-22T18:00:00.000Z')).toEqual([])
    expect(await listDueEventTradeWork('2026-12-23T11:30:00.000Z')).toEqual([])
    // 过 24 小时刷新
    expect((await listDueEventTradeWork('2026-12-23T12:01:00.000Z')).map((request) => request.phase)).toEqual(['plan'])
  })

  it('同组已有在跑分析：当拍跳过不写请求记录；运行结束后下一拍才入队', async () => {
    const store = setup([release({
      releaseKey: FOMC_KEY, title: '美联储议息会议', isFomc: true,
      scheduledAt: undefined, scheduledDate: '2027-01-27', publishedAt: { state: 'missing' }
    })])
    const at = '2026-12-25T07:00:00.000Z'
    let running = true
    const { runtime, requested } = fakeRuntime({
      listRuns: () => running ? [{ eventGroupId: `mi-eg-event-trade:bull:${FOMC_KEY}`, status: 'running' }] : []
    })
    expect(await runEventTradeWorkSweep({ now: at, runtime })).toMatchObject({ queued: 0 })
    expect(requested).toEqual([])
    expect(store.getPhaseRun(`bull:${FOMC_KEY}`, 'plan')).toBeUndefined()
    running = false
    expect(await runEventTradeWorkSweep({ now: at, runtime })).toMatchObject({ queued: 1 })
    expect(requested).toHaveLength(1)
  })
})
