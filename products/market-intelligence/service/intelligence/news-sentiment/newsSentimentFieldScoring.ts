import {
  NEWS_SENTIMENT_EVENT_KINDS,
  type NewsSentimentEntity,
  type NewsSentimentEventKind,
  type NewsSentimentJudgment
} from '../schema/newsSentiment'
import { isUsableChineseTitle } from './newsTitleLanguage'

/**
 * 本地小模型的**逐字段短问**（用户 2026-12-08：不让模型拼 JSON，代码自己拼）。
 *
 * 三问，各只要极短答案：
 * 1. `方向 | 实体,实体 | 事件类`（带标题 + 正文前 6000 字）；
 * 2. 强度 1–5 的一个数字（只带标题 + 方向 + 正文前 1500 字，强度不需要全文）；
 * 3. 中文标题（只带标题，不带正文）。
 *
 * 每问最多 2 次（第一次不合规 → 更严格的「只回一个词/数字」再问一次）。极性/强度两次都无效
 * → 整条未评分（原因写明字段）；标题两次都空 → 无译文，不影响判定。
 *
 * **token 分寸**（用户本机千问上下文 46k）：
 * - 单次输入 ≤ 8000 token 估算，超了先减正文；
 * - 单条三问合计 ≤ 20000 token 估算，超了减正文、不减问数；
 * - 每问输出 max_tokens 32–100；估算按字符数 /2（6000 字 ≈ 3000 token，留足余量）。
 */

export type FieldQuestion = 'direction' | 'strength' | 'title'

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
    /** 没有译文/译文超限时缺席；不写「翻译失败」。 */
    titleZh?: string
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

/** 单次/单条预算（token 估算，字符数 /2）。 */
export const FIELD_TOKEN_BUDGET = Object.freeze({
  perCall: 8000,
  perItem: 20000,
  /** 正文按问截断：方向要全文尾部，强度只看开头，标题不带正文。 */
  directionBodyChars: 6000,
  strengthBodyChars: 1500,
  maxTokens: Object.freeze({ direction: 64, strength: 32, title: 100 } as const)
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

const STRENGTH_SYSTEM = [
  'You score one crypto-market article. Answer with ONLY one integer from 1 to 5.',
  '1 = unrelated to crypto, 2 = single coin/small project, 3 = one sector/asset class, 4 = BTC/ETH flows or a major venue risk, 5 = could change the trend.',
  'No words, no explanation.'
].join(' ')

const TITLE_SYSTEM = [
  'Translate the title into Chinese. Answer with the translation ONLY, no quotes, no explanation.',
  'If the title is already Chinese, repeat it as is.'
].join(' ')

function messagesOf(
  field: FieldQuestion,
  strict: boolean,
  input: { title: string; body: string; sourceName: string; directionLine?: string },
  bodyChars: number
): FieldQuestionMessage[] {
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
  input: { title: string; body: string; sourceName: string; directionLine?: string },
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
  const matches = [...text.matchAll(/(?<!\d)([1-5])(?!\d)/g)].map((match) => Number(match[1]))
  if (matches.length === 0) return undefined
  if (new Set(matches).size !== 1) return undefined
  return matches[0]
}

/** 译文解析：去引号/空白；空即无效（重试）。 */
export function parseTitleAnswer(text: string): string | undefined {
  const cleaned = stripTemplateTokens(text).replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()
  return cleaned.length === 0 ? undefined : cleaned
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
  call: FieldCall
}): Promise<FieldScoringResult> {
  const durations: number[] = []
  const estimated: Record<FieldQuestion, number> = { direction: 0, strength: 0, title: 0 }
  const maxTokens: Record<FieldQuestion, number> = { ...FIELD_TOKEN_BUDGET.maxTokens }
  let calls = 0
  let direction: ReturnType<typeof parseDirectionAnswer>
  let directionLine: string | undefined

  // 三问合计预算：先按单问预算拼；合计超 20000 就按比例减正文（方向/强度各缩），问数不变。
  let directionBody: number = FIELD_TOKEN_BUDGET.directionBodyChars
  let strengthBody: number = FIELD_TOKEN_BUDGET.strengthBodyChars
  let title = input.title
  const total = (): number => estimated.direction + estimated.strength + estimated.title
  // 三问合计预算：超了先减正文（强度先让位、再方向），正文为 0 仍超才缩标题；问数不变。
  for (let guard = 0; guard < 40; guard += 1) {
    estimated.direction = fitMessages('direction', false, { ...input, title }, directionBody).estimated
    estimated.strength = fitMessages('strength', false, { ...input, title, directionLine }, strengthBody).estimated
    estimated.title = fitMessages('title', false, { ...input, title }, 0).estimated
    if (total() <= FIELD_TOKEN_BUDGET.perItem) break
    if (strengthBody > 0) strengthBody = Math.max(0, strengthBody - 300)
    else if (directionBody > 0) directionBody = Math.max(0, directionBody - 300)
    else title = title.slice(0, Math.max(50, Math.floor(title.length * 0.8)))
  }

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

  // 标题是可选字段：两次都空就无译文，不把整条判成未评分；超 90 字/超原题 2 倍按无译文丢弃。
  let titleZh: string | undefined
  for (let attempt = 0; attempt < 2; attempt += 1) {
    calls += 1
    const built = fitMessages('title', attempt > 0, { ...input, title }, 0)
    estimated.title = built.estimated
    const result = await input.call('title', built.messages, attempt, maxTokens.title)
    durations.push(result.durationMs)
    titleZh = result.ok ? parseTitleAnswer(result.text) : undefined
    if (titleZh !== undefined) break
  }
  if (titleZh !== undefined && !isUsableChineseTitle(title, titleZh)) titleZh = undefined

  return {
    ok: true,
    polarity: direction.polarity,
    strength,
    ...(titleZh === undefined ? {} : { titleZh }),
    entities: entitiesOf(direction.entities),
    eventKind: direction.eventKind,
    calls,
    durations,
    estimatedInputTokens: estimated,
    maxTokens
  }
}
