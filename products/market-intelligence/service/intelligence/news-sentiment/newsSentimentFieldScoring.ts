import type { NewsSentimentDeepRead, NewsSentimentEntity, NewsSentimentEventKind, NewsSentimentJudgment, NewsSentimentModelFailureCode, NewsSentimentReasonState, NewsSentimentTitleTranslationState } from '../schema/newsSentiment'
import { isUsableChineseTitle } from './newsTitleLanguage'
import { parseConclusionAnswer, parseDirectionAnswer, entitiesOf } from './newsSentimentDirectionParsers'
import { parseFactsAnswer } from './newsSentimentFactsExtraction'
import { parseImpactGradeAnswer } from './newsSentimentImpactGradeQuestion'
import type { NewsMagnitude } from './newsSentimentMagnitude'
import {
  FIELD_REASON_MAX_CHARS,
  FIELD_TOKEN_BUDGET,
  fitMessages,
  parseAudienceAnswer,
  parseAudienceAnswerDetailed,
  audienceFollowUpMessages,
  audienceNeedsFollowUp,
  parseDeepReadAnswer,
  parseStrengthReasonAnswer,
  parseMainstreamAnswer,
  parseStrengthAnswer,
  parseTitleAnswer,
  stripTemplateTokens,
  type FieldQuestion,
  type FieldQuestionMessage,
  type FieldScoringLanguage
} from './newsSentimentFieldQuestions'

/**
 * 本地小模型的**逐字段短问**编排（用户 2026-12-08：不让模型拼 JSON，代码自己拼）。
 *
 * 问法、正文分寸、token 预算与每问的解析在 `newsSentimentFieldQuestions.ts`；这里只做编排：
 * 按顺序问、把上一问的答案带进下一问、把各问的结局拼成一条记录。
 *
 * 顺序（**翻译放最后**：判断在前、展示在后）：
 * 事实段 → 方向 → 是否影响主流资产 → 强度 → 结论 → 中文标题（英文界面跳过）→ 受众标签。
 *
 * **每问只调用一次**（用户 2026-12-09「回问即引导」）：同一句话再问一遍、第二遍还附
 * 「只回一个词」的提示，本身就是在把答案往我们要的方向带。拿不到就按缺席处理，不判失败：
 * 方向/强度答不出来 → 这一条不写判定（未评分，不写成失败）；结论/标题/事实/受众答不出来 →
 * 该项缺席或记 `failed:<code>`，极性强度照写。
 */

/** 问法与解析那一层：老调用方与用例仍从这个文件 import，名字不变。 */
export * from './newsSentimentFieldQuestions'

export { entitiesOf, parseConclusionAnswer, parseDirectionAnswer } from './newsSentimentDirectionParsers'
export { DIRECTION_SYSTEM, NEWS_SENTIMENT_EVENT_KIND_CRITERIA } from './newsSentimentDirectionPrompt'
export { NEWS_SENTIMENT_STRENGTH_RULES, STRENGTH_SYSTEM } from './newsSentimentStrengthPrompt'
export { FACTS_SYSTEM, FIELD_FACTS_MAX_CHARS, parseFactsAnswer } from './newsSentimentFactsExtraction'

export function fieldFailureCode(errorCode: string | undefined): NewsSentimentModelFailureCode {
  const code = (errorCode ?? '').toLowerCase()
  if (code.includes('timeout') || code.includes('abort') || code.includes('cancel')) return 'model-timeout'
  if (code.includes('budget')) return 'model-budget-exhausted'
  if (code.includes('degraded')) return 'model-degraded'
  if (code === '' || code.includes('invalid') || code.includes('json') || code.includes('schema')) return 'model-invalid-output'
  return 'model-unavailable'
}

/** 事实摘取的结局：失败时事实段缺席、下游回退读原文；不影响极性与强度落库。 */
export type FieldFactState = 'done' | `failed:${NewsSentimentModelFailureCode}`

/** 理由问的结局：`failed:<code>` 不影响极性与强度落库。 */
export type FieldReasonState = NewsSentimentReasonState
/**
 * 受众那一问的结局：**答了 / 答了但清洗后为空 / 调用失败**。
 *
 * 加这三个状态是 2026-12-09 的事故复盘：受众一条都没落库，日志里却什么都没有——
 * 「没问」「空答」「清洗后为空」分不出来，等于把「确实没有」和「没走到」混成一个 NULL。
 */
