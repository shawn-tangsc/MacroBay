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
import { NEWS_SENTIMENT_STRENGTH_SCALE } from './newsSentimentModel'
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

export type FieldQuestion = 'facts' | 'direction' | 'strength' | 'reason' | 'title'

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
  | Readonly<{ ok: true; text: string; durationMs: number }>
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
    /** 事实段（只摘录、不判断）：`text` 是中文事实描述，`quotes` 是正文原样子串。 */
    fact?: Readonly<{ text: string; quotes: readonly string[] }>
    factState: FieldFactState
    /** 判定理由一句话；问不到就缺席（记 `reasonState`），不许编。 */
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
    estimatedInputTokens: Readonly<Record<FieldQuestion, number>>
    maxTokens: Readonly<Record<FieldQuestion, number>>
  }>
  | Readonly<{
    ok: false
    code: 'field-invalid:direction' | 'field-invalid:strength'
    calls: number
    durations: readonly number[]
    estimatedInputTokens: Readonly<Record<FieldQuestion, number>>
    maxTokens: Readonly<Record<FieldQuestion, number>>
  }>

const DIRECTIONS: readonly NewsSentimentJudgment['polarity'][] = ['bullish', 'bearish', 'neutral', 'mixed']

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
  directionBodyChars: 6000,
  strengthBodyChars: 1500,
  reasonBodyChars: 1500,
  maxTokens: Object.freeze({ facts: 200, direction: 64, strength: 32, reason: 80, title: 100 } as const)
})

export function estimatedTokens(text: string): number {
  return Math.ceil(text.length / 2)
}

/** 真实回复尾部常带模板符（`<|im_end|>` 等）：解析前剥掉，不许指望模型自己不出。 */
export function stripTemplateTokens(text: string): string {
  return text.replace(/<\|[^>]*\|>/g, '').trim()
}

/**
 * 事件类的判据（2026-12-08 实测校准）：只给 11 个名字，小模型只认得出最典型的词，
 * 宏观类一律落 `other`——国债拍卖那条剥完模板符之后仍然是 `other`。每类补半句「什么时候算它」，
 * 判据仍写在这一个提示词里（不拆问：拆了调用次数与耗时都翻倍）。
 */
export const NEWS_SENTIMENT_EVENT_KIND_CRITERIA: Readonly<Record<NewsSentimentEventKind, string>> = Object.freeze({
  exploit: 'a hack, breach or stolen funds',
  halt: 'trading or withdrawals suspended or resumed',
  listing: 'an exchange adds a coin or pair',
  delisting: 'an exchange removes a coin or pair',
  'etf-approval': 'a fund or ETF approved, rejected or launched',
  enforcement: 'a regulator fines, charges or bans someone',
  'macro-release': 'a central bank, treasury or statistics office RELEASES a number or decision — rate decisions, treasury auctions, CPI, GDP, payrolls; if the item reports such a release, choose this even when policy is also mentioned',
  policy: 'a law, rule or government policy is decided or proposed; never a data release',
  'market-move': 'a price or flow move is the news itself',
  corporate: 'a company acts: earnings, funding, layoffs, treasury purchase',
  other: 'nothing above fits'
})

const DIRECTION_SYSTEM = [
  'You score one crypto-market article. Answer with exactly ONE line:',
  'direction | entities | eventKind',
  'direction is one of: bullish, bearish, neutral, mixed.',
  'entities are 0-3 coin or institution names that appear in the article, comma separated; leave empty when none.',
  'eventKind is ONE of the following; pick the first whose description fits, and use "other" only when none does:',
  ...NEWS_SENTIMENT_EVENT_KINDS.map((kind) => `${kind} = ${NEWS_SENTIMENT_EVENT_KIND_CRITERIA[kind]}`),
  'Example: bearish | BTC,ETF | exploit',
  'No explanation, no markdown.'
].join(' ')

/**
 * 强度标尺的判档规则（与旧链同一套说法，写一次、两处引用）。
 *
 * 2026-12-09 事故：`31f52a881` 的提交说明写「field 的 STRENGTH_SYSTEM 与旧链标尺同步」，
 * 实际只改了 `parseStrengthAnswer`，提示词仍是旧的按范围写的版本（`4 = BTC/ETH flows or a major venue risk`）。
 * 币圈新闻条条沾 BTC/ETH → 全落 4，高强度占比从 8%／14% 跳到 28%（1806 条里 507 条）。
 */
