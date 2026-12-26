import { describe, expect, it } from 'vitest'

import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import { runSessionDialogue } from '@platform/ai/analysis-run/run/sessionDialogueRun'
import { ustRatesProfile } from './ustRatesProfile'

/**
 * 辰龙「宏观解读」（ust-rates 档）自己的五问（用户 2026-12-25 定）：
 * 不再复用日历发布解读的题；宏观本身没有多空方向，不设方向芯片；冻结快照里的美债/政策/丑牛日历事实
 * 按问题带进切片，工具仍可按需现取；空切片不落 slice-empty 缺口。
 */
describe('辰龙宏观解读五问（ust-rates 档）', () => {
  it('五问是 conclusion / why / pricing / invalidation / plan，无 chip/direction，读数含丑牛日历事实', () => {
    expect(ustRatesProfile.id).toBe('ust-rates')
    expect(ustRatesProfile.questions.map(question => question.id)).toEqual([
      'conclusion', 'why', 'pricing', 'invalidation', 'plan'
    ])
    for (const question of ustRatesProfile.questions) {
      expect(question.metrics.length).toBeGreaterThan(0)
      expect(question.family).toBeUndefined()
      expect(question.recentEvents).toBeUndefined()
    }
    const metricsOf = (id: string): readonly string[] => ustRatesProfile.questions.find(question => question.id === id)?.metrics ?? []
    // 丑牛日历事实：为什么与接下来看什么都要拿到实际/预期/前值/发布时刻。
    for (const id of ['why', 'plan']) {
      for (const metric of ['event-name', 'importance', 'lifecycle-state', 'scheduled-date', 'scheduled-at', 'actual', 'consensus', 'previous']) {
        expect(metricsOf(id)).toContain(metric)
      }
    }
    // 结论与定价要拿到美债曲线与政策路径。
    for (const id of ['conclusion', 'pricing']) {
      expect(metricsOf(id)).toContain('us-10y-yield')
      expect(metricsOf(id)).toContain('policy-implied-probability')
    }
    expect(ustRatesProfile.readerTimeCutoff).toBe(true)
    expect(ustRatesProfile.questions.filter(question => question.fatal).map(question => question.id))
      .toEqual(['conclusion'])
    expect(ustRatesProfile.planQuestionId).toBe('plan')
    expect(ustRatesProfile.chipQuestionId).toBeUndefined()
    expect(ustRatesProfile.summaryFrom).toBe('conclusion')
    expect(ustRatesProfile.narrative.sections).toEqual([
      { key: 'previous', from: ['conclusion'] },
      { key: 'judgement', from: ['why'] },
      { key: 'expectation', from: ['pricing', 'invalidation'] },
      { key: 'plan', from: ['plan'] }
    ])
  })

  it('题面照新口径：结论 ≤50 字且先说宏观状态、为什么、已定价、推翻、下一步与建议/避免/缺口/数据截至', () => {
    const byId = Object.fromEntries(ustRatesProfile.questions.map(question => [question.id, question]))
    expect(byId.conclusion!.zh).toContain('用一句话给判断')
    expect(byId.conclusion!.zh).toContain('先说宏观状态')
    expect(byId.conclusion!.zh).toContain('偏多、偏空、震荡还是暂不判断')
    expect(byId.conclusion!.zh).toContain('不超过 50 字')
    expect(byId.conclusion!.zh).toContain('没把握就写暂不判断')
    expect(byId.conclusion!.zh).toContain('不写缺口')
    expect(byId.why!.zh).toContain('数据意外')
    expect(byId.why!.zh).toContain('政策重定价')
    expect(byId.pricing!.zh).toContain('期望水平')
    expect(byId.pricing!.zh).toContain('24 小时变化')
    expect(byId.invalidation!.zh).toContain('什么读数或事件会推翻')
    expect(byId.plan!.zh).toContain('建议：')
    expect(byId.plan!.zh).toContain('避免：')
    expect(byId.plan!.zh).not.toContain('缺口：')
    expect(byId.plan!.zh).toContain('数据截至：')
    expect(byId.chip).toBeUndefined()
    for (const question of ustRatesProfile.questions) {
      expect(question.zh).not.toContain('这场发布')
      expect(question.zh).not.toContain('只用这些')
      expect(question.en).toBeTruthy()
    }
  })

  it('空切片（不带 family）不产生 slice-empty 缺口，五问照常各调一次，且不产 direction', async () => {
    const calls: string[] = []
    const texts: Record<string, string> = {
      conclusion: '对风险资产偏空，置信度中，管到下次 FOMC 前。',
      why: '实际利率仍在高位，下次会议加息定价升到八成。',
      pricing: '政策定价已走到八成，利率仍在一年高位。',
      invalidation: '若 10 年期收益率再上一个台阶则推翻。',
      plan: '先看下一个 CPI。\n建议：控制久期风险资产敞口。\n避免：追高长久期资产。\n缺口：这次没有 CPI 的预期值。\n数据截至：2026-12-24 16:37 UTC',
    }
    const result = await runSessionDialogue({
      questions: { id: 'ust-rates', questions: ustRatesProfile.questions },
      fatalIds: ustRatesProfile.questions.filter(question => question.fatal).map(question => question.id),
      directionTerms: ANALYSIS_DIRECTION_TERMS,
      planQuestionId: 'plan',
      slices: [],
      language: 'zh-CN',
      snapshotNumbers: [],
      now: () => 0,
      invoke: async ({ questionId }) => {
        calls.push(questionId)
        return { ok: true, text: texts[questionId] ?? '' }
      }
    })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(calls).toEqual(['conclusion', 'why', 'pricing', 'invalidation', 'plan'])
    expect(result.gaps).toEqual([])
    expect(result.missingReadings).toEqual([])
    expect(result.answers.conclusion).toBe(texts.conclusion)
    expect(result.sessionPlan).toEqual({ suggested: '控制久期风险资产敞口。', avoid: '追高长久期资产。' })
    expect('direction' in result.narrative).toBe(false)
    expect('confidence' in result.narrative).toBe(false)
  })

  it('账本触发证据只作 system 背景、进 why，不进问题正文', async () => {
    const sent: { role: string; content: string }[][] = []
    await runSessionDialogue({
      questions: { id: 'ust-rates', questions: ustRatesProfile.questions },
      fatalIds: ['conclusion', 'why'],
      directionTerms: ANALYSIS_DIRECTION_TERMS,
      planQuestionId: 'plan',
      slices: [],
      language: 'zh-CN',
      snapshotNumbers: [],
      now: () => 0,
      triggerBrief: ['规则 curve-shift（严重度 medium）· 观测 2026-12-09T00:00:00.000Z', '  10 年期单日变动 -9bp，触发阈值 8bp'],
      triggerBriefQuestionIds: ['conclusion', 'why'],
      invoke: async ({ messages }) => {
        sent.push(messages as never)
        return { ok: true, text: '这次变动是十年期下行，超过触发线。' }
      }
    })
    const conclusionCall = sent[0]!
    expect(conclusionCall[0]!.role).toBe('system')
    expect(conclusionCall[0]!.content).toContain('不得照抄进正文')
    expect(conclusionCall[conclusionCall.length - 1]!.content).not.toContain('触发阈值 8bp')
  })
})
