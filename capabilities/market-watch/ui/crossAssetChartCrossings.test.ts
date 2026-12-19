import { describe, expect, it } from 'vitest'

import { crossingHintParams, crossingHintRows, crossingMarksOf, latestCrossingSentence, type CrossAssetChartLineId } from '@capabilities/market-watch/ui'

/**
 * ⓘ 里那几行换人，与图下那句同源。
 *
 * 「同源是结构保证」不是判据——这条用例守的是**映射**：谁超过谁的方向、读的是哪份记录、带没带时刻。
 * 方向写反时，图上那句与 ⓘ 那行会互相矛盾，而两边各自单看都像对的。
 */
const crossing = {
  a: 'btc' as const,
  b: 'eth' as const,
  reason: 'btc-eth' as const,
  previousAhead: 'eth' as const,
  currentAhead: 'btc' as const,
  observedAt: '2026-11-28T01:15:00.000Z',
  dedupeKey: 'btc-eth@2026-11-28T01:15:00.000Z'
}

describe('crossingHintRows', () => {
  it('keeps the direction of every record: who is ahead now, who was ahead before', () => {
    const rows = crossingHintRows([crossing])
    expect(rows).toHaveLength(1)
    // 现在领先的是 btc、原来是 eth——写反了这句话就变成「ETH 超过 BTC」，两条记录都对不上。
    expect(rows[0]).toMatchObject({ currentAhead: 'btc', previousAhead: 'eth' })
  })

  it('carries the observed instant of every record — the only way to locate the tick', () => {
    // 菱形不可聚焦、没有悬停：键盘与读屏能说出「哪一拍换的人」只有这个时刻。
    const rows = crossingHintRows([crossing])
    expect(rows[0]?.observedAt).toBe('2026-11-28T01:15:00.000Z')
  })

  it('keeps one row per record, in the order the snapshot carried them', () => {
    const second = { ...crossing, reason: 'leader-change' as const, a: 'gold' as const, b: 'btc' as const, previousAhead: 'btc' as const, currentAhead: 'gold' as const, observedAt: '2026-11-28T01:30:00.000Z', dedupeKey: 'btc-gold@2026-11-28T01:30:00.000Z' }
    const rows = crossingHintRows([crossing, second])
    expect(rows.map(row => row.currentAhead)).toEqual(['btc', 'gold'])
  })

  it('says nothing when the window had no crossing — no empty row, no placeholder', () => {
    // 24h 档但这一段确实没翻：ⓘ 里不许冒出一行空的换人。
    expect(crossingHintRows([])).toEqual([])
    expect(crossingHintRows(undefined)).toEqual([])
  })
})

describe('crossingHintParams', () => {
  it('fills each row with its own instant, through the clock the caller shares with the sentence', () => {
    const second = { ...crossing, previousAhead: 'btc' as const, currentAhead: 'gold' as const, observedAt: '2026-11-28T01:30:00.000Z' }
    const seen: string[] = []
    const params = crossingHintParams({
      crossings: [crossing, second],
      nameOf: id => ({ btc: 'BTC', eth: 'ETH', gold: '黄金' } as Record<string, string>)[id] ?? id,
      clockOf: instant => { seen.push(instant); return instant.slice(11, 16) }
    })
    // 每行带的是**自己那一条**的时刻，不是第一条的：两行同一时刻，越往下越错。
    expect(params.map(row => row.clock)).toEqual(['01:15', '01:30'])
    expect(seen).toEqual(['2026-11-28T01:15:00.000Z', '2026-11-28T01:30:00.000Z'])
    expect(params[0]).toEqual({ current: 'BTC', previous: 'ETH', clock: '01:15' })
  })

  it('produces no row, and asks for no clock, when the window had no crossing', () => {
    let asked = 0
    expect(crossingHintParams({ crossings: [], nameOf: id => id, clockOf: () => { asked += 1; return '00:00' } })).toEqual([])
    expect(asked).toBe(0)
  })
})

describe('latestCrossingSentence', () => {
  it('stays absent when there is no record, and reads the newest one when there is', () => {
    const copy = { crossingLatest: '最近一次：{crossing}', crossingName: '{current} 超过 {previous} · {clock}' }
    const nameOf = (id: string) => ({ btc: 'BTC', eth: 'ETH', gold: '黄金' } as Record<string, string>)[id] ?? id
    expect(latestCrossingSentence({ crossings: [], copy, nameOf, clockOf: () => '11-28 05:15' })).toBeUndefined()
    expect(latestCrossingSentence({
      crossings: [crossing] as never, copy, nameOf, clockOf: () => '11-28 05:15'
    })).toBe('最近一次：BTC 超过 ETH · 11-28 05:15')
  })
})

