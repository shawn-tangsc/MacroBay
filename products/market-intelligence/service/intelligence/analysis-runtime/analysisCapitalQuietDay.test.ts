import { describe, expect, it } from 'vitest'

import { capitalQuietDayPolicy, decideCapitalQuietDay } from '@capabilities/funds-ledger/browser'

/**
 * 资金面「平静日」判据（用户 2026-12-08 定）。
 *
 * 这一组守三件事，每件都对应一次会被读者看见的错误：
 * - 比例只在**这里**算（模型自己除会算错，而且正文里的百分比没有出处）；
 * - **缺窗口不算平静**（「没变化」和「不知道有没有变化」是两件事）；
 * - 阈值与触发那组（−0.5% / −1.5%）**不是同一套数**，改触发不许顺手改版面。
 */
const TOTAL = 300_000_000_000
const fact = (metric: string, value: number) => ({ metric, value })
const facts = (oneDayUsd: number, sevenDayUsd: number) => [
  fact('current-usd', TOTAL),
  fact('change-1d-usd', oneDayUsd),
  fact('change-7d-usd', sevenDayUsd)
]

describe('资金面平静日判据', () => {
  it('1 日 −0.28%、7 日 −0.93% 落在噪音带里，算平静', () => {
    const decision = decideCapitalQuietDay(facts(TOTAL * -0.0028, TOTAL * -0.0093))
    expect(decision.state).toBe('quiet')
    if (decision.state !== 'quiet') return
    expect(decision.oneDayRatio).toBeCloseTo(0.0028, 6)
    expect(decision.sevenDayRatio).toBeCloseTo(0.0093, 6)
  })

  it('边界是严格小于：正好 0.3% 与 1.0% 都不算平静', () => {
    // 改 `<=` 为 `<` 时这一条必须红（反之亦然）：边界写错，一年会少报/多报几十条长文。
    expect(decideCapitalQuietDay(facts(TOTAL * -0.003, TOTAL * -0.009)).state).toBe('active')
    expect(decideCapitalQuietDay(facts(TOTAL * -0.0029, TOTAL * -0.01)).state).toBe('active')
    expect(decideCapitalQuietDay(facts(TOTAL * -0.0029, TOTAL * -0.0099)).state).toBe('quiet')
  })

  it('哪条腿先过线就说哪条，不合成一个布尔', () => {
    const oneDay = decideCapitalQuietDay(facts(TOTAL * -0.02, TOTAL * -0.001))
    expect(oneDay.state === 'active' ? oneDay.reason : undefined).toBe('one-day')
    const sevenDay = decideCapitalQuietDay(facts(TOTAL * -0.001, TOTAL * -0.02))
    expect(sevenDay.state === 'active' ? sevenDay.reason : undefined).toBe('seven-day')
  })

  it('缺任一窗口都判「判不出」，绝不判平静', () => {
    expect(decideCapitalQuietDay([fact('current-usd', TOTAL), fact('change-1d-usd', 0)])).toEqual({ state: 'undecidable', missing: 'change-7d-usd' })
    expect(decideCapitalQuietDay([fact('current-usd', TOTAL), fact('change-7d-usd', 0)])).toEqual({ state: 'undecidable', missing: 'change-1d-usd' })
    expect(decideCapitalQuietDay([fact('change-1d-usd', 0), fact('change-7d-usd', 0)])).toEqual({ state: 'undecidable', missing: 'current-usd' })
    // 分母为 0 / 负数：比例没有意义，按判不出，不拿它当「没变化」。
    expect(decideCapitalQuietDay(facts(0, 0).map((entry, index) => index === 0 ? fact('current-usd', 0) : entry))).toEqual({ state: 'undecidable', missing: 'non-positive-base' })
  })

  it('阈值只写在 policy 一处，且与触发那组不是同一套数', () => {
    // 0.3% / 1.0% 是「噪音带」；触发那组是 −0.5% / −1.5%。两组混用会把版面判断变成触发判断。
    expect(capitalQuietDayPolicy.quietOneDayRatio).toBe(0.003)
    expect(capitalQuietDayPolicy.quietSevenDayRatio).toBe(0.01)
  })
})
