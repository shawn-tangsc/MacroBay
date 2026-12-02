import { describe, expect, it } from 'vitest'

import { moduleSignalPolicy, type ModuleSignal, type SignalWindow } from '../../../contracts/moduleSignal'
import type { SignalWithWindow } from '../../../contracts/moduleSignalEvidence'
import { moduleSignalEvidencePolicy, queuedSignalEvidence, signalEvidenceJson } from '../../../contracts/moduleSignalEvidence'
import { planSignalScan } from './signalScan'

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
  it('cuts 96 signals into batches each small enough to be stored as one evidence row', () => {
    const signals = Array.from({ length: 96 }, (_, index) => entry({
      moduleId: 'news-sentiment', ruleId: 'strong-story', asset: null,
      observedAt: '2026-11-06T10:15:00.000Z', dedupeKey: `story:2026-11-06:item-${index}`, values: { strength: 4 }
    }))
    const plan = planSignalScan(signals)
    expect(plan.eligible).toBe(96)
    expect(plan.batches).toHaveLength(4)
    for (const batch of plan.batches) {
      expect(batch.signals.length).toBeLessThanOrEqual(moduleSignalEvidencePolicy.maximumMemberKeys)
      // 每批的证据必须真的能过形状校验——不然切了等于没切。
      expect(() => signalEvidenceJson('queued', queuedSignalEvidence(batch.signals))).not.toThrow()
    }
    // 一条都不丢：96 个归并键一个不少。
    const keys = plan.batches.flatMap(batch => batch.signals.map(item => item.signal.dedupeKey))
    expect(new Set(keys).size).toBe(96)
  })

  it('pins the evidence member cap the batches are split by', () => {
    // 这个数决定一条证据能不能写进账本。要改就得同时改这条用例——那正是「改了就有人看见」。
    expect(moduleSignalEvidencePolicy.maximumMemberKeys).toBe(24)
  })
})
