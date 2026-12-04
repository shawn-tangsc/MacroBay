import { describe, expect, it } from 'vitest'

import {
  settledSegmentDrift,
  settledSegmentDriftLogLine,
  settledSegmentDriftPolicy,
  type SettledDayRow
} from './settledSegmentDrift'

/**
 * 2026-12-02 那次「整段换文件」的回放。
 *
 * 数值取自当天现场的记录（快照历史里 00:11 / 01:11 / 02:00 三份快照，以及逐日差表）；
 * 单位是**百万美元**——这个函数只比比例与天数，单位不影响判定，写成百万是为了让 31 天能读得下来。
 * 原始快照已过 30 小时保留期（`historyCoverageMs`），无法逐位回放，但**差异指纹是实测的**：
 * 11-01…11-27 每天稳定差 0.78~0.85B，11-28/11-29 两天逐位相同，11-30 差 21.2M，12-01 差 +364.9M。
 */
const DAYS = [
  '2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06',
  '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12',
  '2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18',
  '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24',
  '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30',
  '2026-12-01'
]

/** 02:00 那一轮读到的（与源端逐字一致的那一版）。00:11 的版本与它相同。 */
const CURRENT = [
  295119.4, 294398.3, 293426.2, 292568.0, 292083.3, 291078.0,
  290180.8, 290227.7, 289962.0, 289118.8, 288200.1, 287779.6,
  286924.8, 286195.4, 286249.3, 286186.6, 285593.0, 285399.8,
  284387.1, 282568.6, 281650.1, 281628.8, 281869.0, 282358.7,
  281594.4, 281339.6, 281052.6, 281317.4, 280749.7, 280394.4,
  279764.7
]

/** 01:11 那一轮读到的旧版整文件（就是用户在卡上看到 −10.2 亿 / +10.1 亿的那一版）。 */
const STALE = [
  295918.6, 295179.8, 294224.0, 293369.1, 292885.3, 291867.6,
  290983.2, 291025.6, 290759.1, 289913.3, 289010.2, 288593.8,
  287725.4, 287001.4, 287044.2, 287038.2, 286382.5, 286198.0,
  285168.7, 283364.4, 282435.6, 282419.1, 282667.9, 283178.5,
  282401.7, 282151.8, 281867.9, 281317.4, 280749.7, 280415.6,
  279399.7
]

function series(millions: readonly number[], days: readonly string[] = DAYS): SettledDayRow[] {
  return millions.map((value, index) => ({ tradingDate: days[index]!, totalUsd: value * 1_000_000 }))
}

describe('settledSegmentDrift：把「整段换文件」变成一行事实', () => {
  it('回放 01:11 旧版 vs 02:00 新版 → restated，31 天里 29 天不同、27 天落在最近窗口之外', () => {
    const drift = settledSegmentDrift(series(STALE), series(CURRENT))
    expect(drift.outcome).toBe('restated')
    expect(drift.comparedDays).toBe(31)
    // 11-28 / 11-29 两天逐位相同，其余 29 天都变了。
    expect(drift.changedDays).toBe(29)
    // 最近 3 天（12-01、11-30、11-29）里的改动是正常修订窗口，不计入「重述证据」。
    expect(drift.changedBeforeDays).toBe(27)
    expect(drift.maxDayDeltaRatio).toBeGreaterThan(0.001)
  })

  it('回放 00:11 vs 02:00 → coherent（同一版文件，逐位相同）', () => {
    const drift = settledSegmentDrift(series(CURRENT), series(CURRENT))
    expect(drift).toEqual({
      outcome: 'coherent',
      comparedDays: 31,
      changedDays: 0,
      maxDayDeltaRatio: 0,
      changedBeforeDays: 0
    })
  })

  it('只有最近几天被修订（正常补报）→ coherent，不冤枉成重述', () => {
    const revised = [...CURRENT]
    revised[30] = CURRENT[30]! - 629.7 // 12-01 从 279.7647 改成 279.1350
    revised[29] = CURRENT[29]! - 21.2
    const drift = settledSegmentDrift(series(CURRENT), series(revised))
    expect(drift.outcome).toBe('coherent')
    expect(drift.changedDays).toBe(2)
    expect(drift.changedBeforeDays).toBe(0)
  })

  it('窗口之外只改一天 → 仍是 coherent（门槛是 2 天，不是 1 天）', () => {
    const revised = [...CURRENT]
    revised[5] = CURRENT[5]! - 800 // 11-06 单独下修 0.8B
    const drift = settledSegmentDrift(series(CURRENT), series(revised))
    expect(drift.outcome).toBe('coherent')
    expect(drift.changedBeforeDays).toBe(1)
  })

  it('新的那份多出一天（回填的一天）不算改动：只比两份都有的已结算日', () => {
    const next = series([...CURRENT, 279_000.0], [...DAYS, '2026-12-02'])
    const drift = settledSegmentDrift(series(CURRENT), next)
    expect(drift.comparedDays).toBe(31)
    expect(drift.changedDays).toBe(0)
    expect(drift.outcome).toBe('coherent')
  })

  it('顺序无关：把两份都倒序，结果不变', () => {
    const forward = settledSegmentDrift(series(STALE), series(CURRENT))
    const backward = settledSegmentDrift(series([...STALE].reverse(), [...DAYS].reverse()), series([...CURRENT].reverse(), [...DAYS].reverse()))
    expect(backward).toEqual(forward)
  })

  it('坏行与空序列不算天数，也不抛', () => {
    const withJunk = [
      ...series(CURRENT),
      { tradingDate: 'not-a-date', totalUsd: 1 },
      { tradingDate: '2026-12-03', totalUsd: Number.NaN }
    ]
    expect(settledSegmentDrift(series(CURRENT), withJunk).comparedDays).toBe(31)
    expect(settledSegmentDrift([], series(CURRENT))).toEqual({
      outcome: 'coherent', comparedDays: 0, changedDays: 0, maxDayDeltaRatio: 0, changedBeforeDays: 0
    })
  })

  it('日志那一行：outcome + 四个计数，比例用万分比', () => {
    const line = settledSegmentDriftLogLine(settledSegmentDrift(series(STALE), series(CURRENT)))
    // 最大单日相对差落在 11-16（差 851.6M / 287.0B ≈ 0.30%），不是那 27 天的平均值 0.27%。
    expect(line).toBe('drift=restated compared=31 changed=29 before=27 maxDayDeltaBps=30')
    expect(settledSegmentDriftPolicy.minimumChangedBeforeDays).toBe(2)
  })
})