export const NEWS_SENTIMENT_STRENGTH_RULES = Object.freeze({
  between: 'When a case sits between two levels, take the LOWER one.',
  highNeedsAsset: 'Writing 4 or 5 requires naming the affected mainstream asset (BTC/ETH or a major exchange); if you cannot name one, drop to 3.',
  examples: 'Real examples from our feed (anchors only): 1 = "OKX to Perform Scheduled Maintenance on the RFQ System"; 2 = "A small DeFi token announces a rebrand"; 3 = "A bank completes a tokenised deposit pilot"; 4 = "A spot ETH ETF sees record outflows"; 5 = "A major jurisdiction bans crypto trading".'
})

/**
 * 强度问的提示词：标尺**逐条抄 `NEWS_SENTIMENT_STRENGTH_SCALE`**（旧链同一份数组），
 * 三条判档规则也来自上面那个常量。这里不许再写第二份标尺文本——上一笔就是写了两份、只改一份。
 */
export const STRENGTH_SYSTEM = [
  'You score one crypto-market article. Answer with ONLY one integer from 1 to 5.',
  'The scale is anchored on what the reader would have to do; copy these definitions verbatim:',
  ...NEWS_SENTIMENT_STRENGTH_SCALE.map((entry) => `${entry.level} = ${entry.definition}`),
  NEWS_SENTIMENT_STRENGTH_RULES.between,
  NEWS_SENTIMENT_STRENGTH_RULES.highNeedsAsset,
  NEWS_SENTIMENT_STRENGTH_RULES.examples,
  'No words, no explanation.'
].join(' ')

const TITLE_SYSTEM = [
  'Translate the title into Chinese. Answer with the translation ONLY, no quotes, no explanation.',
  'If the title is already Chinese, repeat it as is.'
].join(' ')

/**
 * 第 3 问的语言指令：中英各**一份常量**（Chief 2026-12-08：不许在四问里各写一遍）。
 * 中文界面必须中文理由、英文界面必须英文理由——语言跟通用设置的界面语言走。
 */
export const FIELD_REASON_INSTRUCTION: Readonly<Record<FieldScoringLanguage, string>> = Object.freeze({
  'zh-CN': '用一句中文写出这个判定的理由：为什么是这个方向、这个强度，指到文章里的事实。不超过 60 字，不写买卖建议，不重复标题。',
  'en-US': 'In one English sentence, state why this article gets this direction and strength, pointing at the facts in it. At most 25 words, no trading advice, do not repeat the title.'
})

function reasonSystem(language: FieldScoringLanguage): string {
  return ['You score one crypto-market article.', FIELD_REASON_INSTRUCTION[language], 'Answer with that one sentence only, no markdown, no quotes.'].join(' ')
}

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
  return [
    { role: 'system', content: TITLE_SYSTEM + (strict ? ' Do not add quotes or commentary.' : '') },
    { role: 'user', content: input.title }
  ]
}

function tokensOf(messages: readonly FieldQuestionMessage[]): number {
  return messages.reduce((sum, message) => sum + estimatedTokens(message.content), 0)
}

/** 单问超预算：缩正文（标题问缩标题）直到 ≤ perCall；不减少问数。 */
function fitMessages(
  field: FieldQuestion,
  strict: boolean,
  input: QuestionInput,
  bodyChars: number
): { messages: FieldQuestionMessage[]; estimated: number } {
  let chars = bodyChars
  let title = input.title
  for (let guard = 0; guard < 30; guard += 1) {
    const messages = messagesOf(field, strict, { ...input, title }, chars)
    const estimated = tokensOf(messages)
    if (estimated <= FIELD_TOKEN_BUDGET.perCall) return { messages, estimated }
    const excessChars = (estimated - FIELD_TOKEN_BUDGET.perCall) * 2
    if (chars > 0) chars = Math.max(0, chars - excessChars)
    else {
      // 正文已减到 0 仍超预算：只能缩标题（极少见），仍保留这一问。
      title = title.slice(0, Math.max(50, title.length - excessChars))
    }
  }
  const messages = messagesOf(field, strict, { ...input, title }, 0)
  return { messages, estimated: tokensOf(messages) }
}

