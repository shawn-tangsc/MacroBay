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
      'conclusion', 'why', 'pricing', 'invalidation', 'plan', 'postCard'
    ])
    for (const question of ustRatesProfile.questions.filter(question => question.id !== 'postCard')) {
      expect(question.metrics.length).toBeGreaterThan(0)
      expect(question.family).toBeUndefined()
      expect(question.recentEvents).toBeUndefined()
    }
    const postCard = ustRatesProfile.questions.find(question => question.id === 'postCard')!
    expect(postCard).toMatchObject({ shape: 'prose', fatal: false, metrics: [] })
    expect(postCard.family).toBeUndefined()
    expect(postCard.recentEvents).toBeUndefined()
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
    const postCard = byId.postCard!
    expect(postCard.zh).toContain('存在＝决定送')
    expect(postCard.zh).toContain('写「不送」＝不送')
    expect(postCard.zh).toContain('六条同时满足才送')
    expect(postCard.zh).toContain('宁缺毋滥')
    expect(postCard.zh).toContain('缺一条就不送')
    for (const piece of [
      '有明确判断（方向 / 风险 / 动作）并说清管到什么时候',
      '2–4 个可核读数带截至时刻与出处',
      '写明失效条件 / 什么算看错',
      '影响面至少到 BTC / ETH 或美股 / 宏观级',
      '或正在发生具体大风险 / 大机会',
      '与上次比有变化 / 新催化 / 反常识',
      '读者今天可能因此动钱 / 防亏 / 改判断'
    ]) {
      expect(postCard.zh, piece).toContain(piece)
    }
    for (const piece of [
      '例行「震荡 / 轻仓等确认」',
      '没有方向或没有失效条件',
      '只复述读数 / 刚公布数据 / 日报式更新',
      '单币种小币 / 小众事件',
      '与上次同判断且无变化'
    ]) {
      expect(postCard.zh, piece).toContain(piece)
    }
    expect(postCard.zh).toContain('约 300 字')
    expect(postCard.zh).toContain('辰龙 · 观潮利率观察')
    expect(postCard.zh).toContain('不设字数 / 措辞门禁')
    expect(postCard.zh).toContain('巳蛇初读')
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
    expect(calls).toEqual(['conclusion', 'why', 'pricing', 'invalidation', 'plan', 'postCard'])
    expect(Object.hasOwn(result.answers, 'postCard')).toBe(false)
    expect(result.gaps).toEqual([])
    expect(result.missingReadings).toEqual([])
    expect(result.answers.conclusion).toBe(texts.conclusion)
    expect(result.sessionPlan).toEqual({ suggested: '控制久期风险资产敞口。', avoid: '追高长久期资产。' })
    expect('direction' in result.narrative).toBe(false)
    expect('confidence' in result.narrative).toBe(false)
  })

  it('postCard 问在五问之后：回答正文=送、写「不送」=不送、空/失败都不影响分析成功且不落缺口', async () => {
    const texts: Record<string, string> = {
      conclusion: '对风险资产偏空，置信度中，管到下次 FOMC 前。',
      why: '实际利率仍在高位，下次会议加息定价升到八成。',
      pricing: '政策定价已走到八成，利率仍在一年高位。',
      invalidation: '若 10 年期收益率再上一个台阶则推翻。',
      plan: '先看下一个 CPI。\n建议：控制久期风险资产敞口。\n避免：追高长久期资产。\n数据截至：2026-12-24 16:37 UTC'
    }
    const card = '实际利率高位、政策路径偏紧，对 BTC/ETH 与美股偏空，管到下次 FOMC。'
    const cases = [
      { reply: { ok: true as const, text: card }, expected: card },
      { reply: { ok: true as const, text: '不送' }, expected: '不送' },
      { reply: { ok: true as const, text: '   ' }, expected: undefined },
      { reply: { ok: false as const, errorCode: 'provider-error' }, expected: undefined }
    ]
    for (const entry of cases) {
      const calls: string[] = []
      const result = await runSessionDialogue({
        questions: { id: 'ust-rates', questions: ustRatesProfile.questions },
        fatalIds: ['conclusion'],
        directionTerms: ANALYSIS_DIRECTION_TERMS,
        planQuestionId: 'plan',
        slices: [],
        language: 'zh-CN',
        snapshotNumbers: [],
        now: () => 0,
        invoke: async ({ questionId }) => {
          calls.push(questionId)
          if (questionId === 'postCard') return entry.reply
          return { ok: true, text: texts[questionId] ?? '' }
        }
      })
      expect(result.kind).toBe('ok')
      if (result.kind !== 'ok') continue
      expect(calls).toEqual(['conclusion', 'why', 'pricing', 'invalidation', 'plan', 'postCard'])
      expect(result.gaps).toEqual([])
      if (entry.expected === undefined) expect(Object.hasOwn(result.answers, 'postCard')).toBe(false)
      else expect(result.answers.postCard).toBe(entry.expected)
    }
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
