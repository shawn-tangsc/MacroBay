import type { SessionSliceFamily } from '../prompt/sessionDialogueSlices'
import type { AnalysisSessionNarrative } from '../contracts/sessionDialogue'

import {
  buildSessionQuestionMessage,
  failurePolicyOf,
  parseSessionChip,
  parseSessionPlanLines,
  sessionGapReasonText,
  untracedProseNumber,
  type SessionDialogueChip,
  type SessionDialogueAnswerShape
} from '../prompt/sessionDialogueMessages'

/**
 * 多轮会话的通用题间循环：按 `questions` 逐问，每问只带前文与这一问需要的读数；
 * 每问答完立刻交给调用方落库（call_index / trace）。
 *
 * 平台只拥有这一循环；问题文本来自调用方注入的 profile，消息拼装/解析用平台消息件。
 * 切片由调用方给（平台 `sessionDialogueSlices` 的 `profileSlicesOf` 产出）。
 *
 * 失败语义：骨架问失败 → 整条失败；其余问失败 → 该段写缺口，其余照常发布。
 */

export type SessionDialogueQuestion = Readonly<{
  id: string
  zh: string
  en: string
  shape?: SessionDialogueAnswerShape
  /** 这一问自己的输出约定（给了就替代平台按 shape 的通用约定；空串＝不追加）。 */
  outputContract?: string
}>

export type SessionDialogueQuestionSet = Readonly<{
  id: string
  questions: readonly SessionDialogueQuestion[]
}>

export type SessionDialogueSlice = Readonly<{
  id: string
  facts: readonly unknown[]
  /**
   * 这一问要、但这次没给到的读数（读者可读名）。
   * 缺档必须点名到窗口：只写「这一组读数没有」，读者看到的是「没数据」。
   */
  missing?: readonly string[]
  /** 已经渲染好的人话读数行（一条一行）；给了就不再塞原始 JSON。 */
  lines?: readonly string[]
  /** 这一问要的是哪一族读数：切出 0 条时写成具名缺口，不画空段落、也不空手问模型。 */
  family?: SessionSliceFamily
}>

export type SessionDialogueResult =
  | Readonly<{
    kind: 'ok'
    narrative: AnalysisSessionNarrative
    /** 本档没有动作问时不产出（不是空两行）。 */
    sessionPlan?: { avoid: string; suggested: string }
    /** 每一问的原文（按问题 id）：七问那档由调用方自己组装四段，不再塞进盘口那四个键。 */
    answers: Readonly<Partial<Record<string, string>>>
    gaps: readonly Readonly<{ questionId: string; reason: string }>[]
    missingReadings: readonly string[]
  }>
  | Readonly<{
    kind: 'failed'
    questionId: string
    reason: string
    detail?: string
    detailValue?: string
  }>

