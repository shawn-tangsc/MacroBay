import type { AppLanguage } from '@platform/settings/schema/appSettings'

import {
  NEWS_SENTIMENT_EVENT_KINDS,
  type NewsSentimentEntity,
  type NewsSentimentEventKind,
  type NewsSentimentJudgment,
  type NewsSentimentModelFailureCode,
  type NewsSentimentReasonState,
  type NewsSentimentTitleTranslationState
} from '../schema/newsSentiment'
import { isUsableChineseTitle } from './newsTitleLanguage'
import { NEWS_SENTIMENT_STRENGTH_RULES, STRENGTH_SYSTEM } from './newsSentimentStrengthPrompt'
import {
  DIRECTION_SYSTEM,
  NEWS_SENTIMENT_EVENT_KIND_CRITERIA
} from './newsSentimentDirectionPrompt'
import { entitiesOf, parseConclusionAnswer, parseDirectionAnswer } from './newsSentimentDirectionParsers'

export { entitiesOf, parseConclusionAnswer, parseDirectionAnswer } from './newsSentimentDirectionParsers'

export { DIRECTION_SYSTEM, NEWS_SENTIMENT_EVENT_KIND_CRITERIA } from './newsSentimentDirectionPrompt'

export { NEWS_SENTIMENT_STRENGTH_RULES, STRENGTH_SYSTEM } from './newsSentimentStrengthPrompt'
import { FACTS_SYSTEM, FIELD_FACTS_MAX_CHARS, parseFactsAnswer } from './newsSentimentFactsExtraction'

export { FACTS_SYSTEM, FIELD_FACTS_MAX_CHARS, parseFactsAnswer } from './newsSentimentFactsExtraction'

/**
 * 本地小模型的**逐字段短问**（用户 2026-12-08：不让模型拼 JSON，代码自己拼）。
 *
 * 四问，各只要极短答案（**翻译放最后**：判断在前、展示在后）：
 * 1. `方向 | 实体,实体 | 事件类`（带标题 + 正文前 6000 字）；
 * 2. 强度 1–5 的一个数字（只带标题 + 方向 + 正文前 1500 字，强度不需要全文）；
 * 3. 判定理由一句话（只带标题 + 方向 + 强度 + 正文前 1500 字；语言跟界面语言走）；
 * 4. 中文标题（只带标题，不带正文）——**英文界面整问跳过**（记录标 `not-needed`），不白花一次调用。
 *
 * 每问最多 2 次（第一次不合规 → 更严格的「只回一个词/数字」再问一次）。失败语义（用户 2026-12-08）：
 * 方向/强度两次都无效 → 整条未评分；理由两次都无效 → 极性/强度照写、记 `failed:<code>`；
 * 标题两次都无效 → 判定照写、标题回落原文。
 *
 * **token 分寸**（用户本机千问上下文 46k）：
 * - 单次输入 ≤ 8000 token 估算，超了先减正文；
 * - 单条四问合计 ≤ 24000 token 估算，超了减正文、不减问数；
 * - 每问输出 max_tokens 32–100；估算按字符数 /2（6000 字 ≈ 3000 token，留足余量）。
 */

export type FieldQuestion = 'facts' | 'direction' | 'strength' | 'reason' | 'title' | 'audience'

/** 语言只认通用设置里那个界面语言（`getAppLanguage()`），这里只是它的类型别名，不另立来源。 */
export type FieldScoringLanguage = AppLanguage

/**
 * 失败码是**闭集**（`NEWS_SENTIMENT_MODEL_FAILURE_CODES`）：平台错误码/HTTP 失败/答案解析不出，
 * 都归到那几个名字上，落库的状态字段里不出现自由文本（用户 2026-11-11）。
 */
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
/** 标题翻译的结局：英文界面是 `not-needed`——不是失败，也不是「没有」。 */
export type FieldTitleTranslationState = NewsSentimentTitleTranslationState

export type FieldQuestionMessage = Readonly<{ role: 'system' | 'user'; content: string }>