export type FieldAudienceState = 'answered' | 'empty' | `failed:${NewsSentimentModelFailureCode}`

/** 标题翻译的结局：英文界面是 `not-needed`——不是失败，也不是「没有」。 */
export type FieldTitleTranslationState = NewsSentimentTitleTranslationState

export type FieldCallResult =
  | Readonly<{ ok: true; text: string; durationMs: number; promptTokens?: number }>
  | Readonly<{ ok: false; errorCode: string; durationMs: number }>

/**
 * 一问一次。**没有 attempt**：按用户 2026-12-09「回问即引导」，同一句话问第二遍、
 * 第二遍还附「只回一个词」的提示，本身就是在把答案往我们要的方向带。
 */
export type FieldCall = (
  field: FieldQuestion,
  messages: readonly FieldQuestionMessage[],
  maxTokens: number
) => Promise<FieldCallResult>

export type FieldScoringResult =
  | Readonly<{
    ok: true
    polarity: NewsSentimentJudgment['polarity']
    strength: number
    /** GDELT 三字段（2026-12-13 接进链）：问不到就缺席；坏一段只丢那一段，不回落 strength。 */
    impactGrade?: NewsMagnitude
    /**
     * 事实段（只摘录、不判断）：`text` 是中文事实描述，`quotes.verified` 表示这句话在正文里找得到。
     * 没找到的引句照样带着、由下游带注显示——内容判断不许卡输出。
     * `namesUnverified`：事实句里在正文中找不到原词的人名/机构名/媒体名（可能是译名，也可能是编的）；
     * 同样是「记录下来、带注显示」，不拦输出。
     */
    fact?: Readonly<{
      text: string
      quotes: readonly Readonly<{ text: string; verified: boolean }>[]
      namesUnverified: readonly string[]
    }>
    factState: FieldFactState
    /** 「是否直接影响主流资产」的模型答案：缺席＝没答出来（不猜、不降档）。 */
    mainstream?: boolean
    /** 受众标签（开放文本，≤12 字）：问不到就不落，不判失败。 */
    audience?: string
    /**
     * 模型那句**原话**（清洗掉模板符后，未按 12 字处理）：读者侧显示仍用 `audience`，
     * 但「R67 要取那句原文」时读这一份——截断版不能替代原文（2026-12-09）。
     */
    audienceRaw?: string
    /** 受众那一问到底怎么了：答了/空答/调用失败（见 `FieldAudienceState`）。 */
    audienceState: FieldAudienceState
    /**
     * 标签超长又切不出完整短语、因此**整句保留**的那一句（2026-12-09：不许把词切一半）。
     * 有值就说明这条标签读起来会偏长，调用方打一条 warn，别让它悄悄变长。
     */
    audienceKeptWhole?: string
    /** 追问结果：`not-needed` / `improved` / `still-unclear`（照用并记 warn）。 */
    audienceFollowUp: 'not-needed' | 'improved' | 'still-unclear'
    /** 深读闸：这条值不值得升级给更深一层分析（用户 2026-12-10）。 */
    deepRead: NewsSentimentDeepRead
    /** 深读的一句理由（≤30 字）；空就不落。 */
    deepReadReason?: string
    /**
     * 强度依据（≤20 字）：只对要推送的条目问，拿不到就缺席。
     */
    strengthReason?: string
    /** 一句结论（方向词开头 + 最关键事实）；问不到就缺席（记 `reasonState`）。 */
    reason?: string
    reasonState: FieldReasonState
    /** 没有译文/译文超限时缺席；英文界面恒 `not-needed`，不写「翻译失败」。 */
    titleZh?: string
    titleTranslationState: FieldTitleTranslationState
    /** 评分那一刻的界面语言快照：显示按它判，不按读者后来切的界面语言现算。 */
    scoredLanguage: FieldScoringLanguage
    entities: readonly NewsSentimentEntity[]
    eventKind: NewsSentimentEventKind
    calls: number
    durations: readonly number[]
    /** 服务端报的**真实** prompt_tokens（每问一条；服务端不回用量时这一问缺席）。 */
    promptTokens: Readonly<Partial<Record<FieldQuestion, number>>>
    /** 因预算被截掉的正文字数（按问）：>0 时调用方要打一条 warn。 */
    truncated: Readonly<Partial<Record<FieldQuestion, number>>>
    estimatedInputTokens: Readonly<Record<FieldQuestion, number>>
    maxTokens: Readonly<Record<FieldQuestion, number>>
  }>
  | Readonly<{
    ok: false
    code: 'field-invalid:direction' | 'field-invalid:strength'
    calls: number
    durations: readonly number[]
    /** 服务端报的**真实** prompt_tokens（每问一条；服务端不回用量时这一问缺席）。 */
    promptTokens: Readonly<Partial<Record<FieldQuestion, number>>>
    /** 因预算被截掉的正文字数（按问）：>0 时调用方要打一条 warn。 */
    truncated: Readonly<Partial<Record<FieldQuestion, number>>>
    estimatedInputTokens: Readonly<Record<FieldQuestion, number>>
    maxTokens: Readonly<Record<FieldQuestion, number>>
  }>

