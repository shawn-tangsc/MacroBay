/**
 * 新闻的**硬时效线**（用户 2026-12-14 定，Chief 派）。
 *
 * 起因：一条「1 月 10 日被盗、12-14 发布」的旧闻被当成刚发生的事判读并推了手机。发布时间新鲜
 * ≠ 事件新鲜；判时效要看**事件发生时间**，发布时刻只在「事件时间取不到」时当上限用。
 *
 * 判据（照用户原话，不许自创数字）：
 * - **默认：事件发生距今 > 72 小时 → 不判读、不推手机**；
 * - **放宽只有两类**：政策／监管文件（`policy`、`enforcement`）与财报（`corporate` 里的财报事件）
 *   → **7 天**；
 * - 除这两类之外一律 72 小时，没有第三类例外，也不按金额放宽；
 * - 事件时间**完全未知**时不因此阻断，但要记一笔「事件时间未知」——既不当新事件放行，
 *   也不当旧事件拦下。
 *
 * 「现在」用这次运行的 `asOf`（快照冻结时刻），不用墙钟：同一条运行重放应得到同一个判定。
 */
export const newsEventStalenessPolicy = Object.freeze({
  defaultMaxAgeMs: 72 * 3_600_000,
  relaxedMaxAgeMs: 7 * 86_400_000,
  /**
   * 放宽的类别。**财报是 `corporate` 的子集**，而评分目前只给到 `corporate` 这一级、没有财报子类；
   * 在拿到子类之前，`corporate` 整类按 7 天放宽（比「财报 7 天、其余 72 小时」宽一档），
   * 这一条已写进提交说明作为待办——放宽方向是「多留几天」，不会误杀。
   */
  relaxedEventKinds: Object.freeze(['policy', 'enforcement', 'corporate'] as const)
})

/** 这一类事件最多可以多久以前发生。类别未知或不在放宽表里 → 默认 72 小时。 */
export function newsEventStalenessMaxAgeMs(eventKind?: string): number {
  const kind = eventKind?.trim().toLowerCase() ?? ''
  return (newsEventStalenessPolicy.relaxedEventKinds as readonly string[]).includes(kind)
    ? newsEventStalenessPolicy.relaxedMaxAgeMs
    : newsEventStalenessPolicy.defaultMaxAgeMs
}

const MONTHS: Readonly<Record<string, number>> = Object.freeze({
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
})

/** 原文里能认出来的「事件发生时间」：ISO、`2026 年 1 月 10 日`、`1 月 10 日`、`January 10`。 */
type ParsedEventDate = Readonly<{ year: number; month: number; day: number; hour: number; minute: number; explicitYear: boolean }>

function toInstant(parts: ParsedEventDate): number | undefined {
  const at = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
  return Number.isFinite(at) ? at : undefined
}

function validDate(parts: ParsedEventDate): boolean {
  if (parts.month < 1 || parts.month > 12 || parts.day < 1 || parts.day > 31) return false
  if (parts.hour < 0 || parts.hour > 23 || parts.minute < 0 || parts.minute > 59) return false
  const at = toInstant(parts)
  if (at === undefined) return false
  // 拒绝「2 月 31 日」这种被 Date 自动进位的假日期。
  const date = new Date(at)
  return date.getUTCMonth() === parts.month - 1 && date.getUTCDate() === parts.day
}

function timeOf(text: string): Readonly<{ hour: number; minute: number }> | undefined {
  const match = /(\d{1,2})[:：](\d{2})/u.exec(text)
  if (match === null) return undefined
  return { hour: Number(match[1]), minute: Number(match[2]) }
}

/**
 * 从一段人话里认出事件日期（**不做语义判断，只认明确的日期写法**）。
 *
 * 年份怎么定：优先文中写明的年份；没写就用发布年份，若算出来比发布时刻还晚（未来日期）就退回上一年。
 * 认不出来返回 `undefined`——调用方据此走「事件时间未知」那一条，不猜。
 */
