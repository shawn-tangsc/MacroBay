import type { NewsScoringLanguage } from '../contracts/newsScoringLanguage'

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
export const CONCLUSION_PREFIX: Readonly<Record<NewsScoringLanguage, Readonly<Record<NewsSentimentJudgment['polarity'], string>>>> = {
  'zh-CN': { bullish: '偏多', bearish: '偏空', neutral: '中性', mixed: '混合' },
  'en-US': { bullish: 'bullish', bearish: 'bearish', neutral: 'neutral', mixed: 'mixed' }
}

/**
 * 结论解析：一句结论，形状统一成 `方向：<事实>`（全角冒号）。
 *
 * 模型有时写 `偏空，AI 融资审查加剧`、有时写 `偏空 | …`、有时只写事实不给方向词。
 * 这里把方向词与它后面那串分隔符一起剥掉、再按同一形状拼回去——**只统一形状，不改原文内容**
 * （Chief 2026-12-09：分隔符混着三种，读者看着像是三种不同的东西）。
 */
export function parseConclusionAnswer(
  text: string,
  polarity: NewsSentimentJudgment['polarity'],
  language: NewsScoringLanguage,
  stripTemplateTokens: (text: string) => string,
  maxChars: number
): string | undefined {
  const cleaned = stripTemplateTokens(text).replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()
  if (cleaned.length === 0) return undefined
  const words = Object.values(CONCLUSION_PREFIX[language])
  const flat = cleaned.replace(/\s+/g, '').toLowerCase()
  const matched = words.find((word) => flat.startsWith(word.toLowerCase()))
  // 方向词后面常跟分隔符（：、，、|、——、空格）：一并剥掉，正文单独取出来重新拼。
  const body = matched === undefined
    ? cleaned
    : cleaned.slice(matched.length).replace(/^[\s:：,，|｜/、—\-–]+/, '')
  const separator = language === 'zh-CN' ? '：' : ': '
  const head = CONCLUSION_PREFIX[language][polarity]
  const sentence = body.length === 0 ? head : `${head}${separator}${body}`
  return sentence.slice(0, maxChars)
}
