import { describe, expect, it } from 'vitest'
import { analysisBudgetPolicy, decideBudget, isBudgetObservationActive } from './analysisBudgetPolicy'
import { repeatedFailureBackoffOf } from './analysisRepeatedFailureBackoff'

/**
 * 额度放开之后，**哪些还拦着**（用户 2026-12-09：额度暂时全放开，观察几天真实调用量）。
 *
 * 这一组钉的是边界，不是额度本身：放开的是数字上限，**不是**「同一件事重复跑」与「坏了的继续撞」。
 * 少了这一组，下一次有人调额度时会把去重、退避、熔断一起当额度放开，两天数据就没有意义。
 */
const NOW = '2026-12-09T04:00:00.000Z'
const EVENT_KEY = 'signal.market-state.sharp-move-btc'

/** 全部计数都给到「早该被拒」的高度：能放行就说明额度确实被旁路了。 */
const exhausted = Object.freeze({
  hourRuns: 200,
  dayRuns: 200,
  eventRunsToday: 200,
  eventRunsThisHour: 200,
  eventRunsTodayByModule: Object.freeze({ 'market-state': 50 }) as Readonly<Record<string, number>>,
  calendarRunsToday: 50,
  calendarRunsThisHour: 50,
  scheduledRunsToday: 9
})

describe('额度放开后仍然拦着的那三层', () => {
  it('观察窗是开着的（这一组的前提，关了下面的断言就没有意义）', () => {
    expect(isBudgetObservationActive(NOW)).toBe(true)
  })

  it('额度确实放开了：计数全满也排得进去，并记下本来会被哪一条挡住', () => {
    const decision = decideBudget({ triggerKey: EVENT_KEY, now: NOW, lastAutoRunAt: null, ...exhausted })
    expect(decision.decision).toBe('queued')
    expect(decision.reasonCode).toBeNull()
    // 对照要留痕：两天后出「真实量 vs 被挡量」靠它。
    expect(decision.observation?.wouldBlockedReason).toBe(analysisBudgetPolicy.reasonCodes.daily)
  })

  it('同一件事在合并窗里重复跑：仍然拒——去重不是额度', () => {
    const decision = decideBudget({
      triggerKey: 'calendar.refresh',
      now: NOW,
      // 5 分钟前刚跑过，落在 30 分钟合并窗内。
      lastAutoRunAt: '2026-12-09T03:55:00.000Z',
      ...exhausted
    })
    expect(decision.decision).toBe('skipped')
    expect(decision.reasonCode).toBe(analysisBudgetPolicy.reasonCodes.interval)
  })

  it('熔断：单日撞到上限仍停——它不是额度，防的是死循环', () => {
    const decision = decideBudget({ triggerKey: EVENT_KEY, now: NOW, lastAutoRunAt: null, ...exhausted, dayRuns: 300 })
    expect(decision.decision).toBe('skipped')
    expect(decision.reasonCode).toBe('budget-observation-breaker')
  })

  it('连挂三次：额度放行这一层拦不住它，退避照样停（放开额度≠自动重试坏掉的那条）', () => {
    // 额度层：放行。
    expect(decideBudget({ triggerKey: EVENT_KEY, now: NOW, lastAutoRunAt: null, ...exhausted }).decision).toBe('queued')
    // 退避层：同一事件连续三次终态失败，冷却未到 → 不许自动重试。
    const failures = [3, 2, 1].map(minute => Object.freeze({
      triggerKey: EVENT_KEY,
      eventGroupId: 'mi-ar-backoff',
      status: 'failed',
      queuedAt: `2026-12-09T03:5${minute}:00.000Z`
    }))
    const backoff = repeatedFailureBackoffOf(failures, { triggerKey: EVENT_KEY, eventGroupId: 'mi-ar-backoff', now: NOW })
    expect(backoff.state).toBe('backoff')
  })
})
