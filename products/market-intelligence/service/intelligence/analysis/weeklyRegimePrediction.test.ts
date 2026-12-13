import { describe, expect, it } from 'vitest'

import { weeklyRegimePredictionOf } from './weeklyRegimePrediction'
import { predictionVerificationPolicy } from './predictionVerificationService'

/**
 * 周档写进预测台账的那一行（技术方案 186 §1）。
 *
 * 这一条最容易被改坏的地方不是形状，而是**到期时刻**：这函数要是自己算「下周一 08:00」，
 * 上海与纽约会各错一次，改时区后还会漂。所以它是纯搬运，到期只从入参拿。
 */
const summary = (proseLanguage: 'zh-CN' | 'en-US' = 'zh-CN') =>
  ({ id: 'mi-as-1', proseLanguage, createdAt: '2026-12-14T00:00:00.000Z' }) as never
const run = (triggerKey = 'market-state.weekly.2026-W51') =>
  ({ id: 'mi-ar-1', triggerKey, moduleId: 'market-state' }) as never

const base = {
  summary: summary(),
  run: run(),
  // 市场状态的纯函数给的：上海读者下一个周一 08:00 ＝ 00:00Z。
  dueAt: '2026-12-21T00:00:00.000Z',
  regime: 'risk-off',
  createdAt: '2026-12-14T00:00:00.000Z',
  idFactory: () => 'abc'
} as const

describe('周档写一行预测', () => {
  it('writes the derived predicate and takes the due instant verbatim', () => {
    const outcome = weeklyRegimePredictionOf({ ...base })
    expect(outcome.kind).toBe('created')
    if (outcome.kind !== 'created') return
    expect(outcome.prediction).toMatchObject({
      id: 'mi-pr-abc',
      schemaVersion: 1,
      summaryId: 'mi-as-1',
      // 台账的 asset 是闭集 BTC/ETH：周档取 BTC 作风险资产锚（注释里写明理由）。
      asset: 'BTC',
      horizonStart: '2026-12-14T00:00:00.000Z',
      // 窗口就是「到下一个周一 08:00 为止」。
      horizonEnd: '2026-12-21T00:00:00.000Z',
      // **逐字搬运**：不是 08:00Z、不是本地时刻。
      verificationDueAt: '2026-12-21T00:00:00.000Z',
      conditions: ['regime_persisted(risk-off)'],
      status: 'pending'
    })
    // 写进去的条件必须能被核验器读回来核——否则这一行只会变成一条永远 unsupported 的账。
    expect(predictionVerificationPolicy.regimePredicatePattern.test(outcome.prediction.conditions[0]!)).toBe(true)
  })

  it('gives a New York reader their own 08:00, not Shanghai\'s', () => {
    // 纽约读者下一个周一 08:00 ＝ 13:00Z。函数照搬即可；写死 08:00Z 的实现会在这里红。
    const outcome = weeklyRegimePredictionOf({ ...base, dueAt: '2026-12-21T13:00:00.000Z' })
    expect(outcome.kind).toBe('created')
    if (outcome.kind !== 'created') return
    expect(outcome.prediction.verificationDueAt).toBe('2026-12-21T13:00:00.000Z')
    expect(outcome.prediction.horizonEnd).toBe('2026-12-21T13:00:00.000Z')
  })

  it('writes the environment sentence in the language of that run', () => {
    const zh = weeklyRegimePredictionOf({ ...base })
    const en = weeklyRegimePredictionOf({ ...base, summary: summary('en-US') })
    if (zh.kind !== 'created' || en.kind !== 'created') throw new Error('expected created')
    expect(zh.prediction.baseCase).toContain('美元和黄金被买')
    expect(en.prediction.baseCase.toLowerCase()).toContain('the dollar and gold are being bought')
  })
})

describe('写不了就不写', () => {
  it('leaves a non-weekly run alone', () => {
    expect(weeklyRegimePredictionOf({ ...base, run: run('signal.market-state.range-break') })).toEqual({ kind: 'not-weekly-run' })
  })

  it('refuses a regime outside the closed set instead of inventing one', () => {
    for (const regime of [undefined, '', 'momentum']) {
      expect(weeklyRegimePredictionOf({ ...base, regime }), String(regime)).toEqual({ kind: 'no-regime' })
    }
  })

  it('refuses a due instant that is not canonical UTC or not after the open', () => {
    // 本地时区串会让「下周一 08:00」漂成别的时刻。
    expect(weeklyRegimePredictionOf({ ...base, dueAt: '2026-12-21T08:00:00+08:00' })).toEqual({ kind: 'invalid-due-at' })
    // 到期不晚于开窗 ＝ 一行永远到不了期的账。
    expect(weeklyRegimePredictionOf({ ...base, dueAt: '2026-12-14T00:00:00.000Z' })).toEqual({ kind: 'invalid-due-at' })
  })
})
