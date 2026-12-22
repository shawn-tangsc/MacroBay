import { describe, expect, it } from 'vitest'

import { moduleSignalContract, type ModuleSignal } from '@capabilities/shared-contracts'

import type { CapitalConditionsSnapshotResult } from '../contracts/capitalConditionsQueryTypes'
import { snapshotFromStablecoinSeries } from '../contracts/stablecoinDailySeries'
import {
  buildCapitalStablecoinSignals,
  capitalRuleWindowDays,
  capitalStablecoinUnavailableSignals,
  createCapitalStablecoinSignalQuery
} from './capitalStablecoinSignal'
import { stablecoinTriggerPolicy } from './stablecoinTriggerPolicy'

function isValidCapitalSignal(signal: ModuleSignal): boolean {
  return signal.version === moduleSignalContract.version
    && signal.moduleId === 'capital'
    && moduleSignalContract.ruleIdPattern.test(signal.ruleId)
    && signal.asset === null
    && (moduleSignalContract.severities as readonly string[]).includes(signal.severity)
    && Number.isFinite(Date.parse(signal.observedAt))
    && signal.triggerOwner === 'module-signal'
}

/**
 * 资金面信号：把判定结果组装成模块信号。
 *
 * 每条用例钉一个**读者或账本能感觉到**的差别：三条规则各叫各的、数据日与抓取时刻分开、
 * 窗口不够就说不够（不拿四天冒充七天）、读不到不等于安静。阈值一个都不在这里测——
 * 它们住在 `analysis/stablecoinTriggerPolicy.ts`，这里测的是「怎么变成一条信号」。
 */
const DAY_MS = 86_400_000
const G = 1_000_000_000
const AS_OF = '2026-11-20T03:00:00.000Z'

function rowsFor(totals: readonly number[], lastTradingDate = '2026-11-19') {
  const lastMs = Date.parse(`${lastTradingDate}T00:00:00.000Z`)
  return totals.map((totalUsd, index) => ({
    tradingDate: new Date(lastMs - (totals.length - 1 - index) * DAY_MS).toISOString().slice(0, 10),
    netFlowUsd: index === 0 ? 0 : totalUsd - totals[index - 1]!,
    totalUsd
  }))
}

