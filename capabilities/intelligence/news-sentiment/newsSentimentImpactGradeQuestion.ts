/**
 * 量级那一问的**答案形状**（用户 2026-12-15 拍 B 方案：清单式）。
 *
 * 模型不再直接报 1–10，而是给四个可判小项各一个 0–3 整数 + 一句依据；
 * 总分与 1–10 由 `newsSentimentMagnitude.synthesizeMagnitudeOf` 一处算出来。
 *
 * 题面在 `newsSentimentMagnitudePrompt.ts`（含按事件类的参考锚点与真实例子）；
 * 这里只做**解析**：一行一个键、按 `|` 切依据；认不出的项留空，不猜、不拿默认值顶上。
 */
import type { NewsMagnitudeChecklist } from './newsSentimentMagnitude'
import { NEWS_SENTIMENT_EVENT_KINDS, type NewsSentimentEventKind } from '../schema/newsSentiment'

export type ParsedImpactGrade = Readonly<
  NewsMagnitudeChecklist & {
    systemic?: boolean
    sensitivity?: 'high' | 'medium' | 'low'
    /** 13 类事件类（S4 写回）：闭集外的值当没答，不猜；缺席就不进候选。 */
    eventKind?: NewsSentimentEventKind
    /** `eventKind` 那一行 `|` 之后的一句依据（原文哪句话让它归到这一类）。 */
    eventKindReason?: string
    /** 每项那句依据（键 `s1`–`s5`）；模型没写就不出现这一键。 */
    evidences?: Readonly<Partial<Record<'s1' | 's2' | 's3' | 's4' | 's5', string>>>
    /** 解出来的键数（日志用；不参与判失败）。 */
    segments: number
  }
>

/** 中文/英文写法都收：模型偶尔回 high/是，那也是答了。 */
const SENSITIVITY: Readonly<Record<string, 'high' | 'medium' | 'low'>> = Object.freeze({
  '高': 'high', high: 'high',
  '中': 'medium', medium: 'medium', '中性': 'medium',
  '低': 'low', low: 'low'
})

const ITEM_KEYS = ['s1', 's2', 's3', 's4', 's5'] as const
const EVENT_KINDS: ReadonlySet<string> = new Set<string>(NEWS_SENTIMENT_EVENT_KINDS)

/**
 * 解析六行答案。
 *
 * 容错只做形状：`S1=3` / `S1: 3` / `s1＝3` 都认；`|` 或 `｜` 之后的文字当依据收下。
 * 缺项、越界（不是 0–3 整数）→ 那一项留空；**不因为一项坏了丢掉其它项**。
 */
export function parseImpactGradeAnswer(text: string): ParsedImpactGrade {
  const cleaned = text.replace(/<\|[^>]*\|>/g, '').trim()
  const found: Partial<Record<(typeof ITEM_KEYS)[number], number>> = {}
  const evidences: Partial<Record<(typeof ITEM_KEYS)[number], string>> = {}
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0) continue
    const match = line.match(/^s?\s*([1-5])\s*[=:：]\s*(\d)(?![\d.])/i)
    if (match !== null) {
      const key = `s${match[1]}` as (typeof ITEM_KEYS)[number]
      const value = Number(match[2])
      if (Number.isInteger(value) && value >= 0 && value <= 3) found[key] = value
      const evidence = line.split(/[|｜]/).slice(1).join('|').trim()
      if (evidence.length > 0) evidences[key] = evidence.slice(0, 80)
      continue
    }
  }
  const systemicMatch = cleaned.match(/systemic\s*[=:：]\s*(是|否|yes|no|true|false)/i)
  const systemicRaw = systemicMatch?.[1]?.toLowerCase()
  const sensitivityMatch = cleaned.match(/sensitivity\s*[=:：]\s*(高|中|中性|低|high|medium|low)/i)
  const sensitivity = sensitivityMatch === null ? undefined : SENSITIVITY[sensitivityMatch[1]!.toLowerCase()]
  // `eventKind=` / `event_kind=` 那一行：值必须在 13 类闭集里（大小写与前后空白容错），
  // 闭集外或没写 = 这一项没答（不猜、不拿 other 顶）；`|` 之后的一句依据收下。
  let eventKind: NewsSentimentEventKind | undefined
  let eventKindReason: string | undefined
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0) continue
    const match = line.match(/^event[\s_-]?kind\s*[=:：]\s*([A-Za-z][A-Za-z-]*)/i)
    if (match === null) continue
    const value = match[1]!.toLowerCase()
    if (EVENT_KINDS.has(value)) eventKind = value as NewsSentimentEventKind
    const reason = line.split(/[|｜]/).slice(1).join('|').trim()
    if (reason.length > 0) eventKindReason = reason.slice(0, 80)
    break
  }
  const solved = ITEM_KEYS.filter((key) => found[key] !== undefined).length
  return {
    ...(found.s1 === undefined ? {} : { s1: found.s1 }),
    ...(found.s2 === undefined ? {} : { s2: found.s2 }),
    ...(found.s3 === undefined ? {} : { s3: found.s3 }),
    ...(found.s4 === undefined ? {} : { s4: found.s4 }),
    ...(found.s5 === undefined ? {} : { s5: found.s5 }),
    ...(systemicRaw === undefined ? {} : { systemic: systemicRaw === '是' || systemicRaw === 'yes' || systemicRaw === 'true' }),
    ...(sensitivity === undefined ? {} : { sensitivity }),
    ...(eventKind === undefined ? {} : { eventKind }),
    ...(eventKindReason === undefined ? {} : { eventKindReason }),
    ...(Object.keys(evidences).length === 0 ? {} : { evidences }),
    segments: solved + (systemicRaw === undefined ? 0 : 1) + (sensitivity === undefined ? 0 : 1)
      + (eventKind === undefined ? 0 : 1)
  }
}
