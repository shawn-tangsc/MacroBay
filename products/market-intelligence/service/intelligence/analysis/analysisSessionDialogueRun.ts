import type { StructuredModelTaskResult } from '@platform/ai/invocation/structuredModelInvocationTypes'

import type { AnalysisDirectionTerm } from '@capabilities/briefing/browser'
import type { SessionSliceFamily } from '@platform/ai/analysis-run/prompt/sessionDialogueSlices'

import { buildSessionOpenQuestionMessage, failurePolicyOf, parsePlanLines, parseSessionOpenChip, sessionGapReasonText, untracedProseNumber, type SessionOpenQuestionId, type SessionOpenQuestionSet } from './analysisSessionDialoguePrototype'
import { sessionOpenQuestionSet } from '@capabilities/market-open'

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

export type SessionDialogueSlice = Readonly<{ id: SessionOpenQuestionId; facts: readonly unknown[]
  /**
   * 这一问**要、但这次没给到**的读数（读者可读名）。
   *
   * 缺档必须点名到窗口：只写「这一组读数没有」，读者看到的是「没数据」；写「3 天收益这次没读到」
   * 才知道缺的是哪一档（2026-12-07 真机）。
   */
  missing?: readonly string[]
  /** 已经渲染好的人话读数行（一条一行）；给了就不再塞原始 JSON。 */
  lines?: readonly string[]
  /** 这一问要的是哪一族读数：切出 0 条时写成具名缺口（Chief 2026-12-06），不画空段落、也不空手问模型。 */
  family?: SessionSliceFamily }>

export type SessionDialogueResult =
  | Readonly<{
    kind: 'ok'
    narrative: { previous: string; judgement: string; expectation: string; plan: string; direction?: AnalysisDirectionTerm; confidence?: '高' | '中' | '低' }
    sessionPlan: { avoid: string; suggested: string }
    /** 每一问的原文（按问题 id）：七问那档由调用方自己组装四段，不再塞进盘口那四个键。 */
    answers: Readonly<Partial<Record<SessionOpenQuestionId, string>>>
    /**
     * 这一跑缺了哪几问、为什么（`slice-empty` / `empty-answer` / `number-not-traced` …）。
     *
     * 结构化缺口必须带出去：只记日志会让正文写着「三条腿没读数」而 `dataGaps` 是空数组——
     * 读者在界面上看到「没有缺口」，正文却在讲缺口（2026-12-07 真机 `mi-ar-ff3c9043`）。
     */
    gaps: readonly Readonly<{ questionId: SessionOpenQuestionId; reason: string }>[]
    /**
     * 这一跑里「哪些步骤要、但这次没给到」的读数名（读者可读名，去重保序）。
     *
     * 2026-12-14 真机（周档 `mi-ar-3dede523`）：正文写着「纳指、黄金、美元三条腿没有三天读数」，
     * 结构化缺口 `dataGaps` 却是空数组——读者在界面上看到「没有缺口」，正文却在讲缺口。
     * 这一项就是那两条事实之间的桥：只点名读数，不评价模型写了什么。
     */
    missingReadings: readonly string[]
  }>
  | Readonly<{
    kind: 'failed'
    questionId: SessionOpenQuestionId
    reason: string
    detail?: string
    /** 命中的那个值（如没核到出处的数字）：失败码与读者句子都要靠它说清是哪一个。 */
    detailValue?: string
  }>

