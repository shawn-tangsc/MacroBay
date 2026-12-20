import { describe, expect, it } from 'vitest'

import { ANALYSIS_DIRECTION_TERMS, renderAnalystSharedWritingRules } from '@capabilities/briefing/browser'
import { sessionOpenQuestionSet } from '@capabilities/market-open'
import { runSessionDialogue } from '@platform/ai/analysis-run/run/sessionDialogueRun'
import { calendarEventQuestionSet, ustRatesNarrativeSectionLabels } from '../analysis-runtime/analysisSessionDialoguePrototype'
import { ustRatesProfile } from '@capabilities/macro-research'
import { sessionProfileIdOf } from '../analysis-runtime/analysisSessionProfiles'

type DialogueInput = Omit<Parameters<typeof runSessionDialogue>[0], 'questions' | 'directionTerms'>
  & Partial<Pick<Parameters<typeof runSessionDialogue>[0], 'questions' | 'directionTerms'>>
const runSessionOpenDialogue = (deps: DialogueInput): ReturnType<typeof runSessionDialogue> =>
  runSessionDialogue({
    ...deps,
    questions: deps.questions ?? sessionOpenQuestionSet,
    directionTerms: deps.directionTerms ?? ANALYSIS_DIRECTION_TERMS
  })

/**
 * 曲线/路径触发那档（2026-12-10 真机）：
 * ① 触发依据只作 system 背景、抬头写死「不得照抄」，不进问题正文；
 * ② 第一问是「这次变动」而不是「这场发布」；
 * ③ 共用写法里明写不叙述取证过程。
 */
const questions = { id: 'ust-rates' as const, questions: ustRatesProfile.questions }

describe('曲线触发的题面与背景', () => {
  it('puts the ledger evidence in a system message that forbids copying it into the body', async () => {
    const sent: { role: string; content: string }[][] = []
    await runSessionOpenDialogue({
      questions: questions as never,
      // 每一问都切到一条读数：避免「空切片」的缺口分支先触发（那一支不调模型）。
      slices: ustRatesProfile.questions.map(question => ({ id: question.id, facts: [{ metric: 'us-10y-yield', value: 4.92, unit: 'percent', observedAt: '2026-12-09T00:00:00.000Z' }] as never[] })),
      language: 'zh-CN',
      snapshotNumbers: [],
      now: () => 0,
      triggerBrief: ['规则 curve-shift（严重度 medium）· 观测 2026-12-09T00:00:00.000Z · 窗口 trading-days 1', '  10 年期单日变动 -9bp，触发阈值 8bp'],
      triggerBriefQuestionIds: ['event', 'variables', 'pricing', 'transmission'],
      invoke: async ({ messages }) => { sent.push(messages as never); return { ok: true, text: '这次变动是十年期下行，超过触发线。' } }
    })
    const first = sent[0]!
    expect(first[0]!.role).toBe('system')
    expect(first[0]!.content).toContain('不得照抄进正文')
    // 问题正文里不出现账本原样（字段名/数值只在 system 背景里）。
    expect(first[first.length - 1]!.content).not.toContain('change10yBp')
    expect(first[first.length - 1]!.content).not.toContain('阈值 8bp，账本')
  })

  it('asks about 「这次变动」 first, and titles the first section accordingly', () => {
    expect(sessionProfileIdOf('ust-rates')).toBe('ust-rates')
    const first = ustRatesProfile.questions[0]!
    expect(first.id).toBe('event')
    expect(first.zh).toContain('这次是什么变动')
    expect(first.zh).not.toContain('这场发布')
    expect(ustRatesNarrativeSectionLabels['zh-CN'].previous).toBe('这次变动')
    // 发布那档的第一问仍是「这场发布」（没被顺手改）。
    expect(calendarEventQuestionSet.questions[0]!.zh).toContain('这场发布')
  })

  it('keeps the no-process-narration rule in the shared writing rules', () => {
    const rules = renderAnalystSharedWritingRules()
    expect(rules).toContain('不叙述取证过程与来源归类')
  })
})
