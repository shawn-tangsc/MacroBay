import type { StructuredModelTaskResult } from '@platform/ai/invocation/structuredModelInvocationTypes'

import { buildSessionOpenQuestionMessage, parsePlanLines, parseSessionOpenChip, sessionOpenQuestions, untracedProseNumber, type SessionOpenQuestionId } from './analysisSessionDialoguePrototype'

/**
 * 盘口档的**五问**编排（用户 2026-12-06 17:2x）：Q1→Q5 逐问，每问只带前文与这一问需要的读数；
 * 每问答完立刻交给调用方落库（call_index / trace）。
 *
 * 失败语义（用户定）：
 * - Q1 / Q2 失败 → 整条失败（`fatal`），不发布半截；
 * - Q3 / Q4 / Q5 失败 → 该段写缺口（`gap`），其余照常发布。
 *
 * 校验：散文里的百分比必须能在本次快照找到出处（`untracedProseNumber`）；找不到就点名哪句哪个数。
 */

export type SessionDialogueSlice = Readonly<{ id: SessionOpenQuestionId; facts: readonly unknown[] }>

export type SessionDialogueResult =
  | Readonly<{ kind: 'ok'; narrative: { previous: string; judgement: string; expectation: string; plan: string; direction?: '偏多' | '偏空' | '震荡'; confidence?: '高' | '中' | '低' }; sessionPlan: { avoid: string; suggested: string } }>
  | Readonly<{ kind: 'failed'; questionId: SessionOpenQuestionId; reason: string; detail?: string }>

export type SessionDialogueDeps = Readonly<{
  invoke: (input: Readonly<{ callIndex: number; questionId: SessionOpenQuestionId; messages: ReturnType<typeof buildSessionOpenQuestionMessage> }>) => Promise<StructuredModelTaskResult<unknown>>
  slices: readonly SessionDialogueSlice[]
  language: 'zh-CN' | 'en-US'
  /** 本次快照里所有数值：数字核出处用。 */
  snapshotNumbers: readonly number[]
  now: () => number
  /** 每问答完的回调（落 io / trace，满足「有一个录一个」）。 */
  onAnswered?: (input: Readonly<{ questionId: SessionOpenQuestionId; text: string; ms: number; toolCalls?: number }>) => void
}>

const gapText = '这次没拿到（这一问没有完成），先按缺口看。'

export async function runSessionOpenDialogue(deps: SessionDialogueDeps): Promise<SessionDialogueResult> {
  const answers: { id: SessionOpenQuestionId; text: string }[] = []
  const textOf = (output: unknown): string => typeof output === 'string' ? output : typeof (output as { text?: unknown }).text === 'string' ? (output as { text: string }).text : ''
  let callIndex = 0
  for (const question of sessionOpenQuestions) {
    callIndex += 1
    const startedAt = deps.now()
    const slice = deps.slices.find(candidate => candidate.id === question.id)
    const messages = buildSessionOpenQuestionMessage({
      question: { ...question, zh: slice === undefined ? question.zh : `${question.zh}\n\n## 这一问可用的读数（只用这些）\n${JSON.stringify(slice.facts)}` },
      language: deps.language,
      previousAnswers: answers
    })
    const result = await deps.invoke({ callIndex, questionId: question.id, messages }).catch(() => undefined)
    const ms = deps.now() - startedAt
    const text = result?.ok === true ? textOf(result.output).trim() : ''
    const failed = result?.ok !== true || text === ''
    if (question.id === 'previous' || question.id === 'judgement') {
      if (failed) {
        return { kind: 'failed', questionId: question.id, reason: result?.ok === true ? 'empty-answer' : (result?.errorCode ?? 'threw') }
      }
    }
    if (failed) {
      answers.push({ id: question.id, text: gapText })
      deps.onAnswered?.({ questionId: question.id, text: gapText, ms })
      continue
    }
    // 数字核出处：整个回答里每个百分比都要能在本次快照找到。
    const untraced = untracedProseNumber({ text, snapshotNumbers: deps.snapshotNumbers })
    if (untraced !== undefined) {
      return { kind: 'failed', questionId: question.id, reason: 'number-not-traced', detail: `${untraced.number} @ ${untraced.sentence}` }
    }
    answers.push({ id: question.id, text })
    deps.onAnswered?.({ questionId: question.id, text, ms })
  }

  const byId = new Map(answers.map(answer => [answer.id, answer.text]))
  const chip = parseSessionOpenChip(byId.get('chip') ?? '')
  const plan = parsePlanLines(byId.get('plan') ?? '')
  return {
    kind: 'ok',
    narrative: {
      previous: byId.get('previous') ?? gapText,
      judgement: byId.get('judgement') ?? gapText,
      expectation: byId.get('expectation') ?? gapText,
      plan: (byId.get('plan') ?? gapText).replace(/^\s*建议[：:].*$/gmu, '').replace(/^\s*避免[：:].*$/gmu, '').trim() || gapText,
      ...(chip.direction === undefined ? {} : { direction: chip.direction }),
      ...(chip.confidence === undefined ? {} : { confidence: chip.confidence })
    },
    sessionPlan: {
      suggested: plan.suggested ?? '依据不足，先不动',
      avoid: plan.avoid ?? '依据不足，先不动'
    }
  }
}