/** 第 1 问的解析：闭集方向 + 实体（≤3）+ 事件类（闭集外归 other）。 */
export function parseDirectionAnswer(text: string): Readonly<{
  polarity: NewsSentimentJudgment['polarity']
  entities: readonly string[]
  eventKind: NewsSentimentEventKind
}> | undefined {
  const segments = text.split('|')
  const head = (segments[0] ?? '').toLowerCase()
  const found = DIRECTIONS.filter((direction) => new RegExp(`\\b${direction}\\b`).test(head))
  if (found.length !== 1) return undefined
  const polarity = found[0]!
  const names = (segments[1] ?? '')
    .split(/[,，]/)
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
    .slice(0, 3)
  // 第三段**整段缺失**（模型只回了两段）= 这一次没答完，按无效处理、交给那一次重试；
  // 而「答了但不在闭集里」（例如模板符没被剥掉的 `delisting<|im_end|>`）沿用既有口径降级成 other，
  // 不在这里判整条无效——那是平台剥除那一层的事，用例已经钉住它。
  const third = segments[2]
  if (third === undefined || third.trim().length === 0) return undefined
  const rawKind = third.trim().toLowerCase()
  const eventKind = (NEWS_SENTIMENT_EVENT_KINDS as readonly string[]).includes(rawKind)
    ? rawKind as NewsSentimentEventKind
    : 'other'
  return { polarity, entities: names, eventKind }
}

/** 强度解析：只接受一个 1–5 的整数；「strong」或空都是无效。 */
export function parseStrengthAnswer(text: string): number | undefined {
  // 只接受「一个 1–5 的整数」本身：strong / 4/5 / 4分 都算无效，走一次重试。
  const clean = stripTemplateTokens(text)
  if (!/^[1-5]$/.test(clean)) return undefined
  return Number(clean)
}

/** 译文解析：去引号/空白；空即无效（重试）。 */
export function parseTitleAnswer(text: string): string | undefined {
  const cleaned = stripTemplateTokens(text).replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()
  return cleaned.length === 0 ? undefined : cleaned
}

/** 理由解析：去引号/空白；空即无效（重试）；超过 120 字截断，不因此判无效。 */
export function parseReasonAnswer(text: string): string | undefined {
  const cleaned = stripTemplateTokens(text).replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()
  if (cleaned.length === 0) return undefined
  return cleaned.slice(0, FIELD_REASON_MAX_CHARS)
}

