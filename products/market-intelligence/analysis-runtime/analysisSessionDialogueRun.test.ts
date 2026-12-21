import { describe, expect, it, vi } from 'vitest'

import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import { calendarEventQuestionSet } from './analysisSessionDialoguePrototype'
import { runSessionDialogue } from '@platform/ai/analysis-run/run/sessionDialogueRun'

type DialogueInput = Omit<Parameters<typeof runSessionDialogue>[0], 'questions' | 'directionTerms'>
  & Partial<Pick<Parameters<typeof runSessionDialogue>[0], 'questions' | 'directionTerms'>>
const runSessionOpenDialogue = (deps: DialogueInput): ReturnType<typeof runSessionDialogue> =>
  runSessionDialogue({
    ...deps,
    questions: deps.questions ?? calendarEventQuestionSet,
    directionTerms: deps.directionTerms ?? ANALYSIS_DIRECTION_TERMS
  })

describe('发布解读七问', () => {
  const answers: Record<string, string> = {
    event: '美国 11 月 CPI 年率 3.3%，高于预期 3.2%、前值 3.1%（机构共识）。',
    variables: '10 年实际利率 1.92%（get_macro_rates_snapshot，截至本次数据截止）；关键阈值 2.00%。',
    transmission: 'CPI 超预期 → 加息预期升温 → 美元走强 → BTC 承压；时滞 1–3 天，衰减。',
    pricing: '下次会议降息概率 42%，比 24 小时前低 6 个百分点；发布后 15 分钟 BTC -0.8%，反应未走完。',
    scenarios: '乐观：概率 30%；中性：50%；悲观：20%。',
    plan: '这场的含义是路径后移。\n建议：等确认再分批\n避免：追第一根',
    chip: '方向：偏空｜置信度：中'
  }
  const invoke = (order: string[]) => vi.fn(async ({ questionId }: { questionId: string }) => {
    order.push(questionId)
    return { ok: true as const, text: answers[questionId] ?? '' }
  })

  it('asks the seven questions in order and hands every answer back to the caller', async () => {
    const order: string[] = []
    const result = await runSessionOpenDialogue({
      questions: calendarEventQuestionSet,
      language: 'zh-CN', slices: [], snapshotNumbers: [3.3, 3.2, 3.1, 1.92, 2.0, 42, 6, 0.8], now: () => 0, invoke: invoke(order)
    })
    // 每问**一次**调用（不许追加引导式提问）；顺序按问走。
    expect(order).toHaveLength(7)
    expect(order.filter((id, index) => order.indexOf(id) === index))
      .toEqual(['event', 'variables', 'transmission', 'pricing', 'scenarios', 'plan', 'chip'])
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    expect(result.answers.event).toContain('3.3%')
    expect(result.answers.variables).toContain('2.00%')
    expect(result.sessionPlan).toEqual({ suggested: '等确认再分批', avoid: '追第一根' })
    expect(result.narrative.direction).toBe('偏空')
  })

  it('fails the run only when 这场发布 or 关键变量 cannot answer', async () => {
    const partial = (missing: string) => vi.fn(async ({ questionId }: { questionId: string }) =>
      questionId === missing ? { ok: false as const, errorCode: 'timeout' as const } : { ok: true as const, text: answers[questionId] ?? '' })
    // 骨架两问：缺一个就整条失败。
    for (const missing of ['event', 'variables']) {
      const result = await runSessionOpenDialogue({ questions: calendarEventQuestionSet, language: 'zh-CN', slices: [], snapshotNumbers: [3.3, 3.2, 3.1, 1.92, 2.0, 42, 6, 0.8], now: () => 0, invoke: partial(missing) })
      expect(result, missing).toMatchObject({ kind: 'failed', questionId: missing })
    }
    // 其余五问：只缺自己那一段，整条照发。
    for (const missing of ['transmission', 'pricing', 'scenarios', 'plan', 'chip']) {
      const result = await runSessionOpenDialogue({ questions: calendarEventQuestionSet, language: 'zh-CN', slices: [], snapshotNumbers: [3.3, 3.2, 3.1, 1.92, 2.0, 42, 6, 0.8], now: () => 0, invoke: partial(missing) })
      expect(result.kind, missing).toBe('ok')
    }
  })
})

/**
 * 空切片（Chief 2026-12-06）：切出 0 条不许画成空段落，也不许让模型空手作答——
 * 写成具名缺口（哪一问、缺哪一族读数），这一问不调模型；后三问本来就不带数据，照问。
 */
describe('空切片写成具名缺口', () => {
  it('names the missing family and skips the model call for that question', async () => {
    const invoke = vi.fn(async (_input: { questionId: string }) => ({ ok: true as const, text: '这一问的答案。' }))
    const onGap = vi.fn()
    const result = await runSessionOpenDialogue({
      questions: calendarEventQuestionSet,
      language: 'zh-CN',
      slices: [
        { id: 'event', facts: [], family: { zh: '这场发布的读数', en: 'the release readings' }, missing: ['实际值', '预期值'] },
        { id: 'variables', facts: [{ metric: 'us-10y-yield' }], lines: ['[e1] 美债 10 年期收益率 4.12%'] },
        { id: 'transmission', facts: [], family: { zh: '跨资产价格收益', en: 'cross-asset returns' } },
        { id: 'pricing', facts: [], family: { zh: '政策路径读数', en: 'policy path readings' } },
        { id: 'scenarios', facts: [] },
        { id: 'plan', facts: [] },
        { id: 'chip', facts: [] }
      ],
      snapshotNumbers: [4.12],
      now: () => 0,
      invoke,
      onGap
    })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    // 缺档点名到窗口：写「实际值、预期值这次没读到」，而不是笼统的「这一组读数没有」。
    expect(result.answers.event).toContain('实际值')
    expect(result.answers.event).toContain('预期值')
    const asked = invoke.mock.calls.map(call => (call[0] as { questionId: string }).questionId)
    expect(asked).not.toContain('event')
    expect(asked).not.toContain('transmission')
    expect(asked).toContain('variables')
    expect(onGap).toHaveBeenCalledWith(expect.objectContaining({ questionId: 'event', reason: 'slice-empty' }))
  })
})

