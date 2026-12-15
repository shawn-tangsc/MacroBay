import { describe, expect, it } from 'vitest'

import type { CapitalConditionsSnapshotResult } from '../../../contracts/intelligenceQueryContracts'
import { snapshotFromStablecoinSeries } from '../../../contracts/stablecoinDailySeries'
import { attachModuleSignals } from './attachModuleSignals'
import { planSignalScan } from './signalScan'

/**
 * 资金面（稳定币）真的接进了扫描。
 *
 * 这一组测的不是规则本身——阈值住在 `analysis/stablecoinTriggerPolicy.ts`，组装住在
 * `capitalStablecoinSignal` 自己的用例里。它守的是**接线**：`attachModuleSignals` 把稳定币那条腿
 * 放进了 producer 列表，于是同一次扫描里它能排出一个 `capital` 批；平静的日子一个批都不该冒出来。
 *
 * 反证方式：把 producers 里那一行删掉，第一条立刻红（排不出 `capital` 批）。所以它守的是
 * 「有没有接上」，不是「规则算得对不对」——两件事分开测，红了能直接看出是哪一层坏了。
 */
const DAY_MS = 86_400_000
const G = 1_000_000_000
const AS_OF = '2026-11-20T03:00:00.000Z'

/** 与卡片同一个派生实现：这份快照就是卡片正在画的那一份，不另造一套数。 */
function snapshot(totals: readonly number[]): CapitalConditionsSnapshotResult {
  const lastMs = Date.parse('2026-11-19T00:00:00.000Z')
  const rows = totals.map((totalUsd, index) => ({
    tradingDate: new Date(lastMs - (totals.length - 1 - index) * DAY_MS).toISOString().slice(0, 10),
    netFlowUsd: index === 0 ? 0 : totalUsd - totals[index - 1]!,
    totalUsd
  }))
  const derived = snapshotFromStablecoinSeries(rows)!
  return {
    state: 'available',
    asOf: AS_OF,
    etf: { state: 'unavailable' },
    coreStablecoins: {
      observedAt: `${rows.at(-1)!.tradingDate}T00:00:00.000Z`,
      verifiedAt: AS_OF,
      currentUsd: derived.coreCurrentUsd,
      ...(derived.change1dUsd === undefined ? {} : { change1dUsd: derived.change1dUsd }),
      ...(derived.change1dPercent === undefined ? {} : { change1dPercent: derived.change1dPercent }),
      ...(derived.change7dUsd === undefined ? {} : { change7dUsd: derived.change7dUsd }),
      ...(derived.change7dPercent === undefined ? {} : { change7dPercent: derived.change7dPercent }),
      ...(derived.change30dUsd === undefined ? {} : { change30dUsd: derived.change30dUsd }),
      ...(derived.change30dPercent === undefined ? {} : { change30dPercent: derived.change30dPercent }),
      dailyFlows: rows
    },
    conclusion: 'partial'
  }
}

function host(snapshotResult: CapitalConditionsSnapshotResult) {
  return {
    queryOpenInterestHistory: async () => ({ state: 'unavailable' as const, failureCode: 'x' }),
    queryFundingRateHistory: async () => ({ state: 'unavailable' as const, failureCode: 'x' }),
    // 两条资金面的腿读的都是它；换成别的读口，卡片与信号就会各说一个数。
    queryCapitalConditionsSnapshot: async () => snapshotResult,
    queryMacroRoute: async () => ({ provider: [] }),
    normalizeMacroRouteMonths: () => [],
    addSignalAnalysisReader: () => undefined,
    queryModuleSignalRead: async () => ({ state: 'available' as const, signals: [], analysis: {}, droppedInvalid: 0 })
  } as unknown as Parameters<typeof attachModuleSignals>[0]
}

describe('the stablecoin leg is wired into the scan', () => {
  it('queues a capital batch when the one-day rule is over the line', async () => {
    // 末段一天 −0.6%（−18 亿）：过相对线，也过绝对线，只有 R1 成立。
    const target = host(snapshot([...Array.from({ length: 12 }, () => 300 * G), 298.2 * G]))
    attachModuleSignals(target)
    const plan = planSignalScan(await target.queryModuleSignals({ asOf: AS_OF }))
    const batch = plan.batches.find(candidate => candidate.moduleId === 'capital')
    expect(batch?.groupType).toBe('capital')
    // 2026-12-07 起「数据一到就分析」：同一天既有到货、又有过线，**一个批里两条**，
    // 由扫描合成一次运行（不是两次）。
    expect(batch?.signals.map(entry => entry.signal.ruleId)).toEqual(['stablecoin-daily-arrival', 'stablecoin-daily-jump'])
    // 桶是「数据所属的那一天」，不是这一轮扫描的时刻。
    expect(batch?.signals[0]!.signal.dedupeKey).toBe('capital:stablecoin-daily-arrival:market:2026-11-19')
    expect(batch?.signals[1]!.signal.dedupeKey).toBe('capital:stablecoin-daily-jump:market:2026-11-19')
    // 窗口按日历日读回：一条信号一个窗口，不是 7 天套在 1 天规则上。
    expect(batch?.signals[0]!.window).toEqual({ unit: 'calendar-days', amount: 1, upperBoundMs: DAY_MS })
  })

  /**
   * 用户 2026-12-08：「每天一次分析雷打不动，平静日也要跑」。
   * 平静日只有到货那一条（阈值一条都不成立），扫描仍要排出 `capital` 批。
   */
  it('queues a capital batch even on a quiet day: the arrival rule alone is enough', async () => {
    const target = host(snapshot(Array.from({ length: 12 }, () => 300 * G)))
    attachModuleSignals(target)
    const plan = planSignalScan(await target.queryModuleSignals({ asOf: AS_OF }))
    const batch = plan.batches.find(candidate => candidate.moduleId === 'capital')
    expect(batch?.signals.map(entry => entry.signal.ruleId)).toEqual(['stablecoin-daily-arrival'])
    expect(plan.eligible).toBe(1)
  })
})