/** 理由最长字数：模型偶尔会写一段，超过就截断（不因此判无效）。 */

export async function scoreWithFieldQuestions(input: {
  title: string
  body: string
  sourceName: string
  /** 评分那一刻的界面语言（通用设置唯一读口）：决定问几问、理由用哪种语言。 */
  language: FieldScoringLanguage
  call: FieldCall
}): Promise<FieldScoringResult> {
  // 事实问两语都跑；中文界面再跑方向/强度/理由/中文标题 = 5 问，英文界面跳过标题问 = 4 问。
  const asksChineseTitle = input.language === 'zh-CN'
  const durations: number[] = []
  const estimated: Record<FieldQuestion, number> = { facts: 0, direction: 0, mainstream: 0, strength: 0, impactgrade: 0, reason: 0, title: 0, audience: 0, deepread: 0, strengthreason: 0 }
  const promptTokens: Record<string, number> = {}
  const truncated: Record<string, number> = {}
  // 每次调用记两件事：服务端报的真实 prompt_tokens（有就记）与本问因预算被截掉的正文字数。
  const noteCall = (field: FieldQuestion, result: FieldCallResult, truncatedChars: number): void => {
    if (result.ok && result.promptTokens !== undefined) promptTokens[field] = result.promptTokens
    if (truncatedChars > 0) truncated[field] = Math.max(truncated[field] ?? 0, truncatedChars)
  }
  const maxTokens: Record<FieldQuestion, number> = { ...FIELD_TOKEN_BUDGET.maxTokens }
  let calls = 0
  let direction: ReturnType<typeof parseDirectionAnswer>
  let directionLine: string | undefined
  let factsBody: number = FIELD_TOKEN_BUDGET.factsBodyChars
  let directionBody: number = FIELD_TOKEN_BUDGET.directionBodyChars
  let mainstreamBody: number = FIELD_TOKEN_BUDGET.mainstreamBodyChars
  let strengthBody: number = FIELD_TOKEN_BUDGET.strengthBodyChars
  let impactGradeBody: number = FIELD_TOKEN_BUDGET.impactGradeBodyChars
  let reasonBody: number = FIELD_TOKEN_BUDGET.reasonBodyChars
  let audienceBody: number = FIELD_TOKEN_BUDGET.audienceBodyChars
  let deepReadBody: number = FIELD_TOKEN_BUDGET.deepReadBodyChars
  let strengthReasonBody: number = FIELD_TOKEN_BUDGET.strengthReasonBodyChars
  let title = input.title
  const total = (): number =>
    estimated.facts + estimated.direction + estimated.mainstream + estimated.strength + estimated.impactgrade
    + estimated.reason + estimated.title + estimated.audience + estimated.deepread + estimated.strengthreason
  for (let guard = 0; guard < 120; guard += 1) {
    estimated.facts = fitMessages('facts', { ...input, title }, factsBody).estimated
    estimated.direction = fitMessages('direction', { ...input, title }, directionBody).estimated
    estimated.mainstream = fitMessages('mainstream', { ...input, title }, mainstreamBody).estimated
    estimated.strength = fitMessages('strength', { ...input, title, directionLine }, strengthBody).estimated
    estimated.impactgrade = fitMessages('impactgrade', { ...input, title }, impactGradeBody).estimated
    estimated.reason = fitMessages('reason', { ...input, title, directionLine }, reasonBody).estimated
    estimated.title = asksChineseTitle ? fitMessages('title', { ...input, title }, 0).estimated : 0
    estimated.audience = fitMessages('audience', { ...input, title, directionLine }, audienceBody).estimated
    estimated.deepread = fitMessages('deepread', { ...input, title, directionLine }, deepReadBody).estimated
    estimated.strengthreason = fitMessages('strengthreason', { ...input, title, directionLine }, strengthReasonBody).estimated
    if (total() <= FIELD_TOKEN_BUDGET.perItem) break
    if (strengthBody > 0) strengthBody = Math.max(0, strengthBody - 300)
    else if (reasonBody > 0) reasonBody = Math.max(0, reasonBody - 300)
    else if (mainstreamBody > 0) mainstreamBody = Math.max(0, mainstreamBody - 300)
    else if (directionBody > 0) directionBody = Math.max(0, directionBody - 300)
    else if (factsBody > 0) factsBody = Math.max(0, factsBody - 300)
    else title = title.slice(0, Math.max(50, Math.floor(title.length * 0.7)))
  }

  // 第 0 问：事实摘取。**只调用一次**（用户 2026-12-09：不许引导式回问，每问只调一次）。
  // 引句对不上正文不拦输出：照写、标 verified=false，内部日志记一笔，由下游带注显示。
  // 只有「形状不对」（没有两段、引句为空）才算这次没产出。
  let fact: ReturnType<typeof parseFactsAnswer>
  let factsError: NewsSentimentModelFailureCode | undefined
  {
    calls += 1
    const built = fitMessages('facts', { ...input, title }, factsBody)
    estimated.facts = built.estimated
    const result = await input.call('facts', built.messages, maxTokens.facts)
    noteCall('facts', result, built.truncatedChars)
    durations.push(result.durationMs)
    factsError = result.ok ? 'model-invalid-output' : fieldFailureCode(result.errorCode)
    fact = result.ok ? parseFactsAnswer(result.text, input.body) : undefined
  }
  const factState: FieldFactState = fact === undefined ? `failed:${factsError ?? 'model-invalid-output'}` : 'done'

  // 方向：**一次**（用户 2026-12-09「回问即引导」）。答不出来就没有方向，这一条不写判定；
  // 这不是「失败」，是这次没拿到判断，所以不写半份记录、也不拿缺省值顶上。
  calls += 1
  {
    const built = fitMessages('direction', { ...input, title }, directionBody)
    estimated.direction = built.estimated
    const result = await input.call('direction', built.messages, maxTokens.direction)
    noteCall('direction', result, built.truncatedChars)
    durations.push(result.durationMs)
    direction = result.ok ? parseDirectionAnswer(result.text) : undefined
  }
  if (!direction) {
    return { ok: false, code: 'field-invalid:direction', calls, durations, promptTokens, truncated, estimatedInputTokens: estimated, maxTokens }
  }
  directionLine = `${direction.polarity} | ${direction.entities.join(',')} | ${direction.eventKind}`

  // 是否直接影响主流资产：**一次**，放在强度之前。答案只进强度题面，档位仍由模型定——
  // 这里没有任何「否 → 降到 3」的分支，用规则改模型档位是团队红线。
  let mainstream: boolean | undefined
  {
    calls += 1
    const built = fitMessages('mainstream', { ...input, title }, mainstreamBody)
    estimated.mainstream = built.estimated
    const result = await input.call('mainstream', built.messages, maxTokens.mainstream)
    noteCall('mainstream', result, built.truncatedChars)
    durations.push(result.durationMs)
    mainstream = result.ok ? parseMainstreamAnswer(result.text) : undefined
  }

  // 强度：**一次**，同方向一样的口径。
  let strength: number | undefined
  {
    calls += 1
    const built = fitMessages('strength', { ...input, title, directionLine, mainstream }, strengthBody)
    estimated.strength = built.estimated
    const result = await input.call('strength', built.messages, maxTokens.strength)
    noteCall('strength', result, built.truncatedChars)
    durations.push(result.durationMs)
    strength = result.ok ? parseStrengthAnswer(result.text) : undefined
  }
  if (strength === undefined) {
    return { ok: false, code: 'field-invalid:strength', calls, durations, promptTokens, truncated, estimatedInputTokens: estimated, maxTokens }
  }

  // GDELT 三字段（用户 2026-12-12 定口径，2026-12-13 接进链）：一行三段、纯文本、按 `|` 切。
  // 坏一段只丢那段、不判失败；整段答不出就缺席——**不回落 strength、不编默认值**。
  let impactGrade: NewsMagnitude | undefined
  {
    calls += 1
    const built = fitMessages('impactgrade', { ...input, title }, impactGradeBody)
    estimated.impactgrade = built.estimated
    const result = await input.call('impactgrade', built.messages, maxTokens.impactgrade)
    noteCall('impactgrade', result, built.truncatedChars)
    durations.push(result.durationMs)
    if (result.ok) {
      const parsed = parseImpactGradeAnswer(result.text)
      const grade: NewsMagnitude = {
        ...(parsed.magnitude === undefined ? {} : { magnitude: parsed.magnitude }),
        ...(parsed.systemic === undefined ? {} : { systemic: parsed.systemic }),
        ...(parsed.sensitivity === undefined ? {} : { sensitivity: parsed.sensitivity })
      }
      impactGrade = Object.keys(grade).length === 0 ? undefined : grade
    }
  }

  // 结论是「解释」不是「判定」：**一次**，问不到就把这次记成具名状态，极性/强度照样落库。
  let reason: string | undefined
  let reasonError: NewsSentimentModelFailureCode | undefined
  {
    calls += 1
    const built = fitMessages('reason', { ...input, title, directionLine, strength }, reasonBody)
    estimated.reason = built.estimated
    const result = await input.call('reason', built.messages, maxTokens.reason)
    noteCall('reason', result, built.truncatedChars)
    durations.push(result.durationMs)
    reasonError = result.ok ? 'model-invalid-output' : fieldFailureCode(result.errorCode)
    reason = result.ok
      ? parseConclusionAnswer(result.text, direction.polarity, input.language, stripTemplateTokens, FIELD_REASON_MAX_CHARS)
      : undefined
  }
  const reasonState: FieldReasonState = reason === undefined ? `failed:${reasonError ?? 'model-invalid-output'}` : 'done'

  // 标题是可选字段（英文界面整问跳过）：问不到不把整条判成未评分；超 90 字/超原题 2 倍按无译文丢弃。
  let titleZh: string | undefined
  let titleError: NewsSentimentModelFailureCode | 'title-too-long' | undefined
  let titleTranslationState: FieldTitleTranslationState = 'not-needed'
  if (asksChineseTitle) {
    // 译文也是**一次**；问不到就回落原文（不写「翻译失败」、不再追问）。
    calls += 1
    {
      const built = fitMessages('title', { ...input, title }, 0)
      estimated.title = built.estimated
      const result = await input.call('title', built.messages, maxTokens.title)
      noteCall('title', result, built.truncatedChars)
      durations.push(result.durationMs)
      titleError = result.ok ? 'model-invalid-output' : fieldFailureCode(result.errorCode)
      titleZh = result.ok ? parseTitleAnswer(result.text) : undefined
    }
    if (titleZh !== undefined && !isUsableChineseTitle(title, titleZh)) {
      titleZh = undefined
      titleError = 'title-too-long'
    }
    titleTranslationState = titleZh === undefined ? `failed:${titleError ?? 'model-invalid-output'}` : 'done'
  }

  // 受众问：正常一次；**答成了废话允许追问一次**（Chief 2026-12-09：「回问即引导」的边界内最多一次）。
  let audience: string | undefined
  /** 模型原话（未按 12 字处理）：R67 要「那句原文」，截断版不能替代它（2026-12-09）。 */
  let audienceRaw: string | undefined
  let audienceState: FieldAudienceState = 'empty'
  /** 太长又切不出完整短语、只能整句保留的标签（调用方据此打一条 warn）。 */
  let audienceKeptWhole: string | undefined
  /** 追问的结果：没需要 / 改好了 / 追问了还是废话（照用，只记 warn）。 */
  let audienceFollowUp: 'not-needed' | 'improved' | 'still-unclear' = 'not-needed'
  {
    calls += 1
    const built = fitMessages('audience', { ...input, title, directionLine }, audienceBody)
    estimated.audience = built.estimated
    const result = await input.call('audience', built.messages, maxTokens.audience)
    noteCall('audience', result, built.truncatedChars)
    durations.push(result.durationMs)
    if (result.ok) audienceRaw = stripTemplateTokens(result.text).replace(/\s+/g, ' ').trim() || undefined
    // 标签不许硬切成半句：切不出完整短语就整句保留，并记一条 warn（读者看完整句比看半句强）。
    const parsedAudience = result.ok ? parseAudienceAnswerDetailed(result.text) : { state: 'as-is' as const }
    audience = parsedAudience.label
    if (parsedAudience.state === 'kept-whole') {
      audienceKeptWhole = audience
    }
    audienceState = audience !== undefined
      ? 'answered'
      : result.ok
        ? 'empty'
        : `failed:${fieldFailureCode(result.errorCode)}`
    // 空了、或者断在「的」上：这就是没答出一群人，问一次「这群人叫什么」。
    if (result.ok && audienceNeedsFollowUp(result.text)) {
      calls += 1
      const retry = await input.call(
        'audience',
        audienceFollowUpMessages(built.messages, result.text),
        maxTokens.audience
      )
      durations.push(retry.durationMs)
      const second = retry.ok ? parseAudienceAnswerDetailed(retry.text) : { state: 'as-is' as const }
      if (second.label !== undefined) {
        audience = second.label
        // 追问也算「模型说的那句」：留最后一次的原话，R67 取原文时不该取到被否掉的第一句。
        if (retry.ok) audienceRaw = stripTemplateTokens(retry.text).replace(/\s+/g, ' ').trim() || undefined
        audienceState = 'answered'
        audienceFollowUp = retry.ok && audienceNeedsFollowUp(retry.text) ? 'still-unclear' : 'improved'
        if (second.state === 'kept-whole') audienceKeptWhole = second.label
        else audienceKeptWhole = undefined
      } else {
        // 追问也没给出东西：保留第一次的结果，不判失败。
        audienceFollowUp = 'still-unclear'
      }
    }
  }

  // 第 8 问：深读闸（用户 2026-12-10：本地模型做大部分判断，由它决定哪条升级）。
  // 答不出来就是 `unanswered`，不判失败、不当成 `no`。
  let deepRead: NewsSentimentDeepRead = 'unanswered'
  let deepReadReason: string | undefined
  {
    calls += 1
    const built = fitMessages('deepread', { ...input, title, directionLine, mainstream, strength }, deepReadBody)
    estimated.deepread = built.estimated
    const result = await input.call('deepread', built.messages, maxTokens.deepread)
    noteCall('deepread', result, built.truncatedChars)
    durations.push(result.durationMs)
    if (result.ok) {
      const parsed = parseDeepReadAnswer(result.text)
      deepRead = parsed.verdict
      deepReadReason = parsed.reason
    }
  }

  // 第 9 问：强度依据（用户 2026-12-11）。**只对要推送的条目问**——
  // 深读=yes 且 影响主流资产（mainstream 为真）；不推送的条目问了也没人看，白花一次调用。
  let strengthReason: string | undefined
  if (deepRead === 'yes' && mainstream === true) {
    calls += 1
    const built = fitMessages('strengthreason', { ...input, title, directionLine, mainstream, strength }, strengthReasonBody)
    estimated.strengthreason = built.estimated
    const result = await input.call('strengthreason', built.messages, maxTokens.strengthreason)
    noteCall('strengthreason', result, built.truncatedChars)
    durations.push(result.durationMs)
    strengthReason = result.ok ? parseStrengthReasonAnswer(result.text) : undefined
  }

  return {
    ok: true,
    polarity: direction.polarity,
    strength,
    ...(impactGrade === undefined ? {} : { impactGrade }),
    ...(fact === undefined ? {} : { fact }),
    factState,
    ...(mainstream === undefined ? {} : { mainstream }),
    ...(audience === undefined ? {} : { audience }),
    ...(audienceRaw === undefined ? {} : { audienceRaw }),
    audienceState,
    ...(audienceKeptWhole === undefined ? {} : { audienceKeptWhole }),
    audienceFollowUp,
    deepRead,
    ...(deepReadReason === undefined ? {} : { deepReadReason }),
    ...(strengthReason === undefined ? {} : { strengthReason }),
    ...(reason === undefined ? {} : { reason }),
    reasonState,
    ...(titleZh === undefined ? {} : { titleZh }),
    titleTranslationState,
    scoredLanguage: input.language,
    entities: entitiesOf(direction.entities),
    eventKind: direction.eventKind,
    calls,
    durations,
    promptTokens,
    truncated,
    estimatedInputTokens: estimated,
    maxTokens
  }
}