/** 实体名 → 现有归并判据要的实体形状：币种记 asset，其余记 org（person/org/bill 同一类条件）。 */
export function entitiesOf(names: readonly string[]): readonly NewsSentimentEntity[] {
  return names.map((name) => ({
    name,
    kind: /^(btc|eth|bitcoin|ethereum)$/i.test(name) ? 'asset' : 'org'
  }))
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
  const estimated: Record<FieldQuestion, number> = { facts: 0, direction: 0, strength: 0, reason: 0, title: 0 }
  const maxTokens: Record<FieldQuestion, number> = { ...FIELD_TOKEN_BUDGET.maxTokens }
  let calls = 0
  let direction: ReturnType<typeof parseDirectionAnswer>
  let directionLine: string | undefined

  // 合计预算：先按单问预算拼；合计超 30000 就按比例减正文（强度先让位、再理由、再方向），问数不变。
  let factsBody: number = FIELD_TOKEN_BUDGET.factsBodyChars
  let directionBody: number = FIELD_TOKEN_BUDGET.directionBodyChars
  let strengthBody: number = FIELD_TOKEN_BUDGET.strengthBodyChars
  let reasonBody: number = FIELD_TOKEN_BUDGET.reasonBodyChars
  let title = input.title
  const total = (): number =>
    estimated.facts + estimated.direction + estimated.strength + estimated.reason + estimated.title
  for (let guard = 0; guard < 120; guard += 1) {
    estimated.facts = fitMessages('facts', false, { ...input, title }, factsBody).estimated
    estimated.direction = fitMessages('direction', false, { ...input, title }, directionBody).estimated
    estimated.strength = fitMessages('strength', false, { ...input, title, directionLine }, strengthBody).estimated
    estimated.reason = fitMessages('reason', false, { ...input, title, directionLine }, reasonBody).estimated
    estimated.title = asksChineseTitle ? fitMessages('title', false, { ...input, title }, 0).estimated : 0
    if (total() <= FIELD_TOKEN_BUDGET.perItem) break
    if (strengthBody > 0) strengthBody = Math.max(0, strengthBody - 300)
    else if (reasonBody > 0) reasonBody = Math.max(0, reasonBody - 300)
    else if (directionBody > 0) directionBody = Math.max(0, directionBody - 300)
    else if (factsBody > 0) factsBody = Math.max(0, factsBody - 300)
    else title = title.slice(0, Math.max(50, Math.floor(title.length * 0.7)))
  }

  // 第 0 问：事实摘取。两次都无效 → 事实段缺席（下游回退读原文），**不把整条判成未评分**。
  let fact: Readonly<{ text: string; quotes: readonly string[] }> | undefined
  let factsError: NewsSentimentModelFailureCode | undefined
  for (let attempt = 0; attempt < 2; attempt += 1) {
    calls += 1
    const built = fitMessages('facts', attempt > 0, { ...input, title }, factsBody)
    estimated.facts = built.estimated
    const result = await input.call('facts', built.messages, attempt, maxTokens.facts)
    durations.push(result.durationMs)
    factsError = result.ok ? 'model-invalid-output' : fieldFailureCode(result.errorCode)
    fact = result.ok ? parseFactsAnswer(result.text, input.body) : undefined
    if (fact !== undefined) break
  }
  const factState: FieldFactState = fact === undefined ? `failed:${factsError ?? 'model-invalid-output'}` : 'done'

  for (let attempt = 0; attempt < 2; attempt += 1) {
    calls += 1
    const built = fitMessages('direction', attempt > 0, { ...input, title }, directionBody)
    estimated.direction = built.estimated
    const result = await input.call('direction', built.messages, attempt, maxTokens.direction)
    durations.push(result.durationMs)
    direction = result.ok ? parseDirectionAnswer(result.text) : undefined
    if (direction) break
  }
  if (!direction) return { ok: false, code: 'field-invalid:direction', calls, durations, estimatedInputTokens: estimated, maxTokens }
  directionLine = `${direction.polarity} | ${direction.entities.join(',')} | ${direction.eventKind}`

  let strength: number | undefined
  for (let attempt = 0; attempt < 2; attempt += 1) {
    calls += 1
    const built = fitMessages('strength', attempt > 0, { ...input, title, directionLine }, strengthBody)
    estimated.strength = built.estimated
    const result = await input.call('strength', built.messages, attempt, maxTokens.strength)
    durations.push(result.durationMs)
    strength = result.ok ? parseStrengthAnswer(result.text) : undefined
    if (strength !== undefined) break
  }
  if (strength === undefined) return { ok: false, code: 'field-invalid:strength', calls, durations, estimatedInputTokens: estimated, maxTokens }

  // 理由是「解释」不是「判定」：两次都问不到，极性/强度照样落库，只把这一次的失败记成具名状态。
  let reason: string | undefined
  let reasonError: NewsSentimentModelFailureCode | undefined
  for (let attempt = 0; attempt < 2; attempt += 1) {
    calls += 1
    const built = fitMessages('reason', attempt > 0, { ...input, title, directionLine, strength }, reasonBody)
    estimated.reason = built.estimated
    const result = await input.call('reason', built.messages, attempt, maxTokens.reason)
    durations.push(result.durationMs)
    reasonError = result.ok ? 'model-invalid-output' : fieldFailureCode(result.errorCode)
    reason = result.ok ? parseReasonAnswer(result.text) : undefined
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

  return {
    ok: true,
    polarity: direction.polarity,
    strength,
    ...(fact === undefined ? {} : { fact }),
    factState,
    ...(reason === undefined ? {} : { reason }),
    reasonState,
    ...(titleZh === undefined ? {} : { titleZh }),
    titleTranslationState,
    scoredLanguage: input.language,
    entities: entitiesOf(direction.entities),
    eventKind: direction.eventKind,
    calls,
    durations,
    estimatedInputTokens: estimated,
    maxTokens
  }
}