export type SessionDialogueDeps = Readonly<{
  /** 一次调用：返回纯文本（散问题不能按 JSON 解析）。 */
  invoke: (input: Readonly<{ callIndex: number; questionId: string; messages: readonly SessionDialogueMessage[] }>) => Promise<{ ok: true; text: string } | { ok: false; errorCode: string }>
  /** 用哪一套问题：由调用方按档位注入。 */
  questions: SessionDialogueQuestionSet
  /** 哪几问是骨架（失败＝整条失败）；不给就用默认判据。 */
  fatalIds?: readonly string[]
  slices: readonly SessionDialogueSlice[]
  language: 'zh-CN' | 'en-US'
  /** 方向词闭集（芯片解析用）；由调用方传入。 */
  directionTerms: readonly string[]
  /**
   * 方向那一问/动作那一问的题 id：`undefined`＝沿用旧默认 `chip` / `plan`；
   * `null`＝本档没有这一问（不解析、不产 direction / confidence / sessionPlan）。
   */
  chipQuestionId?: string | null
  planQuestionId?: string | null
  /**
   * 本档声明的读者面 narrative 段（`key` 与取哪几问）；给了就按声明动态合成，
   * 不再写死 previous/judgement/expectation/plan 四段。
   */
  narrativeSections?: readonly Readonly<{ key: string; from: readonly string[] }>[]
  snapshotNumbers: readonly number[]
  now: () => number
  /** 某一问重试了：留痕（超时重试必须能查到，不然一次超时会被当成模型没答）。 */
  onRetry?: (input: Readonly<{ questionId: string; attempt: number; errorCode: string }>) => void
  /**
   * 内部记录：正文里哪个数在本次读数里没核到出处。
   * 只记录：不改正文、不丢段、不判失败、不给读者加标注，也不回问。
   */
  onUnchecked?: (input: Readonly<{
    questionId: string
    kind: 'number' | 'direction-chip'
    number?: string
    sentence?: string
  }>) => void
  /** 某一段写了缺口：原因具名留痕（整条照发，但哪一段为什么缺必须查得到）。 */
  onGap?: (input: Readonly<{ questionId: string; reason: string; detail?: string }>) => void
  onAnswered?: (input: Readonly<{ questionId: string; text: string; ms: number; promptBytes: number; attempts?: number; gapReason?: string; toolCalls?: number }>) => void
  /** 触发证据（阈值走账本，不做快照事实）：只注进问阈值的那几问。 */
  triggerBrief?: readonly string[]
  /** 该有触发证据却没有：这几问写成具名缺口，不调模型、不猜。 */
  triggerBriefGap?: string
  /** 触发读数注入哪几问；缺省不问任何一问。 */
  triggerBriefQuestionIds?: readonly string[]
  /** 手动运行的「当前读数与门槛」对照（未越线、不是触发证据）。 */
  manualBrief?: readonly string[]
}>

/** 一次调用带的消息：问题本身是 user；触发背景另起一条 system（不混进正文素材）。 */
export type SessionDialogueMessage = Readonly<{ role: 'user' | 'system'; content: string }>

const gapText = '这次没拿到，先按缺口看。'

/** 可选观点卡问：回答是观点卡正文或「不送」；缺席/空/失败都不算缺口、不使分析失败。 */
const POST_CARD_QUESTION_ID = 'postCard'

function isPostCardQuestion(id: string): boolean {
  return id === POST_CARD_QUESTION_ID
}

/** 取一句话的第一句（到第一个句号/问号/感叹号或换行）：芯片只看这一句就够。 */
function byIdFirstSentence(text: string | undefined): string | undefined {
  const value = (text ?? '').trim()
  if (value === '') return undefined
  const end = value.search(/[。！？!?\n]/u)
  return end === -1 ? value : value.slice(0, end + 1)
}

/**
 * 这一段回答是不是被模型写成了一个 JSON 字符串字面量（首尾引号、换行是转义的）。
 *
 * 只看信封形状，不读句子：首尾各一个引号，且中间出现 `\n` 这类转义或 JSON 的键值形态。
 * 判出来就拒收（落缺口），不还原——还原就是替模型改字。
 */
function looksLikeJsonStringAnswer(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.length < 2 || !trimmed.startsWith('"') || !trimmed.endsWith('"')) return false
  const inner = trimmed.slice(1, -1)
  return /\\n|\\"|^[{[]/u.test(inner)
}