function snapshotFrom(totals: readonly number[], asOf = AS_OF): CapitalConditionsSnapshotResult {
  const rows = rowsFor(totals)
  const derived = snapshotFromStablecoinSeries(rows)!
  return {
    state: 'available',
    asOf,
    etf: { state: 'unavailable' },
    coreStablecoins: {
      observedAt: `${rows.at(-1)!.tradingDate}T00:00:00.000Z`,
      verifiedAt: asOf,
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

/**
 * 三条同时成立：末段 7 天净流出、最后一根 −1.0%（−30 亿），且 5 日累计从 +100 亿翻到 −80 亿。
 */
const ALL_THREE = [
  ...Array.from({ length: 12 }, () => 300 * G),
  303 * G, 290 * G, 305 * G, 303 * G, 302 * G, 301 * G, 300 * G, 297 * G
]

/** 只有翻转：最后一天几乎不动，但 5 日累计由正转负、幅度 3.2%。 */
const FLIP_ONLY = [
  ...Array.from({ length: 12 }, () => 300 * G),
  300 * G, 290 * G, 310 * G, 305 * G, 302 * G, 301 * G, 299.8 * G, 300 * G
]

describe('三条规则各叫各的', () => {
  it('同时成立时产出三条合法信号，覆盖数按各自的分母写', () => {
    const signals = buildCapitalStablecoinSignals(snapshotFrom(ALL_THREE), AS_OF)
    // 到货那条恒在最前：用户 2026-12-07「数据一到就分析，不等阈值」。
    expect(signals.map((signal) => signal.ruleId)).toEqual([
      'stablecoin-daily-arrival',
      'stablecoin-daily-jump',
      'stablecoin-flow-7d',
      'stablecoin-direction-flip'
    ])
    for (const signal of signals) {
      expect(isValidCapitalSignal(signal)).toBe(true)
      expect(signal.moduleId).toBe('capital')
      expect(signal.asset).toBeNull()
      expect(signal.severity).toBe('medium')
      expect(signal.readiness).toBe('available')
      expect(signal.cadence).toEqual({ kind: 'calendar-day' })
      expect(signal.triggerOwner).toBe('module-signal')
    }
    // 到货那条按 1 天写覆盖（它要的是「新的一天到了」，不是某个窗口成立）。
    expect(signals.map((signal) => [signal.values.coveredDays, signal.values.requiredDays])).toEqual([
      [1, 1],
      [1, 1],
      [7, 7],
      // 翻转判两个 5 日窗口，各要 6 根柱、重叠一天 → 6 个可用日差。
      [6, 6]
    ])
    // 金额是各自窗口的净流：到货与单日同一天（−30 亿），其余 −60 亿、−80 亿；方向都是流出。
    expect(signals.map((signal) => signal.values.netFlowUsd)).toEqual([-3 * G, -3 * G, -6 * G, -8 * G])
    expect(signals.map((signal) => signal.values.direction)).toEqual([-1, -1, -1, -1])
  })

  it('去重键是「模块:规则:市场:数据日」，不含抓取时刻', () => {
    const signals = buildCapitalStablecoinSignals(snapshotFrom(ALL_THREE), AS_OF)
    expect(signals.map((signal) => signal.dedupeKey)).toEqual([
      'capital:stablecoin-daily-arrival:market:2026-11-19',
      'capital:stablecoin-daily-jump:market:2026-11-19',
      'capital:stablecoin-flow-7d:market:2026-11-19',
      'capital:stablecoin-direction-flip:market:2026-11-19'
    ])
  })

  it('23:58Z 才落库的数据仍记在它描述的那一天', () => {
    const signals = buildCapitalStablecoinSignals(
      snapshotFrom(ALL_THREE, '2026-11-19T23:58:00.000Z'),
      '2026-11-19T23:58:00.000Z'
    )
    expect(signals[0]!.observedAt).toBe('2026-11-19T00:00:00.000Z')
    expect(signals[0]!.dedupeKey).toBe('capital:stablecoin-daily-arrival:market:2026-11-19')
  })

  it('同一天重复读两次，信号逐字相同（桶不会因为多读一次就变）', () => {
    const first = buildCapitalStablecoinSignals(snapshotFrom(ALL_THREE), AS_OF)
    const second = buildCapitalStablecoinSignals(snapshotFrom(ALL_THREE), '2026-11-20T04:30:00.000Z')
    expect(second).toEqual(first)
  })
})

describe('只有该响的那条响', () => {
  it('单日与 7 日都安静、只有 5 日翻转成立：只产出一条翻转信号', () => {
    const signals = buildCapitalStablecoinSignals(snapshotFrom(FLIP_ONLY), AS_OF)
    expect(signals.map((signal) => signal.ruleId)).toEqual(['stablecoin-daily-arrival', 'stablecoin-direction-flip'])
    expect(signals[1]!.values).toMatchObject({ netFlowUsd: -10 * G, direction: -1, coveredDays: 6, requiredDays: 6 })
  })

  /**
   * **本次改动的核心用例**（用户 2026-12-07：「数据一到就分析，不等过阈值」；2026-12-08 追加
   * 「每天一次雷打不动，平静日也要跑」）。极平静的一天（1 日 0.01%、7 日 0.05%）也**必须**
   * 产出到货信号；把无条件产出删掉、改成「平静就不产」，这条立刻红。
   */
  it('极平静的一天照样产出一条到货信号（每天一次雷打不动）', () => {
    const flat = Array.from({ length: 20 }, () => 300 * G)
    const signals = buildCapitalStablecoinSignals(snapshotFrom(flat), AS_OF)
    expect(signals.map((signal) => signal.ruleId)).toEqual(['stablecoin-daily-arrival'])
    expect(signals[0]).toMatchObject({ readiness: 'available', severity: 'medium', moduleId: 'capital' })
    expect(Math.abs(signals[0]!.values.percent!)).toBeLessThan(0.3)
  })
})

describe('窗口不够就说不够', () => {
  it('5 根柱只够 1 日那格：7 日 4/7、翻转 4/6，都不带任何读数', () => {
    const short = [301 * G, 300.8 * G, 300.6 * G, 300.4 * G, 300.2 * G]
    const signals = buildCapitalStablecoinSignals(snapshotFrom(short), AS_OF)
    expect(signals.map((signal) => [signal.ruleId, signal.values.coveredDays, signal.values.requiredDays])).toEqual([
      ['stablecoin-daily-arrival', 1, 1],
      ['stablecoin-flow-7d', 4, 7],
      ['stablecoin-direction-flip', 4, 6]
    ])
    // 到货那条在窗口不足时照样成立（两天的差就算出来了），所以只查其余两条。
    for (const signal of signals.filter((entry) => entry.ruleId !== 'stablecoin-daily-arrival')) {
      expect(signal.readiness).toBe('unavailable')
      expect(signal.severity).toBe('low')
      expect(signal.values.netFlowUsd).toBeUndefined()
      expect(signal.values.percent).toBeUndefined()
      expect(isValidCapitalSignal(signal)).toBe(true)
    }
    // 到货那条仍要过契约校验：它的 readings 是真的，只是窗口按 1 天写。
    expect(isValidCapitalSignal(signals[0]!)).toBe(true)
  })

  /**
   * 六根柱是翻转那条最容易写错的一档：今天的 5 日窗口算得出来（要 6 根），
   * 但前一天的 5 日窗口算不出来，所以**判不了**。写成「窗口齐全、没翻转」就等于
   * 把「拿不到」画成「没有」——这一条就是为了让那一档不再是空白。
   */
  it('6 根柱：翻转判不了，给 unavailable 5/6，不许当成「没翻转」', () => {
    // 最后一天只动了 −2 亿（0.07%），单日那条不响，正好只看翻转这一档。
    const six = [290 * G, 305 * G, 303 * G, 302 * G, 299.8 * G, 299.6 * G]
    const signals = buildCapitalStablecoinSignals(snapshotFrom(six), AS_OF)
    expect(signals.map((signal) => signal.ruleId)).toEqual(['stablecoin-daily-arrival', 'stablecoin-flow-7d', 'stablecoin-direction-flip'])
    const flip = signals.find((signal) => signal.ruleId === 'stablecoin-direction-flip')!
    expect(flip.readiness).toBe('unavailable')
    expect(flip.values).toEqual({ coveredDays: 5, requiredDays: 6 })
  })

  it('7 根柱：两个 5 日窗口都在，翻转给出 available 6/6', () => {
    const seven = [290 * G, 305 * G, 303 * G, 302 * G, 300 * G, 297.5 * G, 297 * G]
    const signals = buildCapitalStablecoinSignals(snapshotFrom(seven), AS_OF)
    expect(signals.map((signal) => signal.ruleId)).toEqual(['stablecoin-daily-arrival', 'stablecoin-flow-7d', 'stablecoin-direction-flip'])
    const flip = signals.find((signal) => signal.ruleId === 'stablecoin-direction-flip')!
    expect(flip.readiness).toBe('available')
    expect(flip.values).toMatchObject({ coveredDays: 6, requiredDays: 6, direction: -1 })
  })

  /**
   * 同一数据日再跑一次：**桶键不变**，账本第二次会把它判成同一个事件、不再开一次分析。
   * 传不传上一份序列都一样（`previousFlows` 只影响 values 里那两格「改写了几天」，不影响桶）。
   */
  it('同一数据日第二次刷新：到货信号的桶键逐字相同（账本按它挡第二次）', () => {
    const first = buildCapitalStablecoinSignals(snapshotFrom(ALL_THREE), AS_OF)
    const second = buildCapitalStablecoinSignals(snapshotFrom(ALL_THREE), '2026-11-20T04:30:00.000Z', snapshotFrom(ALL_THREE).state === 'available' ? (snapshotFrom(ALL_THREE) as never) && undefined : undefined)
    const arrivalOf = (signals: readonly { ruleId: string; dedupeKey: string }[]) =>
      signals.find((signal) => signal.ruleId === 'stablecoin-daily-arrival')!.dedupeKey
    expect(arrivalOf(second)).toBe(arrivalOf(first))
    expect(arrivalOf(first)).toBe('capital:stablecoin-daily-arrival:market:2026-11-19')
  })

  it('读不到：三条各一条 unavailable，覆盖写 0，observedAt 退回查询时刻', () => {
    const signals = capitalStablecoinUnavailableSignals(AS_OF)
    expect(signals).toHaveLength(3)
    expect(signals.map((signal) => signal.values.coveredDays)).toEqual([0, 0, 0])
    expect(signals.every((signal) => signal.readiness === 'unavailable')).toBe(true)
    expect(signals[0]!.observedAt).toBe(AS_OF)
    expect(signals[0]!.dedupeKey).toBe('capital:stablecoin-daily-jump:market:2026-11-20')
  })
})


/**
 * 判定那一刻用的是哪把尺、读数是多少，必须落在 `values` 里：阈值会变，事后要能念
 * 「−1.8% 超过 −1.5%」。用例从 policy 取期望值比对，**不写死数字**——写死就成了第二份真值。
 */
describe('触发证据带上阈值与实测值', () => {
  it('三个窗口的阈值与实测值都与 policy 逐字相等', () => {
    const signals = buildCapitalStablecoinSignals(snapshotFrom(ALL_THREE), AS_OF)
    const byRule = new Map(signals.map((signal) => [signal.ruleId, signal.values]))
    const policy = stablecoinTriggerPolicy

    const daily = byRule.get('stablecoin-daily-jump')!
    expect(daily.thresholdPct).toBe(policy.dailyJump.outflowPercent)
    expect(daily.thresholdUsd).toBe(policy.dailyJump.outflowUsd)
    expect(daily.observedPct).toBe(daily.percent)
    expect(daily.observedUsd).toBe(daily.netFlowUsd)

    const weekly = byRule.get('stablecoin-flow-7d')!
    expect(weekly.thresholdPct).toBe(policy.flow7d.outflowPercent)
    expect(weekly.thresholdUsd).toBe(policy.flow7d.outflowUsd)
    expect(weekly.observedPct).toBe(weekly.percent)

    const flip = byRule.get('stablecoin-direction-flip')!
    // 翻转只比幅度：阈值按方向取符号，金额那组不写（不设绝对兜底，写了就是假门槛）。
    expect(flip.thresholdPct).toBe(-policy.directionFlip.minimumMagnitudePercent)
    expect(flip.thresholdUsd).toBeUndefined()
    expect(flip.observedUsd).toBeUndefined()
    expect(flip.observedPct).toBe(flip.percent)
  })

  it('方向决定符号：上行两组都是正数、用的是上行那一档', () => {
    const rising = [...Array.from({ length: 12 }, () => 300 * G), 299 * G, 300 * G]
    const signals = buildCapitalStablecoinSignals(snapshotFrom(rising), AS_OF)
    const daily = signals.find((signal) => signal.ruleId === 'stablecoin-daily-jump')!
    expect(daily.values.direction).toBe(1)
    expect(daily.values.thresholdPct).toBe(stablecoinTriggerPolicy.dailyJump.inflowPercent)
    expect(daily.values.thresholdUsd).toBe(stablecoinTriggerPolicy.dailyJump.inflowUsd)
    expect(daily.values.observedPct!).toBeGreaterThan(0)
    expect(daily.values.observedUsd!).toBeGreaterThan(0)

    const falling = buildCapitalStablecoinSignals(snapshotFrom(ALL_THREE), AS_OF)
    // 到货那条没有「阈值 vs 实测」对，只查三条阈值规则。
    for (const signal of falling.filter((entry) => entry.ruleId !== 'stablecoin-daily-arrival')) {
      expect(signal.values.observedPct!).toBeLessThan(0)
      expect(signal.values.thresholdPct!).toBeLessThan(0)
      // 实测值必须真的过线：这条会红，如果阈值被写成绝对值或抄错方向。
      expect(signal.values.observedPct!).toBeLessThanOrEqual(signal.values.thresholdPct!)
    }
  })
})

describe('生产者：读卡片那份快照，窗口按规则打包', () => {
  it('三条信号的窗口是 1 / 7 / 5 个日历日', async () => {
    const producer = createCapitalStablecoinSignalQuery({ readSnapshot: async () => snapshotFrom(ALL_THREE) })
    const entries = await producer.query({ asOf: AS_OF })
    expect(entries.map((entry) => entry.window)).toEqual([
      { unit: 'calendar-days', amount: 1, upperBoundMs: DAY_MS },
      { unit: 'calendar-days', amount: 1, upperBoundMs: DAY_MS },
      { unit: 'calendar-days', amount: 7, upperBoundMs: 7 * DAY_MS },
      { unit: 'calendar-days', amount: 5, upperBoundMs: 5 * DAY_MS }
    ])
    expect(entries.map((entry) => entry.signal.ruleId)).toEqual([
      'stablecoin-daily-arrival',
      'stablecoin-daily-jump',
      'stablecoin-flow-7d',
      'stablecoin-direction-flip'
    ])
  })

  it('组装时抛了：不许伪装成「读不到」，错误继续往上抛', async () => {
    // 读成功、但快照本身是个坏对象（这里让取字段时抛）。这类是程序错误，
    // 记成「这一路读不到」会让真正的 bug 以后再也查不出来。
    const hostile = {
      state: 'available',
      asOf: AS_OF,
      etf: { state: 'unavailable' },
      conclusion: 'partial',
      get coreStablecoins(): never { throw new Error('build bug') }
    } as unknown as CapitalConditionsSnapshotResult
    const producer = createCapitalStablecoinSignalQuery({ readSnapshot: async () => hostile })
    await expect(producer.query({ asOf: AS_OF })).rejects.toThrow('build bug')
  })

  it('读的时候抛了：不吞成「今天没事」，三条 unavailable 照出', async () => {
    const producer = createCapitalStablecoinSignalQuery({
      readSnapshot: async () => { throw new Error('read failed') }
    })
    const entries = await producer.query({ asOf: AS_OF })
    expect(entries).toHaveLength(3)
    expect(entries.every((entry) => entry.signal.readiness === 'unavailable')).toBe(true)
  })

  it('规则窗口天数查不到时不猜默认值', () => {
    expect(capitalRuleWindowDays('stablecoin-flow-7d')).toBe(7)
    expect(capitalRuleWindowDays('not-a-rule')).toBeUndefined()
  })

  it('每条信号在产生时就带殿上那一行的对象与摘要（写日志时不猜）', () => {
    // Chief 2026-12-11：殿上那格原来是空 {}。对象要跟规则窗口走，摘要是两行读数。
    const signals = buildCapitalStablecoinSignals(snapshotFrom(ALL_THREE), AS_OF)
    // `ModuleSignal` 是按 moduleId 的联合：subject 只挂在带它的那一支上，读之前按形状取。
    const subject = (ruleId: string): { subjectLabel?: string; subjectSummary?: string } | undefined =>
      signals.find((signal) => signal.ruleId === ruleId) as { subjectLabel?: string; subjectSummary?: string } | undefined
    expect(subject('stablecoin-daily-arrival')?.subjectLabel).toMatch(/^稳定币 1 日净流 · /)
    expect(subject('stablecoin-daily-arrival')?.subjectSummary).toContain('读数：稳定币总量')
    expect(subject('stablecoin-flow-7d')?.subjectLabel).toMatch(/^稳定币 7 日净流 · /)
    // 5 日累计那条讲 5 日，不是所有规则统一写 7 日。
    expect(subject('stablecoin-direction-flip')?.subjectLabel).toMatch(/^稳定币 5 日累计 · /)
  })
})