export type FieldCallResult =
  | Readonly<{ ok: true; text: string; durationMs: number; promptTokens?: number }>
  | Readonly<{ ok: false; errorCode: string; durationMs: number }>

export type FieldCall = (
  field: FieldQuestion,
  messages: readonly FieldQuestionMessage[],
  attempt: number,
  maxTokens: number
) => Promise<FieldCallResult>

export type FieldScoringResult =
  | Readonly<{
    ok: true
    polarity: NewsSentimentJudgment['polarity']
    strength: number
    /**
     * 事实段（只摘录、不判断）：`text` 是中文事实描述，`quotes.verified` 表示这句话在正文里找得到。
     * 没找到的引句照样带着、由下游带注显示——内容判断不许卡输出。
     */
    fact?: Readonly<{ text: string; quotes: readonly Readonly<{ text: string; verified: boolean }>[] }>
    factState: FieldFactState
    /** 受众标签（开放文本，≤12 字）：问不到就不落，不判失败。 */
    audience?: string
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
export const FIELD_REASON_MAX_CHARS = 120

/** 单次/单条预算（token 估算，字符数 /2）。 */
export const FIELD_TOKEN_BUDGET = Object.freeze({
  perCall: 8000,
  perItem: 30000,
  /**
   * 正文按问截断：事实问 4000 字（摘要不需要全文尾部），方向 6000 字，强度/理由只看开头，
   * 标题不带正文。
   */
  factsBodyChars: 4000,
  /** 受众问只看标题与开头几句。 */
  audienceBodyChars: 600,
  directionBodyChars: 6000,
  strengthBodyChars: 1500,
  reasonBodyChars: 1500,
  maxTokens: Object.freeze({ facts: 200, direction: 64, strength: 32, reason: 80, title: 100, audience: 24 } as const)
})

/**
 * token 估算：**中英文分系数**（用户 2026-12-09）。
 *
 * 英文约 2 字符/token；中文按 1 字/token（同样字数约英文的 2 倍）。真实值以服务端 usage 为准，这里只做预算。
 */
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF\u3040-\u30FF]/

export function estimatedTokens(text: string): number {
  let cjk = 0
  let other = 0
  for (const char of text) {
    if (CJK_RE.test(char)) cjk += 1
    else other += 1
  }
  return Math.ceil(cjk * 1 + other * 0.5)
}

/** 真实回复尾部常带模板符（`<|im_end|>` 等）：解析前剥掉，不许指望模型自己不出。 */
export function stripTemplateTokens(text: string): string {
  return text.replace(/<\|[^>]*\|>/g, '').trim()
}

const TITLE_SYSTEM = [
  'Translate the title into Chinese. Answer with the translation ONLY, no quotes, no explanation.',
  'If the title is already Chinese, repeat it as is.'
].join(' ')

/**
 * 第 3 问的语言指令：中英各**一份常量**（Chief 2026-12-08：不许在四问里各写一遍）。
 * 中文界面必须中文理由、英文界面必须英文理由——语言跟通用设置的界面语言走。
 */
export const FIELD_REASON_INSTRUCTION: Readonly<Record<FieldScoringLanguage, string>> = Object.freeze({
  'zh-CN': '用一句中文写结论：以方向词开头（偏多/偏空/中性/混合），后面接最关键的那个事实。不超过 40 字，不写买卖建议，不重复标题。',
  'en-US': 'Write one conclusion: start with the direction word (bullish/bearish/neutral/mixed), then the single most important fact. At most 25 words, no trading advice, do not repeat the title.'
})

function reasonSystem(language: FieldScoringLanguage): string {
  return ['You score one crypto-market article.', FIELD_REASON_INSTRUCTION[language], 'Answer with that one sentence only, no markdown, no quotes.'].join(' ')
}

/** 受众问最长字数：超了截断（形状处理），不判失败；空则不落标签。 */
export const FIELD_AUDIENCE_MAX_CHARS = 12

