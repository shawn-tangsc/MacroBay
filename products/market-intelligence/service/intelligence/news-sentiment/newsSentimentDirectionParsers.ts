import {
  NEWS_SENTIMENT_EVENT_KINDS,
  type NewsSentimentEntity,
  type NewsSentimentEventKind,
  type NewsSentimentJudgment
} from '../schema/newsSentiment'

/**
 * 方向/实体/事件类的解析。
 *
 * 从 `newsSentimentFieldScoring.ts` 拆出来的理由不是行数（那个文件贴着 500 行门禁），
 * 是职责：这一份只回答「模型那句话怎么读成闭集字段」，问法与预算在别处。
 */

export const DIRECTIONS: readonly NewsSentimentJudgment['polarity'][] = ['bullish', 'bearish', 'neutral', 'mixed']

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
  // 第三段**整段缺失**（模型只回了两段）= 这一次没答完，按无效处理；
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

/** 实体名 → 现有归并判据要的实体形状：币种记 asset，其余记 org（person/org/bill 同一类条件）。 */
export function entitiesOf(names: readonly string[]): readonly NewsSentimentEntity[] {
  return names.map((name) => ({
    name,
    kind: /^(btc|eth|bitcoin|ethereum)$/i.test(name) ? 'asset' : 'org'
  }))
}

/** 结论词表（方向 → 结论句开头）：只用来补齐形状，不用来判内容。 */
export const CONCLUSION_PREFIX: Readonly<Record<'zh-CN' | 'en-US', Readonly<Record<NewsSentimentJudgment['polarity'], string>>>> = {
  'zh-CN': { bullish: '偏多', bearish: '偏空', neutral: '中性', mixed: '混合' },
  'en-US': { bullish: 'bullish', bearish: 'bearish', neutral: 'neutral', mixed: 'mixed' }
}

/**
 * 结论解析：一句结论，形状要求「方向词开头」。
 * 模型没写方向词时由**代码补上**（拼接不算卡输出）；空即无效。
 */
export function parseConclusionAnswer(
  text: string,
  polarity: NewsSentimentJudgment['polarity'],
  language: 'zh-CN' | 'en-US',
  stripTemplateTokens: (text: string) => string,
  maxChars: number
): string | undefined {
  const cleaned = stripTemplateTokens(text).replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()
  if (cleaned.length === 0) return undefined
  const words = Object.values(CONCLUSION_PREFIX[language])
  const flat = cleaned.replace(/\s+/g, '').toLowerCase()
  const startsWithDirection = words.some((word) => flat.startsWith(word.toLowerCase()))
  const separator = language === 'zh-CN' ? '：' : ': '
  const sentence = startsWithDirection ? cleaned : `${CONCLUSION_PREFIX[language][polarity]}${separator}${cleaned}`
  return sentence.slice(0, maxChars)
}