export type SessionDialogueDeps = Readonly<{
  /** 一次调用：返回**纯文本**（Q1–Q3 是人话，不能按 JSON 解析）。 */
  invoke: (input: Readonly<{ callIndex: number; questionId: SessionOpenQuestionId; messages: readonly SessionDialogueMessage[] }>) => Promise<{ ok: true; text: string } | { ok: false; errorCode: string }>
  /** 用哪一套问题：盘口五问（默认）或辰龙的发布解读七问。 */
  questions?: SessionOpenQuestionSet
  /** 哪几问是骨架（失败＝整条失败）；不给就用两套问题共用的默认判据。 */
  fatalIds?: readonly SessionOpenQuestionId[]
  slices: readonly SessionDialogueSlice[]
  language: 'zh-CN' | 'en-US'
  /** 这一档允许引用的窗口词；缺省是盘口那套（见 `buildSessionOpenQuestionMessage`）。 */
  /** 本次快照里所有数值：数字核出处用。 */
  snapshotNumbers: readonly number[]
  /**
   * 某一问**只许**引用的数值（给了就盖过 `snapshotNumbers`）。
   *
   * 「过去 8 小时」这一问必须用它：那一问的读数里只有 8 小时收益，所以拿 24 小时的数说成
   * 8 小时会在核出处这一步红掉（用户 18:4x 的反向要求）；快照里没有 8 小时读数时这个列表
   * 是空的，任何百分比都核不出出处，模型只能写缺口。
   */
  sectionNumbers?: Readonly<Partial<Record<SessionOpenQuestionId, readonly number[]>>>
  now: () => number
  /** 某一问重试了：留痕（超时重试必须能查到，不然一次超时会被当成模型没答）。 */
  onRetry?: (input: Readonly<{ questionId: SessionOpenQuestionId; attempt: number; errorCode: string }>) => void
  /**
   * 内部记录（用户 2026-12-10 10:4x）：正文里哪个数在本次读数里没核到出处。
   *
   * **只记录**：不改正文、不丢段、不判失败、不给读者加标注，也不回问（回问就是引导）。
   */
  onUnchecked?: (input: Readonly<{
    questionId: SessionOpenQuestionId
    /** `number` = 正文里的百分比没核到出处；`direction-chip` = 方向那一行解析不出三档之一。 */
    kind: 'number' | 'direction-chip'
    number?: string
    sentence?: string
  }>) => void
  /** 每问答完的回调（落 io / trace，满足「有一个录一个」）。 */
  /** 某一段写了缺口：原因具名留痕（整条照发，但「哪一段为什么缺」必须查得到）。 */
  onGap?: (input: Readonly<{ questionId: SessionOpenQuestionId; reason: string; detail?: string }>) => void
  onAnswered?: (input: Readonly<{ questionId: SessionOpenQuestionId; text: string; ms: number; promptBytes: number; attempts?: number; gapReason?: string; toolCalls?: number }>) => void
  /**
   * 触发证据（Chief 2026-12-06：阈值走账本，不做快照事实）：只注进问阈值的两问
   * （关键变量、定价）。一行一个数字，模型只许引用、不许重算。
   */
  triggerBrief?: readonly string[]
  /** 该有触发证据却没有：这两问写成具名缺口，不调模型、不猜。 */
  triggerBriefGap?: string
  /**
   * 触发读数注入**哪几问**。缺省＝辰龙那两问（关键变量、定价）；寅虎给第一问
   * （那一问的第一句就是「刚刚发生了什么」）。
   */
  triggerBriefQuestionIds?: readonly SessionOpenQuestionId[]
  /** 手动运行的「当前读数与门槛」对照（未越线、不是触发证据）：只进问阈值的两问。 */
  manualBrief?: readonly string[]
}>

/** 一次调用带的消息：问题本身是 user；触发背景另起一条 system（不混进正文素材）。 */
export type SessionDialogueMessage = Readonly<{ role: 'user' | 'system'; content: string }>

const gapText = '这次没拿到，先按缺口看。'

/** 取一句话的第一句（到第一个句号/问号/感叹号或换行）：芯片只看这一句就够。 */
function byIdFirstSentence(text: string | undefined): string | undefined {
  const value = (text ?? '').trim()
  if (value === '') return undefined
  const end = value.search(/[。！？!?\n]/u)
  return end === -1 ? value : value.slice(0, end + 1)
}

/**
 * 这一段回答是不是被模型写成了**一个 JSON 字符串字面量**（首尾引号、换行是转义的）。
 *
 * 只看信封形状，不读句子：首尾各一个引号，且中间出现 `\n` 这类转义或 JSON 的键值形态。
 * 判出来就拒收（落缺口），**不还原**——还原就是替模型改字。
 */
function looksLikeJsonStringAnswer(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.length < 2 || !trimmed.startsWith('"') || !trimmed.endsWith('"')) return false
  const inner = trimmed.slice(1, -1)
  return /\\n|\\"|^[{[]/u.test(inner)
}