/**
 * 受众问（用户 2026-12-09 最终口径）：**开放自由回答**，不穷举、不建词表、不做归一。
 * 模型自己说「谁最关心这条」，代码只去空白/引号、超 12 字截断；空就不落标签。
 */
const AUDIENCE_SYSTEM = [
  '用一句不超过 12 个字的中文，说清楚谁会最关心这条内容（例如「做 ETH 合约的短线交易者」）。',
  '只回这一句，不要解释、不要引号。'
].join(' ')

type QuestionInput = Readonly<{
  title: string
  body: string
  sourceName: string
  language: FieldScoringLanguage
  directionLine?: string
  strength?: number
}>

function messagesOf(
  field: FieldQuestion,
  strict: boolean,
  input: QuestionInput,
  bodyChars: number
): FieldQuestionMessage[] {
  if (field === 'facts') {
    return [
      { role: 'system', content: FACTS_SYSTEM + (strict ? ' Reply with ONLY the two lines; copy the quotes character for character.' : '') },
      { role: 'user', content: `source: ${input.sourceName}\ntitle: ${input.title}\n\narticle:\n${input.body.slice(0, bodyChars)}` }
    ]
  }
  if (field === 'direction') {
    return [
      { role: 'system', content: DIRECTION_SYSTEM + (strict ? ' Reply with ONLY the one line; no other words.' : '') },
      { role: 'user', content: `source: ${input.sourceName}\ntitle: ${input.title}\n\narticle:\n${input.body.slice(0, bodyChars)}` }
    ]
  }
  if (field === 'strength') {
    return [
      { role: 'system', content: STRENGTH_SYSTEM + (strict ? ' Reply with ONLY the digit.' : '') },
      { role: 'user', content: `title: ${input.title}\ndirection: ${input.directionLine ?? ''}\n\narticle:\n${input.body.slice(0, bodyChars)}` }
    ]
  }
  if (field === 'reason') {
    return [
      { role: 'system', content: reasonSystem(input.language) + (strict ? ' Reply with one plain sentence; no other words.' : '') },
      {
        role: 'user',
        content: `title: ${input.title}\ndirection: ${input.directionLine ?? ''}\nstrength: ${input.strength ?? ''}\n\narticle:\n${input.body.slice(0, bodyChars)}`
      }
    ]
  }
  if (field === 'audience') {
    return [
      { role: 'system', content: AUDIENCE_SYSTEM },
      {
        role: 'user',
        content: `title: ${input.title}\ndirection: ${input.directionLine ?? ''}\n\narticle:\n${input.body.slice(0, bodyChars)}`
      }
    ]
  }
  return [
    { role: 'system', content: TITLE_SYSTEM + (strict ? ' Do not add quotes or commentary.' : '') },
    { role: 'user', content: input.title }
  ]
}


function tokensOf(messages: readonly FieldQuestionMessage[]): number {
  return messages.reduce((sum, message) => sum + estimatedTokens(message.content), 0)
}

/** 单问超预算：缩正文（标题问缩标题）直到 ≤ perCall；不减少问数。导出给用例钉步长。 */
export function fitMessages(
  field: FieldQuestion,
  strict: boolean,
  input: QuestionInput,
  bodyChars: number
): { messages: FieldQuestionMessage[]; estimated: number; truncatedChars: number } {
  let chars = bodyChars
  let title = input.title
  // 单问超 8k：**按 500 字步长递减正文**（用户 2026-12-09），不一次减到位，避免砍过头。
  for (let guard = 0; guard < 200; guard += 1) {
    const messages = messagesOf(field, strict, { ...input, title }, chars)
    const estimated = tokensOf(messages)
    if (estimated <= FIELD_TOKEN_BUDGET.perCall) {
      return { messages, estimated, truncatedChars: Math.max(0, bodyChars - chars) }
    }
    if (chars > 0) chars = Math.max(0, chars - 500)
    else title = title.slice(0, Math.max(50, Math.floor(title.length * 0.7)))
  }
  const messages = messagesOf(field, strict, { ...input, title }, 0)
  return { messages, estimated: tokensOf(messages), truncatedChars: bodyChars }
}