export async function runSessionDialogue(deps: SessionDialogueDeps): Promise<SessionDialogueResult> {
  const answers: { id: string; text: string }[] = []
  const gaps = new Map<string, string>()
  const textOf = (output: { ok: true; text: string } | { ok: false; errorCode: string }): string => output.ok ? output.text : ''
  let callIndex = 0
  const chipId = deps.chipQuestionId === undefined ? 'chip' : deps.chipQuestionId
  const planId = deps.planQuestionId === undefined ? 'plan' : deps.planQuestionId
  for (const question of deps.questions.questions) {
    // 前面几问已经确认的读数行（去重、保序）：只喂事实，不喂原句。
    const answeredIds = new Set(answers.map(answer => answer.id))
    const sliceNow = deps.slices.find(candidate => candidate.id === question.id)
    const shownHere = new Set(sliceNow?.lines ?? [])
    const allPriorFacts = (deps.slices ?? [])
      .filter(slice => answeredIds.has(slice.id) && slice.lines !== undefined && slice.lines.length > 0)
      .flatMap(slice => slice.lines as readonly string[])
      .filter((line, index, all) => all.indexOf(line) === index)
    const priorFacts = allPriorFacts.filter(line => !shownHere.has(line))
    // 芯片那一问只回一行方向，给它结论问的首句当依据——只放一句，不回灌整段。
    const directionBasis = chipId !== null && question.id === chipId && answeredIds.has('judgement')
      ? (byIdFirstSentence(answers.find(answer => answer.id === 'judgement')?.text))
      : undefined
    const startedAt = deps.now()
    const slice = deps.slices.find(candidate => candidate.id === question.id)
    // 空切片：这一问要的读数一条都没切到 → 写具名缺口，不调模型。
    const postCardQuestion = isPostCardQuestion(question.id)
    if (!postCardQuestion && slice !== undefined && slice.family !== undefined && slice.facts.length === 0) {
      const family = deps.language === 'zh-CN' ? slice.family.zh : slice.family.en
      const missingNames = (slice.missing ?? []).filter(name => name.trim() !== '')
      const detail = missingNames.length > 0
        ? (deps.language === 'zh-CN' ? missingNames.join('、') : missingNames.join(', '))
        : family
      const text = deps.language === 'zh-CN'
        ? `这次没拿到：${detail}这次没读到，先按缺口看。`
        : `Not available this time: ${detail} could not be read for this question.`
      answers.push({ id: question.id, text })
      deps.onAnswered?.({ questionId: question.id, text, ms: 0, promptBytes: 0, attempts: 0, gapReason: 'slice-empty' })
      deps.onGap?.({ questionId: question.id, reason: 'slice-empty', detail: family })
      continue
    }
    // 触发证据只进问阈值的那几问：别的问带了它，模型会把触发值说成自己读到的最新价。
    const asksThreshold = (deps.triggerBriefQuestionIds ?? []).includes(question.id)
    if (!postCardQuestion && asksThreshold && deps.triggerBriefGap !== undefined) {
      const text = deps.triggerBriefGap
      answers.push({ id: question.id, text })
      deps.onAnswered?.({ questionId: question.id, text, ms: 0, promptBytes: 0, attempts: 0, gapReason: 'trigger-brief-missing' })
      deps.onGap?.({ questionId: question.id, reason: 'trigger-brief-missing' })
      continue
    }
    // 触发依据只作 system 背景，不进问题正文；抬头写死不得照抄、正文用读者语言说。
    const briefSection = !asksThreshold
      ? ''
      : deps.triggerBrief !== undefined && deps.triggerBrief.length > 0
        ? `## 触发背景（给你判断用，**不得照抄进正文**）\n阈值与触发值只有这一个出处，不许重算、不许猜。正文里用读者语言说，例如「10 年期单日下行 9bp，超过 8bp 触发线」；不要出现字段名、原因码或账本原样。\n${deps.triggerBrief.join('\n')}`
        : deps.manualBrief !== undefined && deps.manualBrief.length > 0
          ? deps.manualBrief.join('\n')
          : ''
    // 缺口只说一次：开头那一问先给结论、再一次性把缺口说完；后面各问仍拿到缺口，但明说不要在正文复述。
    const withReadings = (text: string): string => {
      if (slice?.lines === undefined || slice.lines.length === 0) return text
      const missingNames = (slice.missing ?? []).filter(name => name.trim() !== '')
      const gapLine = missingNames.length === 0
        ? ''
        : answers.length === 0
          ? `\n\n## 这次**没给到**的读数（它们没读到，不是「市场没有」）\n${missingNames.join('、')}\n\n正文**开头就把它一次说完**：先点名缺的是哪几条读数；结论由最后那一问给，组装时排到最前；后面各段不要再提这串缺口。`
          : `\n\n## 这次**没给到**的读数（只作你的判断依据，不要在正文里复述）\n${missingNames.join('、')}\n\n正文里**不要复述**这串缺口——它已经在开头说过一次了。`
      /**
       * 2026-12-25（用户定 · 辰龙宏观解读按需取数）：冻结切片是可直接引用的依据，但不再是唯一来源——
       * 本次会话若挂了只读工具，读数不够时可按 skill 调用现取，正文写明来源与读数截至时刻，不编数。
       * 不再声明「只许用给定读数」：那会按住工具调用；没挂工具的角色读到后半句会自然退回冻结切片。
       */
      return `${text}\n\n## 这次可用的读数（冻结切片，可直接引用）\n${slice.lines.join('\n')}${gapLine}\n\n如果这次会话为你挂载了只读工具，上面这些读数不够时，可以按 skill 调用自己的只读工具现取；正文里要写清来源与读数截至时刻，取不到就写缺口，不许编数。没有挂载工具就只用上面的冻结读数。`
    }
    const askedMessages = buildSessionQuestionMessage({
      question: { ...question, zh: withReadings(question.zh), en: withReadings(question.en) },
      language: deps.language,
      // 观点卡问排在普通问题之后：它要据刚写完的正文决定送不送、写什么，所以把前几问原文给它；
      // 普通问题保持原口径（只回灌新增读数，不灌原句）。
      ...(postCardQuestion
        ? { previousAnswers: answers.map(answer => ({ id: answer.id, text: answer.text })) }
        : {
            priorFacts,
            priorConfirmedCount: allPriorFacts.length,
            ...(directionBasis === undefined ? {} : { previousAnswers: [{ id: 'judgement' as const, text: directionBasis }] })
          }),
    })
    // 背景用 system 消息与问题分开：模型不会顺手把它当正文素材抄。
    const messages = briefSection === ''
      ? askedMessages
      : [{ role: 'system' as const, content: briefSection }, ...askedMessages]
    const promptBytes = messages.reduce((sum, message) => sum + [...message.content].length, 0)
    // 一次超时不判死：同一问重试一次；只对 timeout 重试。每次尝试用自己的 callIndex。
    let result: Awaited<ReturnType<SessionDialogueDeps['invoke']>> | undefined
    let text = ''
    let attempts = 0
    for (;;) {
      attempts += 1
      callIndex += 1
      result = await deps.invoke({ callIndex, questionId: question.id, messages }).catch(() => undefined)
      text = result === undefined ? '' : textOf(result)
      const timedOut = result !== undefined && result.ok === false && result.errorCode === 'timeout'
      if (timedOut && attempts === 1) {
        deps.onRetry?.({ questionId: question.id, attempt: attempts, errorCode: 'timeout' })
        continue
      }
      break
    }
    const ms = deps.now() - startedAt
    const failed = result?.ok !== true || text === ''
    // 骨架两问拿不到就整条失败；其余三问只缺自己那一段。
    const fatal = postCardQuestion
      ? false
      : deps.fatalIds === undefined
        ? failurePolicyOf(question.id) === 'fail-run'
        : deps.fatalIds.includes(question.id)
    const gapOf = (reason: string, details?: string): void => {
      gaps.set(question.id, reason)
      answers.push({ id: question.id, text: gapText })
      deps.onAnswered?.({ questionId: question.id, text: gapText, ms, promptBytes, attempts, gapReason: reason })
      deps.onGap?.({ questionId: question.id, reason, ...(details === undefined ? {} : { detail: details }) })
    }
    if (failed) {
      const reason = result?.ok === true ? 'empty-answer' : (result?.errorCode ?? 'threw')
      // 观点卡问没答/失败＝不送：不落缺口、不写缺口句，分析照常成功。
      if (postCardQuestion) continue
      if (fatal) return { kind: 'failed', questionId: question.id, reason }
      gapOf(reason)
      continue
    }
    // 观点卡问的空白回答按没答处理（不送）；其它问保持原样。
    if (postCardQuestion && text.trim() === '') continue
    // 形状校验：这一档要的是散文，不是 JSON 字面量；形状不对就这一问落缺口，不替它改字。
    if (looksLikeJsonStringAnswer(text)) {
      if (postCardQuestion) continue
      gapOf('answer-not-prose', text.slice(0, 40))
      continue
    }
    // 数字核出处：整个回答里每个百分比都要能在本次快照找到；只记录，不回问、不拦。
    const untraced = untracedProseNumber({ text, snapshotNumbers: deps.snapshotNumbers })
    if (untraced !== undefined) {
      deps.onUnchecked?.({ questionId: question.id, kind: 'number', number: untraced.number, sentence: untraced.sentence })
    }
    answers.push({ id: question.id, text })
    deps.onAnswered?.({ questionId: question.id, text, ms, promptBytes, attempts })
  }

  const byId = new Map(answers.map(answer => [answer.id, answer.text]))
  const chipAnswer = chipId === null ? '' : (byId.get(chipId) ?? '')
  const chip: SessionDialogueChip = chipId === null ? {} : parseSessionChip(chipAnswer, deps.directionTerms)
  // 方向那一行解析不出闭集之一：只记录，不拦、不丢这一段、不给读者加标注。
  if (chipId !== null && chip.direction === undefined && chipAnswer.trim() !== '') {
    deps.onUnchecked?.({ questionId: chipId, kind: 'direction-chip' })
  }
  const plan = planId === null ? undefined : parseSessionPlanLines(byId.get(planId) ?? '')
  /** 「这次没拿到动作」的兜底句：带原因；原因缺失也说清是未完成，不留空白。 */
  const planFallback = (): string => {
    if (planId === null) return ''
    const reason = gaps.get(planId)
    return reason === undefined
      ? '这次没有可用的回答，所以不给具体动作。'
      : `这次没拿到可用回答（原因：${sessionGapReasonText(reason)}），所以不给具体动作。`
  }
  const planAnswer = byId.get('plan') ?? gapText
  const narrative: Record<string, string> = {}
  if (deps.narrativeSections === undefined) {
    narrative.previous = byId.get('previous') ?? gapText
    narrative.judgement = byId.get('judgement') ?? gapText
    narrative.expectation = byId.get('expectation') ?? gapText
    narrative.plan = planId === null
      ? planAnswer
      : (planAnswer.replace(/^\s*建议[：:].*$/gmu, '').replace(/^\s*避免[：:].*$/gmu, '').trim() || gapText)
  } else {
    for (const section of deps.narrativeSections) {
      const joined = section.from.length === 0
        ? ''
        : section.from.map(id => byId.get(id) ?? gapText).join('\n\n')
      narrative[section.key] = section.key === 'plan' && planId !== null
        ? (joined.replace(/^\s*建议[：:].*$/gmu, '').replace(/^\s*避免[：:].*$/gmu, '').trim() || gapText)
        : joined
    }
  }
  return {
    kind: 'ok',
    narrative: {
      ...narrative,
      ...(chip.direction === undefined ? {} : { direction: chip.direction }),
      ...(chip.confidence === undefined ? {} : { confidence: chip.confidence })
    },
    ...(plan === undefined
      ? {}
      : {
          sessionPlan: {
            suggested: plan.suggested ?? planFallback(),
            avoid: plan.avoid ?? planFallback()
          }
        }),
    answers: Object.fromEntries(answers.map(answer => [answer.id, answer.text])),
    gaps: [...gaps.entries()].map(([questionId, reason]) => ({ questionId, reason })),
    missingReadings: [...new Set(deps.slices.flatMap(slice => slice.missing ?? []))]
  }
}
