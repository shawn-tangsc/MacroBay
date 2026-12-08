import { describe, expect, it } from 'vitest'

import { POLICY_PATH_OUTCOMES, type PolicyPathDistribution } from '../../../contracts/policyPath'
import { analysisBudgetPolicy } from '../analysis/analysisBudgetPolicy'
import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'
import type { PolicyPathContextRead } from '../policy-path/policyPathQueryService'
import { createUstRatesSignalQuery, curveReadingOf, pathReadingOf } from './ustRatesSignal'

/**
 * 生产者这一层的用例：读数 → 信号，只测**接线与去重**，阈值算得对不对住在
 * `analysis/ustRatesTriggerPolicy.test.ts`。
 *
 * 守的是四件会被改坏的事：曲线与路径各出一条且模块 id 相同、桶按数据所属的那一天（同一天再扫
 * 不产出第二份）、读炸是「读不到」而不是「今天很平静」、利差读快照那一份而不是在这里再减一遍。
 */

const AS_OF = '2026-12-04T21:30:00.000Z'

function windowOf(points: readonly (readonly [string, number])[]) {
  return points.map(([period, value]) => ({ period, value }))
}

function snapshot(overrides: {
  readings?: readonly ReturnType<typeof reading>[]
  spreads?: readonly ReturnType<typeof spread>[]
} = {}): MacroRatesSnapshot {
  return {
    state: 'available',
    asOf: AS_OF,
    readings: overrides.readings ?? [
      reading('DGS2', [['2026-12-03', 4.2], ['2026-12-04', 4.21]]),
      reading('DGS10', [['2026-12-03', 4.4], ['2026-12-04', 4.48]]),
      reading('DFII10', [['2026-12-03', 1.9], ['2026-12-04', 1.91]])
    ],
    spreads: [...(overrides.spreads ?? [])],
    caveats: ['official-daily-close']
  }
}

function reading(seriesId: string, points: readonly (readonly [string, number])[]) {
  const window = windowOf(points)
  const head = window[window.length - 1]!
  return {
    seriesId,
    metricKey: seriesId,
    actual: head.value,
    period: head.period,
    window,
    ...(window.length > 1 ? { previous: window[window.length - 2]!.value } : {})
  }
}

function spread(points: readonly (readonly [string, number])[]) {
  const window = windowOf(points)
  const head = window[window.length - 1]!
  return {
    key: 'us10y-minus-us2y' as const,
    actual: head.value,
    period: head.period,
    window,
    ...(window.length > 1 ? { previous: window[window.length - 2]!.value } : {})
  }
}

function distribution(leading: (typeof POLICY_PATH_OUTCOMES)[number], share: number): PolicyPathDistribution {
  const values = Object.fromEntries(POLICY_PATH_OUTCOMES.map((outcome) => [outcome, 0])) as Record<string, number>
  values[leading] = share
  for (const outcome of POLICY_PATH_OUTCOMES) if (outcome !== leading) values[outcome] = (1 - share) / 4
  return values as PolicyPathDistribution
}

function pathRead(overrides: { changeInPp24h?: number; expectationChange24hBp?: number } = {}): PolicyPathContextRead {
  return {
    state: 'available',
    reading: {
      meetingDate: '2026-12-16',
      daysUntilMeeting: 12,
      hasProjectionMaterials: true,
      phase: { kind: 'pre-meeting' },
      staleness: 'live',
      probability: {
        venue: 'polymarket',
        asOf: '2026-12-04T20:00:00.000Z',
        outcome: 'no-change',
        value: 0.57,
        distribution: distribution('no-change', 0.57),
        ...(overrides.changeInPp24h === undefined ? {} : { changeInPp24h: overrides.changeInPp24h }),
        ...(overrides.expectationChange24hBp === undefined ? {} : { expectationChange24hBp: overrides.expectationChange24hBp })
      }
    }
  } as PolicyPathContextRead
}

function producer(snapshotResult: MacroRatesSnapshot | undefined, path: PolicyPathContextRead) {
  return createUstRatesSignalQuery({
    readRates: () => snapshotResult,
    readPolicyPath: async () => path
  })
}