/**
 * 图上一枚菱形落在哪：**这一条是「缺值不画 / y 取两条腿读数中点 / 按拍点定位不插值」的唯一判据点**。
 *
 * 组件那条用例只断文字，坐标一律从这里来——所以这三条判据必须在这里各有一条直接用例，
 * 否则改坏一处（补一个点、把 y 换成单腿、按最近的格吸附）整张图会悄悄画错，而没有一条用例红。
 */
const grid = [
  Date.parse('2026-11-28T01:00:00.000Z'),
  Date.parse('2026-11-28T01:05:00.000Z'),
  Date.parse('2026-11-28T01:10:00.000Z')
]
const labels = ['01:00', '01:05', '01:10']
/** 落在横轴**中间那一格**（01:05）上的记录：这三条判据都拿它做基准。 */
const atTick = { ...crossing, observedAt: '2026-11-28T01:05:00.000Z', dedupeKey: 'btc-eth@2026-11-28T01:05:00.000Z' }
const curve = (values: readonly (number | null)[]) => values.map((value, index) => ({
  at: new Date(grid[index]!).toISOString(),
  returnPercent: value
}))
const marksInput = (input: Readonly<{
  crossings?: readonly unknown[]
  btc?: readonly (number | null)[]
  eth?: readonly (number | null)[]
  visible?: readonly CrossAssetChartLineId[]
}>) => ({
  crossings: (input.crossings ?? [atTick]) as never,
  curves: { index: curve([0, 0, 0]), btc: curve(input.btc ?? [0.2, 0.4, 0.6]), eth: curve(input.eth ?? [0.6, 0.4, 0.2]) } as never,
  visible: input.visible ?? ['index', 'btc', 'eth'],
  grid,
  labels
})

describe('crossingMarksOf', () => {
  it('puts the mark on the crossing tick, with y at the midpoint of the two legs', () => {
    const marks = crossingMarksOf(marksInput({}))
    expect(marks).toHaveLength(1)
    // BTC +0.40 / ETH +0.40 在这一拍相等——交点就在中间，不偏向任何一条腿。
    expect(marks[0]).toEqual({ label: '01:05', y: 0.4 })
    // y 是两条腿读数的均值，不是某一条腿的值：两侧都换掉，均值才跟着动。
    expect(crossingMarksOf(marksInput({ btc: [0, 0.2, 0], eth: [0, 0.8, 0] }))[0]?.y).toBeCloseTo(0.5)
    expect(crossingMarksOf(marksInput({ btc: [0, 0.1, 0], eth: [0, 0.3, 0] }))[0]?.y).toBeCloseTo(0.2)
  })

  it('draws nothing when either leg has no value at that tick — no invented point', () => {
    expect(crossingMarksOf(marksInput({ btc: [0.2, null, 0.6] }))).toEqual([])
    expect(crossingMarksOf(marksInput({ eth: [0.6, null, 0.2] }))).toEqual([])
  })

  it('draws nothing when the tick is not on the axis — no snapping to the nearest cell', () => {
    // 记录的时刻不在横轴上：吸附到最近一格会把这枚菱形画到一个不存在交叉的位置。
    const offGrid = [{ ...crossing, observedAt: '2026-11-28T01:07:30.000Z', dedupeKey: 'btc-eth@2026-11-28T01:07:30.000Z' }]
    expect(crossingMarksOf(marksInput({ crossings: offGrid }))).toEqual([])
  })

  it('draws nothing for a pair with a hidden leg — the mark would read as the other line', () => {
    // 关掉 ETH：菱形只挂在第一条可见线上，留着就变成「BTC 自己发生了一件事」。
    expect(crossingMarksOf(marksInput({ visible: ['index', 'btc'] }))).toEqual([])
    expect(crossingMarksOf(marksInput({ visible: ['index', 'eth'] }))).toEqual([])
    // 两条腿都还画着才画；恢复后重新出现。
    expect(crossingMarksOf(marksInput({ visible: ['index', 'btc', 'eth'] }))).toHaveLength(1)
  })

  it('says nothing for a window with no record', () => {
    expect(crossingMarksOf(marksInput({ crossings: [] }))).toEqual([])
  })
})