export async function runSessionOpenDialogue(deps: SessionDialogueDeps): Promise<SessionDialogueResult> {
  const answers: { id: SessionOpenQuestionId; text: string }[] = []
  /** 哪一问写了缺口、为什么：兜底动作句要说得清原因，不许写「依据不足」。 */
  const gaps = new Map<SessionOpenQuestionId, string>()
  // 纯文本调用：不再有「模型输出不是 JSON」这一档（那正是 2026-12-06 Q1 失败的原因）。
  const textOf = (output: { ok: true; text: string } | { ok: false; errorCode: string }): string => output.ok ? output.text : ''
  let callIndex = 0
  const questionSet = deps.questions ?? sessionOpenQuestionSet
  for (const question of questionSet.questions) {
    /**
     * 前面几问已经确认的读数行（去重、保序）：**只喂事实，不喂原句**。
     *
     * 原句回灌会让模型照着学措辞——第一问写了「这一拍」，后面每一问都跟着写（2026-12-08 真机）。
     */
    const answeredIds = new Set(answers.map(answer => answer.id))
    /**
     * 前面几问的读数行 → **只留这一问还没给过的**（用户 2026-12-13：同一批读数在「已确认」与
     * 「本次可用」里各出现一次，纯重复）。
     *
     * 两条过滤：
     * 1. 这一问自己的切片里已经有的行不再重发——它就写在下面的「这次可用的读数」里；
     * 2. 全部历史行去重保序——同一行只出现一次。
     */
    const sliceNow = deps.slices.find(candidate => candidate.id === question.id)
    const shownHere = new Set(sliceNow?.lines ?? [])
    const allPriorFacts = (deps.slices ?? [])
      .filter(slice => answeredIds.has(slice.id) && slice.lines !== undefined && slice.lines.length > 0)
      .flatMap(slice => slice.lines as readonly string[])
      .filter((line, index, all) => all.indexOf(line) === index)
    const priorFacts = allPriorFacts.filter(line => !shownHere.has(line))
    /**
     * 芯片那一问只回一行方向，它看不到前一问的证据，容易与正文打架
     * （2026-12-09 真机：chip「偏空」，正文写「资金面并未一边倒」）。
     * 所以给它**Q2 结论的首句**当依据——只放一句，不回灌整段，免得它学着抄措辞。
     */
    const directionBasis = question.id === 'chip' && answeredIds.has('judgement')
      ? (byIdFirstSentence(answers.find(answer => answer.id === 'judgement')?.text))
      : undefined
    const startedAt = deps.now()
    const slice = deps.slices.find(candidate => candidate.id === question.id)
    /**
     * 空切片：这一问要的读数一条都没切到 → 写具名缺口，**不调模型**。
     * 空手问模型只会要到一个编出来的数或一个空段（Chief 2026-12-06）。
     */
    if (slice !== undefined && slice.family !== undefined && slice.facts.length === 0) {
      const family = deps.language === 'zh-CN' ? slice.family.zh : slice.family.en
      // 能点名就点名到窗口（「3 天收益」而不是「这一组读数」）。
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
    /** 读数行两语种都要带上：只挂中文时英文那一档会空手作答（同一条读数，不该按语言两副样子）。 */
    /** 触发证据只进问阈值的那两问：别的问带了它，模型会把触发值说成自己读到的最新价。 */
    const asksThreshold = deps.triggerBriefQuestionIds === undefined
      ? question.id === 'variables' || question.id === 'pricing'
      : deps.triggerBriefQuestionIds.includes(question.id)
    if (asksThreshold && deps.triggerBriefGap !== undefined) {
      const text = deps.triggerBriefGap
      answers.push({ id: question.id, text })
      deps.onAnswered?.({ questionId: question.id, text, ms: 0, promptBytes: 0, attempts: 0, gapReason: 'trigger-brief-missing' })
      deps.onGap?.({ questionId: question.id, reason: 'trigger-brief-missing' })
      continue
    }
    /**
     * 触发依据只作 **system 背景**，不进问题正文（2026-12-10 真机：模型把 `change10yBp -9 /
     * threshold10yBp 8` 原样抄进读者正文）。抬头写死两件事：不得照抄；正文用读者语言说。
     */
    const briefSection = !asksThreshold
      ? ''
      : deps.triggerBrief !== undefined && deps.triggerBrief.length > 0
        ? `## 触发背景（给你判断用，**不得照抄进正文**）\n阈值与触发值只有这一个出处，不许重算、不许猜。正文里用读者语言说，例如「10 年期单日下行 9bp，超过 8bp 触发线」；不要出现字段名、原因码或账本原样。\n${deps.triggerBrief.join('\n')}`
        : deps.manualBrief !== undefined && deps.manualBrief.length > 0
          ? deps.manualBrief.join('\n')
          : ''
    /**
     * 缺口**只说一次**（用户 2026-12-14：「你说了一堆废话，我都不知道重点在哪里，如果数据不足，
     * 开场挑明，哪些数据不足就行了」）。
     *
     * 旧写法让**每一问**都「点名写出是哪几档」，于是六问里同一串缺口念了四五遍，读者看到的就是废话。
     * 现在：开头那一问先给结论、再一次性把缺口说完；后面各问仍拿到自己的缺口（它要据此作答），
     * 但题面明说**不要在正文里复述**——缺口是给模型判断用的输入，不是每段都要交代一遍的免责声明。
     */
    const withReadings = (text: string): string => {
      if (slice?.lines === undefined || slice.lines.length === 0) return text
      const missingNames = (slice.missing ?? []).filter(name => name.trim() !== '')
      const gapLine = missingNames.length === 0
        ? ''
        : answers.length === 0
          ? `\n\n## 这次**没给到**的读数（它们没读到，不是「市场没有」）\n${missingNames.join('、')}\n\n正文**开头就把它一次说完**：先点名缺的是哪几条读数；结论由最后那一问给，组装时排到最前；后面各段不要再提这串缺口。`
          : `\n\n## 这次**没给到**的读数（只作你的判断依据，不要在正文里复述）\n${missingNames.join('、')}\n\n正文里**不要复述**这串缺口——它已经在开头说过一次了。`
      return `${text}\n\n## 这次可用的读数（只用这些）\n${slice.lines.join('\n')}${gapLine}`
    }
    const askedMessages = buildSessionOpenQuestionMessage({
      question: { ...question, zh: withReadings(question.zh), en: withReadings(question.en) },
      language: deps.language,
      // 只灌事实：前面几问的读数行。回灌原句会让模型照着学前几句的措辞（2026-12-08）。
      priorFacts,
      // 「无新增」那一句要知道前面一共确认过多少条（不重印内容，只报个数）。
      priorConfirmedCount: allPriorFacts.length,
      // 键名就是构建器的 `previousAnswers`：写成别的名字会被对象展开吞掉、静默不生效。
      ...(directionBasis === undefined ? {} : { previousAnswers: [{ id: 'judgement' as const, text: directionBasis }] }),
    })
    // 背景用 system 消息与问题分开：模型不会顺手把它当正文素材抄。
    const messages = briefSection === ''
      ? askedMessages
      : [{ role: 'system' as const, content: briefSection }, ...askedMessages]
    const promptBytes = messages.reduce((sum, message) => sum + [...message.content].length, 0)
    /**
     * 一次超时不判死：**同一问重试一次**（用户 19:2x 的硬要求）。
     *
     * 只对 `timeout` 重试：空回答、传输错误、模型没就绪重试也是同一个结果，只会把一次失败
     * 拖成两倍时长。每次尝试用自己的 `callIndex`：io 表的唯一键是 `(run, call_index)`，
     * 两行各记一次调用，「有一个录一个」才成立。
     */
    let result: Awaited<ReturnType<SessionDialogueDeps['invoke']>> | undefined
    let text = ''
    let attempts = 0
    for (;;) {
      attempts += 1
      callIndex += 1
      result = await deps.invoke({ callIndex, questionId: question.id, messages }).catch(() => undefined)
      // 原样接下模型写的东西（用户 2026-12-09）：不再替它剥引号、还原转义换行。
      // 写成 JSON 字符串就是排版坏了，按坏排版走校验（判不通过就退回重写），不在这里替它修。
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
    // 骨架两问（过去 8 小时、原因）拿不到就整条失败；其余三问只缺自己那一段。
    const fatal = deps.fatalIds === undefined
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
      if (fatal) return { kind: 'failed', questionId: question.id, reason }
      gapOf(reason)
      continue
    }
    /**
     * 形状校验：这一档要的是**散文**，不是 JSON 字面量。
     *
     * 2026-12-06 20:02 那次模型把整段写成一个 JSON 字符串（首尾引号 + 转义换行）。以前我们替它
     * 剥引号还原（`normalizeProseAnswer`），用户 2026-12-09 明确定调：**不替它改字**。所以改成
     * 拒收——形状不对就这一问落缺口，不把带引号和 `\n` 的字符串印给读者。这是形状校验，不是改写。
     */
    if (looksLikeJsonStringAnswer(text)) {
      gapOf('answer-not-prose', text.slice(0, 40))
      continue
    }
    // 「动作段不许写数字」不再由正则判（用户 2026-12-09）：拿句式正则判散文与我们定的
    // 「AI 输出只查事实与结构」冲突——这条规矩归提示词 + 评审，代码不再兜这一道。
    // 数字核出处：整个回答里每个百分比都要能在本次快照找到；该问给了专属清单就只认那一份。
    /**
     * **只记录，不回问、不拦**（用户 2026-12-10 10:4x：
     * 「就算有问题，也不做引导式提问，让 AI 给出对应的说法，你记录下来就好了」）。
     *
     * 模型每一问**只调用一次**：不追加「改一下」的提问（那本身就是引导）、不改它的正文、
     * 不丢段、不判失败、不给读者加标注。核不到出处的那个数只进内部记录（`onUnchecked`），
     * 供事后统计「模型自己写对的比例」。
     *
     * 出处按**整份冻结快照**核（用户 2026-12-09）：同一个快照里的数，在任何一问写出来都算有出处；
     * 切片只决定给模型看什么，不是判它有罪。
     */
    const untraced = untracedProseNumber({ text, snapshotNumbers: deps.snapshotNumbers })
    if (untraced !== undefined) {
      deps.onUnchecked?.({ questionId: question.id, kind: 'number', number: untraced.number, sentence: untraced.sentence })
    }
    answers.push({ id: question.id, text })
    deps.onAnswered?.({ questionId: question.id, text, ms, promptBytes, attempts })
  }

  const byId = new Map(answers.map(answer => [answer.id, answer.text]))
  const chipAnswer = byId.get('chip') ?? ''
  const chip = parseSessionOpenChip(chipAnswer)
  /**
   * 方向那一行解析不出三档之一：**只记录**（用户 2026-12-09 定的原则）。
   * 不拦、不丢这一段、不给读者加标注；方向按「未定」走（不猜），事后能从运行记录里查到。
   */
  if (chip.direction === undefined && chipAnswer.trim() !== '') {
    deps.onUnchecked?.({ questionId: 'chip', kind: 'direction-chip' })
  }
  const plan = parsePlanLines(byId.get('plan') ?? '')
  /** 「这次没拿到动作」的兜底句：带原因；原因缺失也说清是未完成，不留空白。 */
  const planFallback = (): string => {
    const reason = gaps.get('plan')
    return reason === undefined
      ? '这次没有可用的回答，所以不给具体动作。'
      : `这次没拿到可用回答（原因：${sessionGapReasonText(reason)}），所以不给具体动作。`
  }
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
      // 兜底句要**说清为什么**（2026-12-06 用户：「依据不足」看不懂），并且原因能查到。
      suggested: plan.suggested ?? planFallback(),
      avoid: plan.avoid ?? planFallback()
    },
    answers: Object.fromEntries(answers.map(answer => [answer.id, answer.text])),
    gaps: [...gaps.entries()].map(([questionId, reason]) => ({ questionId, reason })),
    // 去重保序：同一档读数可能在两问里都缺，读者只需要看到一次它的名字。
    missingReadings: [...new Set(deps.slices.flatMap(slice => slice.missing ?? []))]
  }
}
