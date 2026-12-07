import type { SessionDialogueOutcome } from './analysisSessionDialogueExecution'
import type { SessionProfile } from './analysisSessionProfiles'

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
export type DialogueKind = 'session-open' | 'calendar-event' | 'capital'

/** 首句：时间轴那一行只放第一句，不把整段搬上去。 */
function firstSentenceOf(text: string): string | undefined {
  const sentences = text.split(/(?<=[。！？!?])|\n/u).map(part => part.trim()).filter(part => part !== '')
  return sentences[0]
}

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
  profile: SessionProfile
}>): DialogueRecord {
  const { dialogue, profile } = input
  const direction = directionOf(dialogue.narrative)
  /**
   * 四段由**配置**合成（2026-12-06 23:0x 参数化）：一段可以由一问或多问组成
   * （发布解读的「传导与定价」就是两问拼的），拼法是配置里的 `sections.from`。
   */
  const composed = Object.fromEntries(profile.narrative.sections.map((section) => [
    section.key,
    section.from.map(id => gapOr(dialogue.answers[id])).join('\n\n')
  ])) as Record<'previous' | 'judgement' | 'expectation' | 'plan', string>
  const calendarEvent = profile.narrative.labels === 'calendar-event'
  /**
   * 四段属于哪一档（写进记录，渲染按它选标题）：**每一档都写**（用户 2026-12-07 11:3x）。
   *
   * 原来只写发布解读与资金面，市场状态/恐惧贪婪/持仓不写 kind，渲染就回落到盘口那套标题——
   * 子鼠的正文前面因此挂上「过去 8 小时」，读起来像结巴。档位标签本来就由配置给
   * （`profile.narrative.labels`），没有理由在记录里丢掉它；旧记录没有 kind 的仍按盘口那套显示。
   */
  const narratedKind = profile.narrative.labels
  const eventNarrative = { ...composed, kind: narratedKind }
  /**
   * 时间轴那一行（也是推送正文第一行）：配置说取哪一问的首句，配置没说就沿用旧口径——
   * 盘口取动作那句、发布解读取第一段。首句取不到（那一问是缺口句）就落回第一段。
   */
  const summarySource = profile.summaryFrom === undefined ? undefined : dialogue.answers[profile.summaryFrom]
  const summary = summarySource === undefined
    ? (calendarEvent ? composed.previous : dialogue.narrative.plan)
    : firstSentenceOf(summarySource) ?? composed.previous
  return {
    direction,
    value: {
      conclusion: {
        direction,
        summary,
        change: composed.previous,
        causalChain: composed.judgement,
        conditions: [], macro: null, evidenceStrength: null, dataGaps: []
      },
      knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
      scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: [],
      sessionPlan: dialogue.sessionPlan,
      sessionNarrative: eventNarrative === undefined
        ? { ...dialogue.narrative, ...composed }
        : { ...dialogue.narrative, ...eventNarrative }
    }
  }
}