describe('国债曲线与利率路径的信号', () => {
  it('10Y 单日 8bp：一条 curve-shift，模块是 ust-rates，桶是数据所属的交易日', async () => {
    const entries = await producer(snapshot(), pathRead({ changeInPp24h: 0.4, expectationChange24hBp: 0.5 }))
      .query({ asOf: AS_OF })
    const curve = entries.find((entry) => entry.signal.ruleId === 'curve-shift')
    expect(curve?.signal.moduleId).toBe('ust-rates')
    expect(curve?.signal.readiness).toBe('available')
    expect(curve?.signal.observedAt).toBe('2026-12-04T00:00:00.000Z')
    expect(curve?.signal.dedupeKey).toBe('ust-rates:curve-shift:market:2026-12-04')
    // 曲线按交易日读回：窗口是一个交易日，不是 24 小时。
    expect(curve?.window).toEqual({ unit: 'trading-days', amount: 1, upperBoundMs: null })
    expect(curve?.signal.values.change10yBp).toBe(8)
  })

  it('同一天再扫一次（不同时刻）还是同一个桶键：同一天不产出第二份', async () => {
    const first = await producer(snapshot(), pathRead()).query({ asOf: AS_OF })
    const second = await producer(snapshot(), pathRead()).query({ asOf: '2026-12-04T23:59:00.000Z' })
    const keyOf = (entries: readonly { signal: { ruleId: string; dedupeKey: string } }[]) =>
      entries.find((entry) => entry.signal.ruleId === 'curve-shift')?.signal.dedupeKey
    expect(keyOf(first)).toBe(keyOf(second))
  })

  it('两条规则同日都命中：两条信号、两个规则键、一个模块', async () => {
    const entries = await producer(snapshot(), pathRead({ changeInPp24h: 12, expectationChange24hBp: 9 }))
      .query({ asOf: AS_OF })
    expect(entries.map((entry) => entry.signal.ruleId).sort()).toEqual(['curve-shift', 'policy-path-repricing'])
    expect(new Set(entries.map((entry) => entry.signal.moduleId))).toEqual(new Set(['ust-rates']))
    expect(entries.map((entry) => entry.signal.dedupeKey).sort()).toEqual([
      'ust-rates:curve-shift:market:2026-12-04',
      'ust-rates:policy-path-repricing:market:2026-12-04'
    ])
    // 路径按观测所属的 UTC 日去重，窗口是日历日。
    const path = entries.find((entry) => entry.signal.ruleId === 'policy-path-repricing')
    expect(path?.signal.observedAt).toBe('2026-12-04T20:00:00.000Z')
    expect(path?.window).toEqual({ unit: 'calendar-days', amount: 1, upperBoundMs: 86_400_000 })
  })

  it('利差读的是快照里算好的那一条，不在这里再减一遍', async () => {
    // 两条腿各自只动 1bp，命中只可能来自快照给的利差读数（+40bp → +30bp）。
    const result = snapshot({
      readings: [
        reading('DGS2', [['2026-12-03', 4.2], ['2026-12-04', 4.21]]),
        reading('DGS10', [['2026-12-03', 4.4], ['2026-12-04', 4.41]]),
        reading('DFII10', [['2026-12-03', 1.9], ['2026-12-04', 1.91]])
      ],
      spreads: [spread([['2026-12-03', 0.4], ['2026-12-04', 0.3]])]
    })
    const entries = await producer(result, pathRead()).query({ asOf: AS_OF })
    const curve = entries.find((entry) => entry.signal.ruleId === 'curve-shift')
    expect(curve?.signal.values.changeSpreadBp).toBe(-10)
    expect(curve?.signal.values.change10yBp).toBeUndefined()
  })

  it('源被读者关掉：路径不出信号，也不当成缺口', async () => {
    const entries = await producer(snapshot(), { state: 'disabled' }).query({ asOf: AS_OF })
    expect(entries.map((entry) => entry.signal.ruleId)).toEqual(['curve-shift'])
  })

  it('读炸是「读不到」：出一条 unavailable，只写覆盖数、一个读数都不留', async () => {
    const entries = await createUstRatesSignalQuery({
      readRates: () => { throw new Error('store down') },
      readPolicyPath: async () => { throw new Error('venue down') }
    }).query({ asOf: AS_OF })
    expect(entries).toHaveLength(2)
    for (const entry of entries) {
      expect(entry.signal.readiness).toBe('unavailable')
      expect(entry.signal.values).toEqual({ covered: 0, required: entry.signal.ruleId === 'curve-shift' ? 4 : 2 })
    }
  })

  it('快照整块不可用 / 只有一天：分别 no-new-reading 与 no-baseline，都是 unavailable', async () => {
    const unavailable = await producer({ state: 'unavailable' }, pathRead()).query({ asOf: AS_OF })
    expect(unavailable.find((entry) => entry.signal.ruleId === 'curve-shift')?.signal.readiness).toBe('unavailable')

    const singleDay = snapshot({
      readings: [
        reading('DGS2', [['2026-12-04', 4.21]]),
        reading('DGS10', [['2026-12-04', 4.48]]),
        reading('DFII10', [['2026-12-04', 1.91]])
      ]
    })
    const entries = await producer(singleDay, pathRead()).query({ asOf: AS_OF })
    const curve = entries.find((entry) => entry.signal.ruleId === 'curve-shift')
    expect(curve?.signal.readiness).toBe('unavailable')
    expect(curve?.signal.values).toEqual({ covered: 0, required: 4 })
  })

  it('平静的一天一条都不产出（安静不是信号）', async () => {
    const flat = snapshot({
      readings: [
        reading('DGS2', [['2026-12-03', 4.2], ['2026-12-04', 4.21]]),
        reading('DGS10', [['2026-12-03', 4.4], ['2026-12-04', 4.41]]),
        reading('DFII10', [['2026-12-03', 1.9], ['2026-12-04', 1.91]])
      ]
    })
    const entries = await producer(flat, pathRead({ changeInPp24h: 0.2, expectationChange24hBp: 0.3 }))
      .query({ asOf: AS_OF })
    expect(entries).toEqual([])
  })
})

