import { describe, expect, it } from 'vitest'

import {
  computeUtcDayCloseSigma,
  missingUtcDayCloseSigma,
  utcDayCloseSigmaWindow,
  type SigmaDayClose
} from '@capabilities/market-watch'

const AS_OF = Date.parse('2026-12-26T00:00:00.000Z')
const DAY_MS = 86_400_000

function closesOf(values: readonly number[], resolution: '5m' | '1h' = '1h'): Map<string, SigmaDayClose> {
  const window = utcDayCloseSigmaWindow(AS_OF)
  const closes = new Map<string, SigmaDayClose>()
  values.forEach((value, index) => {
    const day = window.days[index]
    if (day !== undefined) closes.set(day, { day, value, resolution })
  })
  return closes
}

/** 21 个连续收盘：前 10 个日收益 +2%、后 10 个 −2%（浮点误差容忍）。 */
function alternatingCloses(): number[] {
  const closes = [100]
  for (let index = 0; index < 20; index += 1) {
    closes.push(closes.at(-1)! * (index % 2 === 0 ? 1.02 : 0.98))
  }
  return closes
}

describe('σ：20 个 UTC 自然日简单日收益的样本标准差（n−1）', () => {
  it('窗口固定 21 根 UTC 日收盘、截至昨天（今天 00:00Z 收盘），toDay 是昨天', () => {
    const window = utcDayCloseSigmaWindow(AS_OF)
    expect(window.days).toHaveLength(21)
    expect(window.fromDay).toBe('2026-12-05')
    expect(window.toDay).toBe('2026-12-25')
    expect(window.days[0]).toBe('2026-12-05')
    expect(window.days.at(-1)).toBe('2026-12-25')
    // 盘中（非零点）发起：仍只取已收完的 UTC 自然日，今天不进窗口
    const midday = utcDayCloseSigmaWindow(Date.parse('2026-12-26T13:20:00.000Z'))
    expect(midday.fromDay).toBe('2026-12-05')
    expect(midday.toDay).toBe('2026-12-25')
  })

  it('按 n−1 算样本标准差（不是总体标准差 n），样本数 20、粒度 1h', () => {
    const closes = alternatingCloses()
    const reading = computeUtcDayCloseSigma({ asOfMs: AS_OF, closes: closesOf(closes) })
    expect(reading.value).not.toBeNull()
    expect(reading.sampleCount).toBe(20)
    expect(reading.method).toBe('utc-day-close-returns-20d-v1')
    expect(reading.fromDay).toBe('2026-12-05')
    expect(reading.toDay).toBe('2026-12-25')
    expect(reading.resolution).toBe('1h')
    expect(reading.missingReason).toBeUndefined()
    const returns = closes.slice(1).map((close, index) => close / closes[index]! - 1)
    const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length
    const sampleStd = Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1))
    const populationStd = Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length)
    expect(reading.value!).toBeCloseTo(sampleStd * 100, 12)
    expect(reading.value!).not.toBeCloseTo(populationStd * 100, 6)
  })

  it('缺一天就写缺失 + 原因，不写 0；sampleCount 如实写算得出的连续日收益对数', () => {
    const closes = alternatingCloses()
    const map = closesOf(closes)
    // 去掉窗口里第 5 天（index 4）：按天删，不是把后面的收盘往前挪
    map.delete(utcDayCloseSigmaWindow(AS_OF).days[4]!)
    const reading = computeUtcDayCloseSigma({ asOfMs: AS_OF, closes: map })
    expect(reading.value).toBeNull()
    expect(reading.value).not.toBe(0)
    expect(reading.missingReason).toBe('insufficient-utc-day-closes')
    expect(reading.sampleCount).toBe(18)
    expect(reading.resolution).toBeNull()
  })

  it('少一根收盘（20 根）也判不足；非正数/非有限值当缺失', () => {
    const twenty = computeUtcDayCloseSigma({ asOfMs: AS_OF, closes: closesOf(alternatingCloses().slice(0, 20)) })
    expect(twenty.value).toBeNull()
    expect(twenty.sampleCount).toBe(19)
    expect(twenty.missingReason).toBe('insufficient-utc-day-closes')

    const closes = alternatingCloses()
    const poisoned = closesOf(closes)
    const window = utcDayCloseSigmaWindow(AS_OF)
    poisoned.set(window.days[3]!, { day: window.days[3]!, value: 0, resolution: '1h' })
    const broken = computeUtcDayCloseSigma({ asOfMs: AS_OF, closes: poisoned })
    expect(broken.value).toBeNull()
    expect(broken.missingReason).toBe('insufficient-utc-day-closes')
  })

  it('5m / 1h 混用时粒度标 mixed；读历史失败给同形缺失读数', () => {
    const closes = alternatingCloses()
    const window = utcDayCloseSigmaWindow(AS_OF)
    const mixed = new Map<string, SigmaDayClose>()
    closes.forEach((value, index) => {
      const day = window.days[index]!
      mixed.set(day, { day, value, resolution: index < 13 ? '1h' : '5m' })
    })
    expect(computeUtcDayCloseSigma({ asOfMs: AS_OF, closes: mixed }).resolution).toBe('mixed')

    const failed = missingUtcDayCloseSigma(AS_OF, 'source-disabled')
    expect(failed).toMatchObject({
      value: null, sampleCount: 0, resolution: null, missingReason: 'source-disabled',
      fromDay: '2026-12-05', toDay: '2026-12-25'
    })
  })

  it('21 根几何等收益收盘：方差 0 → 0 是真实值，不是缺失', () => {
    const closes = Array.from({ length: 21 }, (_, index) => 100 * 1.01 ** index)
    const reading = computeUtcDayCloseSigma({ asOfMs: AS_OF, closes: closesOf(closes) })
    expect(reading.value).toBeCloseTo(0, 12)
    expect(reading.sampleCount).toBe(20)
    expect(reading.missingReason).toBeUndefined()
  })

  it('窗口边界按 UTC 自然日走，不受 asOf 的本地时区影响', () => {
    const nearMidnight = utcDayCloseSigmaWindow(Date.parse('2026-12-26T23:59:59.000Z'))
    expect(nearMidnight.toDay).toBe('2026-12-25')
    const justAfter = utcDayCloseSigmaWindow(Date.parse('2026-12-27T00:00:00.000Z'))
    expect(justAfter.toDay).toBe('2026-12-26')
    expect(justAfter.fromDay).toBe('2026-12-06')
    expect(DAY_MS * 20).toBe(Date.parse('2026-12-25T00:00:00.000Z') - Date.parse('2026-12-05T00:00:00.000Z'))
  })
})