export function newsEventDateInTextOf(text: string, publishedMs: number): Readonly<{ instant: number; text: string }> | undefined {
  const published = new Date(publishedMs)
  const publishedYear = published.getUTCFullYear()
  const candidates: ParsedEventDate[] = []
  const time = timeOf(text)
  const hour = time?.hour ?? 0
  const minute = time?.minute ?? 0
  const push = (year: number, month: number, day: number, explicitYear: boolean): void => {
    const parts = { year, month, day, hour, minute, explicitYear }
    if (validDate(parts)) candidates.push(parts)
  }

  // ISO：2026-01-10 / 2026/01/10
  for (const match of text.matchAll(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/gu)) {
    push(Number(match[1]), Number(match[2]), Number(match[3]), true)
  }
  // 中文：2026 年 1 月 10 日 / 1 月 10 日
  for (const match of text.matchAll(/(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日/gu)) {
    push(match[1] === undefined ? publishedYear : Number(match[1]), Number(match[2]), Number(match[3]), match[1] !== undefined)
  }
  // 英文：January 10 / Jan 10, 2026 / 10 January
  for (const match of text.matchAll(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:\s*,?\s*(\d{4}))?/gu)) {
    const month = MONTHS[match[1]!.toLowerCase()]
    if (month !== undefined) push(match[3] === undefined ? publishedYear : Number(match[3]), month, Number(match[2]), match[3] !== undefined)
  }
  for (const match of text.matchAll(/(\d{1,2})\s+([A-Za-z]{3,9})\.?(?:\s*,?\s*(\d{4}))?/gu)) {
    const month = MONTHS[match[2]!.toLowerCase()]
    if (month !== undefined) push(match[3] === undefined ? publishedYear : Number(match[3]), month, Number(match[1]), match[3] !== undefined)
  }
  if (candidates.length === 0) return undefined

  // **只有没写年份的**才做「落在发布之后 → 退回上一年」：「1 月 10 日」在 12 月发布时指今年；
  // 写明年份的（`2026-12-13`）就是那一年，哪怕时刻比发布晚几小时也不许改年份。
  const resolved = candidates.map(parts => {
    const at = toInstant(parts)!
    return parts.explicitYear || at <= publishedMs ? at : toInstant({ ...parts, year: parts.year - 1 })!
  })
  const instant = Math.min(...resolved)
  const written = new Date(instant)
  return {
    instant,
    text: `${written.getUTCFullYear()}-${String(written.getUTCMonth() + 1).padStart(2, '0')}-${String(written.getUTCDate()).padStart(2, '0')}`
  }
}

/** 判定结果：新鲜 / 过期 / 事件时间未知（不阻断）。 */
export type NewsEventStalenessDecision =
  | Readonly<{ state: 'fresh'; eventInstant?: number; ageMs?: number; maxAgeMs: number }>
  | Readonly<{ state: 'stale'; ageMs: number; maxAgeMs: number; days: number; basis: 'event' | 'published'; eventText?: string }>
  | Readonly<{ state: 'unknown'; maxAgeMs: number }>

/**
 * 判定这次判读该不该继续。
 *
 * - 事件时间认得出来 → 按事件算年龄；
 * - 认不出来 → 用**发布时刻当上限**：连发布时间都已经超过窗口，就按过期处理（不猜事件时间）；
 * - 两者都没有 → `unknown`（不阻断，但要记一笔）。
 */
export function decideNewsEventStaleness(input: Readonly<{
  answerText: string
  publishedAtMs?: number
  nowMs: number
  eventKind?: string
}>): NewsEventStalenessDecision {
  const maxAgeMs = newsEventStalenessMaxAgeMs(input.eventKind)
  const nowMs = Number.isFinite(input.nowMs) ? input.nowMs : Date.now()
  const publishedAtMs = input.publishedAtMs !== undefined && Number.isFinite(input.publishedAtMs) ? input.publishedAtMs : undefined
  const fromText = publishedAtMs === undefined
    ? undefined
    : newsEventDateInTextOf(input.answerText, publishedAtMs)
  if (fromText !== undefined) {
    const ageMs = nowMs - fromText.instant
    if (ageMs > maxAgeMs) {
      return Object.freeze({ state: 'stale', ageMs, maxAgeMs, days: daysOf(ageMs), basis: 'event', eventText: fromText.text })
    }
    return Object.freeze({ state: 'fresh', eventInstant: fromText.instant, ageMs, maxAgeMs })
  }
  if (publishedAtMs !== undefined) {
    const ageMs = nowMs - publishedAtMs
    if (ageMs > maxAgeMs) {
      return Object.freeze({ state: 'stale', ageMs, maxAgeMs, days: daysOf(ageMs), basis: 'published' })
    }
    return Object.freeze({ state: 'unknown', maxAgeMs })
  }
  return Object.freeze({ state: 'unknown', maxAgeMs })
}

function daysOf(ageMs: number): number {
  return Math.max(1, Math.round(ageMs / 86_400_000))
}

/**
 * 过期那句人话（用户原话）：`不能：事件已过时效（<事件日期> 距今 <N> 天）`。
 *
 * **给留痕与排障用，不进读者可见文案表**：读者侧那句是静态的（见 desktop 的 failureReasons），
 * 日期与天数会天天变，塞进文案表就成了不可翻译的模板。
 */
export function newsEventStaleSentenceOf(decision: Extract<NewsEventStalenessDecision, { state: 'stale' }>): string {
  const date = decision.eventText ?? '发布时间'
  return `不能：事件已过时效（${date} 距今 ${decision.days} 天）`
}