describe('模块日额', () => {
  it('ust-rates 一天最多 2 次（曲线 1 + 路径 1 的后备）', () => {
    expect(analysisBudgetPolicy.moduleQuotas['ust-rates']).toEqual({ daily: 2 })
  })
})

describe('读数映射', () => {
  it('curveReadingOf：窗口最后两点，各自带观测日；缺的腿不编一个值', () => {
    const reading0 = curveReadingOf(snapshot({ spreads: [spread([['2026-12-03', 0.4], ['2026-12-04', 0.34]])] }), AS_OF)
    expect('arms' in reading0).toBe(true)
    if (!('arms' in reading0)) return
    expect(reading0.arms['10y']).toEqual({ latest: { day: '2026-12-04', value: 4.48 }, previous: { day: '2026-12-03', value: 4.4 } })
    expect(reading0.arms.spread?.latest.value).toBe(0.34)
  })

  it('pathReadingOf：只有会议没有盘口时是 unavailable（不是没动）', () => {
    const read = { state: 'available', reading: { meetingDate: '2026-12-16' } } as unknown as PolicyPathContextRead
    expect(pathReadingOf(read)).toEqual({ state: 'unavailable' })
  })
})

/**
 * 源滞后要具名（2026-12-08 用户的真问题：利率迟迟不响，是不是没跑）。
 *
 * FRED 的日收盘是 T+1 发布，所以「最新一条落后一个交易日」正常（周末、假期也在这里）；
 * 落后两个及以上才是它没按节拍发——这时产出 `no-new-reading`，而不是拿着旧的一对判「今天没事」。
 */
describe('曲线读数的新鲜度', () => {
  const flat = (latestDay: string) => snapshot({
    readings: [
      reading('DGS2', [['2026-12-03', 4.86], [latestDay, 4.79]]),
      reading('DGS10', [['2026-12-03', 5.08], [latestDay, 5.01]]),
      reading('DFII10', [['2026-12-03', 2.95], [latestDay, 2.9]])
    ]
  })

  it('落后一个交易日是正常发布滞后：照常判', () => {
    // 12-04 的最新收盘，在 12-08 15:58Z（周一收盘后、周二还在盘中）看到：落后 1 个交易日。
    const reading0 = curveReadingOf(flat('2026-12-04'), '2026-12-08T15:58:00.000Z')
    expect('arms' in reading0).toBe(true)
    // 周末同理：周六看到周五的收盘，落后 0。
    expect('arms' in curveReadingOf(flat('2026-12-04'), '2026-12-05T12:00:00.000Z')).toBe(true)
  })

  it('落后两个及以上交易日：no-new-reading，不拿旧的一对判「今天没事」', () => {
    const stale = curveReadingOf(flat('2026-12-04'), '2026-12-09T23:00:00.000Z')
    expect(stale).toEqual({ state: 'no-new-reading' })
  })
})
