import { describe, expect, it } from 'vitest'

import { marketStateWeeklyProfile } from './analysisSessionProfiles.marketStateWeekly'
import { MARKET_STATE_QUESTIONS } from './analysisSessionMarketStateQuestions'

/**
 * 「判不出」时那两行怎么写（用户 2026-12-14 真机：建议与避免**一字不差**地写着
 * 「依据不足，先不动。」，读者问「不动什么？」）。
 *
 * 这条只查**题面**（我们自己的配置文本），不查模型输出——12-09 定过：内容不拿词表判。
 */
const intradayPlan = MARKET_STATE_QUESTIONS.find(question => question.id === 'plan')!
const weeklyAction = marketStateWeeklyProfile.questions.find(question => question.id === 'action')!

describe('判不出时给可执行动作', () => {
  it('tells the model what the two lines must say when nothing can be judged', () => {
    expect(intradayPlan.zh).toContain('判不出的时候')
    // 动作要能照着做：不新开仓 + 原有仓位先不动，而不是一句「先不动」。
    // 2026-12-15 按现行题面文字对齐（题面写「不新开仓」；口径未变，措辞漂移）。
    expect(intradayPlan.zh).toContain('不新开仓')
    expect(intradayPlan.zh).toContain('原有仓位先不动')
    // 两行不许写成同一句，也不许只剩「依据不足」四个字。
    expect(intradayPlan.zh).toContain('两行不许写成同一句')
    expect(intradayPlan.zh).toContain('不许只写「依据不足」')
    // 旧的空话指令必须消失：它正是那次两栏一字不差的来源。
    expect(intradayPlan.zh).not.toContain('两侧都写「依据不足，先不动」')
  })

  it('keeps the same rule in English, and the weekly tier in step', () => {
    expect(intradayPlan.en).toContain('must not be the same sentence')
    // 周档：判不出时「停手」＋「不做」是两句不同的话，不另起规矩。
    expect(weeklyAction.zh).toContain('判不出的时候，两句就是「停手」和「不做」')
    expect(weeklyAction.zh).not.toContain('依据不足，先不动')
  })
})
