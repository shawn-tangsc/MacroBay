import type { SessionDialogueOutcome } from './analysisSessionDialogueExecution'

/**
 * 多轮问答的答案 → 这次运行要落库的记录片段（用户 2026-12-06 18:4x / 22:2x）。
 *
 * 从 `analysisOrchestrator` 抽出来：编排器只决定「这一档走哪条路」，而「七问/五问怎么映射成
 * 结论三段与四段人话」是这一件事自己的细节；编排器那份文件贴着体积上限，这里独立更好读。
 *
 * 两档的形状：
 * - **盘口**（`session-open`）：`summary` 是「这一盘怎么打」那一句（推送正文第一行），
 *   `change` 是过去 8 小时，`causalChain` 是原因，四段全文在 `sessionNarrative`；
 * - **发布解读**（`calendar-event`，辰龙）：`summary` 是这场发布的事实首句，
 *   四段映射成「这场发布 / 关键变量 / 传导与定价 / 情景与动作」——
 *   传导与定价并进第三段，情景进第四段前半，建议/避免在 `sessionPlan`。
 */
export type DialogueKind = 'session-open' | 'calendar-event'

export type DialogueRecord = Readonly<{
  direction: 'bullish' | 'bearish' | 'range' | 'undecided'
  value: Readonly<{
    conclusion: Readonly<{
      direction: 'bullish' | 'bearish' | 'range' | 'undecided'
      summary: string
      change: string
      causalChain: string
      conditions: readonly string[]
      macro: null
      evidenceStrength: null
      dataGaps: readonly string[]
    }>
    knownFacts: readonly never[]
    transmissionHypotheses: readonly never[]
    marketReaction: readonly never[]
    supportingEvidence: readonly never[]
    counterEvidence: readonly never[]
    scenarios: readonly never[]
    directions: readonly never[]
    nextCatalysts: readonly never[]
    dataCaveats: readonly never[]
    evidenceRefs: readonly never[]
    sessionPlan: Readonly<{ avoid: string; suggested: string }>
    sessionNarrative: Readonly<Record<string, unknown>>
  }>
}>

/** 七问里某段没答：按缺口三态写一句，不留空段（与四段渲染的缺口句同一口径）。 */
export function gapOr(value: string | undefined): string {
  const text = (value ?? '').trim()
  return text === '' ? '这次没拿到（这一问没有完成）。' : text
}

/** 芯片没回来就不猜方向（不把「没答」写成「震荡」）：落 undecided，界面说未定。 */
function directionOf(narrative: Readonly<{ direction?: '偏多' | '偏空' | '震荡' }>): DialogueRecord['direction'] {
  return narrative.direction === '偏多' ? 'bullish'
    : narrative.direction === '偏空' ? 'bearish'
      : narrative.direction === '震荡' ? 'range' : 'undecided'
}

export function dialogueRecordOf(input: Readonly<{
  dialogue: Extract<SessionDialogueOutcome, { kind: 'ok' }>
  kind: DialogueKind
}>): DialogueRecord {
  const { dialogue } = input
  const direction = directionOf(dialogue.narrative)
  const eventNarrative = input.kind === 'calendar-event'
    ? {
      previous: gapOr(dialogue.answers.event),
      judgement: gapOr(dialogue.answers.variables),
      expectation: [gapOr(dialogue.answers.transmission), gapOr(dialogue.answers.pricing)].join('\n\n'),
      plan: gapOr(dialogue.answers.scenarios),
      kind: 'calendar-event' as const
    }
    : undefined
  return {
    direction,
    value: {
      conclusion: {
        direction,
        // 盘口：这一盘怎么打；发布解读：这场发布的事实首句（就是推送正文第一行）。
        summary: eventNarrative === undefined ? dialogue.narrative.plan : eventNarrative.previous,
        change: dialogue.narrative.previous,
        causalChain: eventNarrative === undefined ? dialogue.narrative.judgement : eventNarrative.judgement,
        conditions: [], macro: null, evidenceStrength: null, dataGaps: []
      },
      knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
      scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: [],
      sessionPlan: dialogue.sessionPlan,
      sessionNarrative: eventNarrative === undefined ? dialogue.narrative : { ...dialogue.narrative, ...eventNarrative }
    }
  }
}
