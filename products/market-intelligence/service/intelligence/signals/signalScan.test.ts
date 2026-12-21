import { newsBudgetLimits } from '@capabilities/intelligence'
import { describe, expect, it } from 'vitest'

import { moduleSignalPolicy, type ModuleSignal, type SignalWindow } from '@capabilities/briefing/browser'
import type { SignalWithWindow } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import { moduleSignalEvidencePolicy, queuedSignalEvidence, signalEvidenceJson } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import { planSignalScan } from './signalScanRunner'

const asOf = '2026-11-06T10:30:00.000Z'
const window: SignalWindow = { unit: 'buckets', amount: 1, bucketMs: 15 * 60_000, upperBoundMs: 15 * 60_000 }

function entry(overrides: Partial<ModuleSignal> = {}, signalWindow: SignalWindow = window): SignalWithWindow {
  return {
    signal: {
      version: '1', moduleId: 'open-interest', ruleId: 'oi-liquidation-proxy', asset: 'btc', severity: 'high',
      observedAt: '2026-11-06T10:15:00.000Z', cadence: { kind: 'intraday', bucketMs: 15 * 60_000 }, values: {},
      dedupeKey: 'oi|btc|10:15', readiness: 'available', triggerOwner: 'module-signal', ...overrides
    },
    window: signalWindow
  }
}

describe('signal scan planning', () => {
  it('turns one module’s signals into one batch on that module’s board', () => {
    const plan = planSignalScan([entry(), entry({ asset: 'eth', severity: 'medium' })])
    expect(plan.scanned).toBe(2)
    expect(plan.eligible).toBe(2)
    expect(plan.batches).toHaveLength(1)
    expect(plan.batches[0]).toMatchObject({ moduleId: 'open-interest', groupType: 'funding' })
    expect(plan.batches[0]!.signals).toHaveLength(2)
  })

  it('keeps modules apart, each with its own board', () => {
    const plan = planSignalScan([
      entry(),
      entry({ moduleId: 'etf-flows', ruleId: 'etf-flow-anomaly', cadence: { kind: 'trading-day' } }, { unit: 'trading-days', amount: 3, upperBoundMs: null }),
      entry({ moduleId: 'macro-calendar', ruleId: 'calendar-surprise', cadence: { kind: 'trading-day' }, triggerOwner: 'calendar.refresh' })
    ])
    expect(plan.batches.map(batch => [batch.moduleId, batch.groupType])).toEqual([['open-interest', 'funding'], ['etf-flows', 'capital']])
  })

  it('never queues a low mark, an unreadable reading, or a signal another key owns', () => {
    const plan = planSignalScan([
      entry({ severity: 'low' }),
      entry({ readiness: 'unavailable' }),
      entry({ triggerOwner: 'calendar.refresh' })
    ])
    expect(plan.eligible).toBe(0)
    expect(plan.skipped).toEqual({ low: 1, unreadable: 1, ownedElsewhere: 1 })
  })

  it('gives every module in the closed set a board, so none can fall out of the scan', () => {
    // The compile-time half is `satisfies Record<ModuleSignalModuleId, EventGroupType>`: a new module
    // without a board stops `typecheck`. This asserts the two lists are the same list, which is what
    // makes the lookup total rather than "probably found".
    const boards: Record<string, string> = { ...moduleSignalPolicy.moduleBoards }
    expect(Object.keys(boards).sort()).toEqual([...moduleSignalPolicy.modules].sort())
  })
})

it('counts "low but unread" as unreadable: not being able to read is not a low reading', () => {
  // ETF 未满窗是 `low + unavailable`。先判低档会把它记成「不够格」，可读者该知道的是「没读完」：
  // 一个是「没什么大事」，一个是「我们还不知道」。判定顺序 readiness 在前，就是为了这一条。
  const plan = planSignalScan([
    entry({ severity: 'low', readiness: 'unavailable', asset: 'eth' }),
    entry({ severity: 'low', readiness: 'available' })
  ])
  expect(plan.skipped).toEqual({ low: 1, unreadable: 1, ownedElsewhere: 0 })
  expect(plan.batches).toHaveLength(0)
  // 读得到的那条低档不进批次，但仍记低档：两件事各自一个计数。
  expect(plan.eligible).toBe(0)
})

/**
 * 2026-12-02 事故：舆情一个模块攒了 96 条候选，挤成**一个**批次，而账本一条证据最多记
 * `maximumMemberKeys` 个成员键——整批被判 `signal-evidence-shape-mismatch` 拒收，一条都不跑、
 * 账本一行不写，用户问「为什么没有舆情解读」时查了半天。
 */