/** 强度解析：只接受一个 1–5 的整数；「strong」或空都是无效。 */
export function parseStrengthAnswer(text: string): number | undefined {
  const clean = stripTemplateTokens(text)
  if (!/^[1-5]$/.test(clean)) return undefined
  return Number(clean)
}

/** 译文解析：去引号/空白；空即无效（重试）。 */
export function parseTitleAnswer(text: string): string | undefined {
  const cleaned = stripTemplateTokens(text).replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()
  return cleaned.length === 0 ? undefined : cleaned
}

/**
 * 受众解析：只做形状——去引号/空白、折叠换行、超 12 字截断；空即「没有标签」（不判失败）。
 * **不做**同义词归一或词表匹配：模型说什么就是什么。
 */
export function parseAudienceAnswer(text: string): string | undefined {
  const cleaned = stripTemplateTokens(text)
    .replace(/^["“”'‘’]+|["“”'‘’]+$/g, '')
    .replace(/\s+/g, '')
    .trim()
  if (cleaned.length === 0) return undefined
  return cleaned.slice(0, FIELD_AUDIENCE_MAX_CHARS)
}

/** 理由解析：去引号/空白；空即无效（重试）；超过 120 字截断，不因此判无效。 */
export function parseReasonAnswer(text: string): string | undefined {
  const cleaned = stripTemplateTokens(text).replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()
  if (cleaned.length === 0) return undefined
  return cleaned.slice(0, FIELD_REASON_MAX_CHARS)
}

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
  const estimated: Record<FieldQuestion, number> = { facts: 0, direction: 0, strength: 0, reason: 0, title: 0, audience: 0 }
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
  let strengthBody: number = FIELD_TOKEN_BUDGET.strengthBodyChars
  let reasonBody: number = FIELD_TOKEN_BUDGET.reasonBodyChars
  let audienceBody: number = FIELD_TOKEN_BUDGET.audienceBodyChars
  let title = input.title
  const total = (): number =>
    estimated.facts + estimated.direction + estimated.strength + estimated.reason + estimated.title + estimated.audience
  for (let guard = 0; guard < 120; guard += 1) {
    estimated.facts = fitMessages('facts', false, { ...input, title }, factsBody).estimated
    estimated.direction = fitMessages('direction', false, { ...input, title }, directionBody).estimated
    estimated.strength = fitMessages('strength', false, { ...input, title, directionLine }, strengthBody).estimated
    estimated.reason = fitMessages('reason', false, { ...input, title, directionLine }, reasonBody).estimated
    estimated.title = asksChineseTitle ? fitMessages('title', false, { ...input, title }, 0).estimated : 0
    estimated.audience = fitMessages('audience', false, { ...input, title, directionLine }, audienceBody).estimated
    if (total() <= FIELD_TOKEN_BUDGET.perItem) break
    if (strengthBody > 0) strengthBody = Math.max(0, strengthBody - 300)
    else if (reasonBody > 0) reasonBody = Math.max(0, reasonBody - 300)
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
    const built = fitMessages('facts', false, { ...input, title }, factsBody)
    estimated.facts = built.estimated
    const result = await input.call('facts', built.messages, 0, maxTokens.facts)
    noteCall('facts', result, built.truncatedChars)
    durations.push(result.durationMs)
    factsError = result.ok ? 'model-invalid-output' : fieldFailureCode(result.errorCode)
    fact = result.ok ? parseFactsAnswer(result.text, input.body) : undefined
  }
  const factState: FieldFactState = fact === undefined ? `failed:${factsError ?? 'model-invalid-output'}` : 'done'

  for (let attempt = 0; attempt < 2; attempt += 1) {
    calls += 1
    const built = fitMessages('direction', attempt > 0, { ...input, title }, directionBody)
    estimated.direction = built.estimated
    const result = await input.call('direction', built.messages, attempt, maxTokens.direction)
    noteCall('direction', result, built.truncatedChars)
    durations.push(result.durationMs)
    direction = result.ok ? parseDirectionAnswer(result.text) : undefined
    if (direction) break
  }
  if (!direction) {
    return { ok: false, code: 'field-invalid:direction', calls, durations, promptTokens, truncated, estimatedInputTokens: estimated, maxTokens }
  }
  directionLine = `${direction.polarity} | ${direction.entities.join(',')} | ${direction.eventKind}`

  let strength: number | undefined
  for (let attempt = 0; attempt < 2; attempt += 1) {
    calls += 1
    const built = fitMessages('strength', attempt > 0, { ...input, title, directionLine }, strengthBody)
    estimated.strength = built.estimated
    const result = await input.call('strength', built.messages, attempt, maxTokens.strength)
    noteCall('strength', result, built.truncatedChars)
    durations.push(result.durationMs)
    strength = result.ok ? parseStrengthAnswer(result.text) : undefined
    if (strength !== undefined) break
  }
  if (strength === undefined) {
    return { ok: false, code: 'field-invalid:strength', calls, durations, promptTokens, truncated, estimatedInputTokens: estimated, maxTokens }
  }

  // 理由是「解释」不是「判定」：两次都问不到，极性/强度照样落库，只把这一次的失败记成具名状态。
  let reason: string | undefined
  let reasonError: NewsSentimentModelFailureCode | undefined
  for (let attempt = 0; attempt < 2; attempt += 1) {
    calls += 1
    const built = fitMessages('reason', attempt > 0, { ...input, title, directionLine, strength }, reasonBody)
    estimated.reason = built.estimated
    const result = await input.call('reason', built.messages, attempt, maxTokens.reason)
    noteCall('reason', result, built.truncatedChars)
    durations.push(result.durationMs)
    reasonError = result.ok ? 'model-invalid-output' : fieldFailureCode(result.errorCode)
    reason = result.ok
      ? parseConclusionAnswer(result.text, direction.polarity, input.language, stripTemplateTokens, FIELD_REASON_MAX_CHARS)
      : undefined
    if (reason !== undefined) break
  }
  const reasonState: FieldReasonState = reason === undefined ? `failed:${reasonError ?? 'model-invalid-output'}` : 'done'

  // 标题是可选字段（英文界面整问跳过）：问不到不把整条判成未评分；超 90 字/超原题 2 倍按无译文丢弃。
  let titleZh: string | undefined
  let titleError: NewsSentimentModelFailureCode | 'title-too-long' | undefined
  let titleTranslationState: FieldTitleTranslationState = 'not-needed'
  if (asksChineseTitle) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      calls += 1
      const built = fitMessages('title', attempt > 0, { ...input, title }, 0)
      estimated.title = built.estimated
      const result = await input.call('title', built.messages, attempt, maxTokens.title)
      noteCall('title', result, built.truncatedChars)
      durations.push(result.durationMs)
      titleError = result.ok ? 'model-invalid-output' : fieldFailureCode(result.errorCode)
      titleZh = result.ok ? parseTitleAnswer(result.text) : undefined
      if (titleZh !== undefined) break
    }
    if (titleZh !== undefined && !isUsableChineseTitle(title, titleZh)) {
      titleZh = undefined
      titleError = 'title-too-long'
    }
    titleTranslationState = titleZh === undefined ? `failed:${titleError ?? 'model-invalid-output'}` : 'done'
  }

  // audience question (single call): no tag when unreadable, never a failure.
  let audience: string | undefined
  {
    calls += 1
    const built = fitMessages('audience', false, { ...input, title, directionLine }, audienceBody)
    estimated.audience = built.estimated
    const result = await input.call('audience', built.messages, 0, maxTokens.audience)
    noteCall('audience', result, built.truncatedChars)
    durations.push(result.durationMs)
    audience = result.ok ? parseAudienceAnswer(result.text) : undefined
  }

  return {
    ok: true,
    polarity: direction.polarity,
    strength,
    ...(fact === undefined ? {} : { fact }),
    factState,
    ...(audience === undefined ? {} : { audience }),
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
