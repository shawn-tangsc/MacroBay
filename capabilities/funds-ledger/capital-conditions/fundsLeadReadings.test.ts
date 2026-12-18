import { describe, expect, it } from 'vitest'

import { availableLeadReadings, fundsLeadReadingOf } from './fundsLeadReadings'

/**
 * 领先读数（信用利差、美元融资）的判读口径（用户 2026-12-13）。
 *
 * 这一组用例守的是一条红线：**缺不是 0**。读不到写成 0，读者会把「没拿到」看成「利差贴到零、钱极松」；
 * 拿上一交易日的值顶，则把「昨天的利差」当成今天。两条都不许。
 */
const TODAY = '2026-12-12'

describe('缺值不是 0', () => {
  it('没拿到 → missing/not-read，绝不返回 0', () => {
    const judged = fundsLeadReadingOf('credit-spread-hy', undefined, TODAY)
    expect(judged).toEqual({ id: 'credit-spread-hy', state: 'missing', reason: 'not-read' })
    expect('value' in judged).toBe(false)
  })

  it('值为 null / NaN / Infinity → 一律 missing，不当成 0', () => {
    for (const value of [null, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(fundsLeadReadingOf('reverse-repo', { value, observedAt: '2026-12-11' }, TODAY).state).toBe('missing')
    }
  })

  it('值确实是 0 → 是可用读数（0 与「没拿到」两件事）', () => {
    expect(fundsLeadReadingOf('credit-spread-ig', { value: 0, observedAt: '2026-12-11' }, TODAY))
      .toEqual({ id: 'credit-spread-ig', state: 'available', value: 0, observedAt: '2026-12-11' })
  })

  it('有值但没有观测日 → missing/no-observation（不许拿抓取时刻顶）', () => {
    expect(fundsLeadReadingOf('usd-jpy', { value: 157.2, observedAt: null }, TODAY))
      .toEqual({ id: 'usd-jpy', state: 'missing', reason: 'no-observation' })
    expect(fundsLeadReadingOf('usd-jpy', { value: 157.2, observedAt: '12-11' }, TODAY).state).toBe('missing')
  })

  it('观测日在未来 → 按缺处理，不猜', () => {
    expect(fundsLeadReadingOf('tga', { value: 800, observedAt: '2026-12-15' }, TODAY).state).toBe('missing')
  })
})

describe('一条读数带自己的观测日', () => {
  it('日频收盘、滞后一个交易日：读数是哪天的就是哪天的', () => {
    const judged = fundsLeadReadingOf('credit-spread-hy', { value: 312, observedAt: '2026-12-11' }, TODAY)
    expect(judged).toMatchObject({ state: 'available', value: 312, observedAt: '2026-12-11' })
  })

  it('批量判读只返回拿到的那几条：缺的不生成行（不写 0、不写空占位）', () => {
    const rows = availableLeadReadings([
      { id: 'credit-spread-hy', reading: { value: 312, observedAt: '2026-12-11' } },
      { id: 'usd-jpy', reading: { value: null, observedAt: null } },
      { id: 'reverse-repo', reading: { value: 0, observedAt: '2026-12-11' } }
    ], TODAY)
    expect(rows.map((row) => row.id)).toEqual(['credit-spread-hy', 'reverse-repo'])
    expect(rows.every((row) => row.state === 'available')).toBe(true)
  })

  it('全都读不到时给空数组，不拿 0 填一行', () => {
    expect(availableLeadReadings([{ id: 'tga' }], TODAY)).toEqual([])
  })
})