describe('splitting a module batch by the evidence member cap', () => {
  it('cuts 96 signals of a batching module into batches small enough for one evidence row', () => {
    // 这条守的是 `maximumMemberKeys` 那道上限：**按批的模块**（这里是永续持仓）96 条必须切成
    // 每批 ≤24，且每批证据真的能过形状校验——不然切了等于没切。
    const signals = Array.from({ length: 96 }, (_, index) => entry({
      moduleId: 'open-interest', ruleId: 'oi-liquidation-proxy', asset: 'btc',
      observedAt: '2026-11-06T10:15:00.000Z', dedupeKey: `oi|btc|${index}`, values: { change24hPct: -1.9 }
    }))
    // 切批上限只有一处（`newsBudgetLimits`），96 条按 24 切成 4 批。
    const plan = planSignalScan(signals)
    expect(plan.eligible).toBe(96)
    expect(plan.batches).toHaveLength(4)
    for (const batch of plan.batches) {
      expect(batch.signals.length).toBeLessThanOrEqual(24)
      expect(() => signalEvidenceJson('queued', queuedSignalEvidence(batch.signals))).not.toThrow()
    }
    // 一条都不丢：96 个归并键一个不少。
    const keys = plan.batches.flatMap(batch => batch.signals.map(item => item.signal.dedupeKey))
    expect(new Set(keys).size).toBe(96)
  })

  it('gives 96 news stories 96 batches — the evidence bound can never bite a one-story run', () => {
    // 同一次事故的另一半（2026-12-02）：新闻不再合批，所以 96 条新闻是 96 次运行，每条一批。
    // 每次运行的证据只有 1 个成员键，离 24 条上限很远——这里不是放宽上限，是不让它被触发。
    const signals = Array.from({ length: 96 }, (_, index) => entry({
      moduleId: 'news-sentiment', ruleId: 'strong-story', asset: null,
      observedAt: '2026-11-06T10:15:00.000Z', dedupeKey: `story:2026-11-06:item-${index}`, values: { strength: 4 }
    }))
    const plan = planSignalScan(signals)
    expect(plan.batches).toHaveLength(96)
    for (const batch of plan.batches) {
      expect(batch.signals).toHaveLength(1)
      expect(() => signalEvidenceJson('queued', queuedSignalEvidence(batch.signals))).not.toThrow()
    }
  })

  it('pins the evidence member cap the batches are split by', () => {
    // 这个数决定一条证据能不能写进账本。要改就得同时改这条用例——那正是「改了就有人看见」。
    // 上限的唯一定义在 `newsBudgetLimits`（2026-12-08 从 analysisMeasureMode 拆出来），
    // `moduleSignalEvidencePolicy.maximumMemberKeys` 由它派生，所以这里钉源头那个 24。
    expect(newsBudgetLimits().memberKeys).toBe(24)
  })

  it('gives every news story its own batch and its own group, one run per story', () => {
    // 2026-12-02：13:46 那拍扫到 114 条、够格 110 条，全挤在当天一个组里 → queued:0。
    // 用户要「每条新闻都出解读」，所以新闻**一条一批**：三条新闻 = 三批、三次运行、三行账本。
    const news = (itemId: string) => entry({
      moduleId: 'news-sentiment', ruleId: 'strong-news', asset: 'btc', severity: 'high',
      cadence: { kind: 'intraday', bucketMs: 15 * 60_000 },
      dedupeKey: `story:2026-12-02:item-binance-square-news:${itemId}`
    })
    const plan = planSignalScan([news('111'), news('222'), news('333')])
    expect(plan.scanned).toBe(3)
    expect(plan.eligible).toBe(3)
    // 三条新闻 → 三个批次，每批恰好一条。
    expect(plan.batches).toHaveLength(3)
    expect(plan.batches.map(batch => batch.signals.length)).toEqual([1, 1, 1])
    expect(plan.batches.every(batch => batch.moduleId === 'news-sentiment')).toBe(true)
  })

  it('still batches every other module up to the evidence bound', () => {
    // 其余模块不受影响：上限之内仍是一批。
    const plan = planSignalScan([entry(), entry({ asset: 'eth' }), entry({ asset: null })])
    expect(plan.batches).toHaveLength(1)
    expect(plan.batches[0]!.signals).toHaveLength(3)
  })
})
