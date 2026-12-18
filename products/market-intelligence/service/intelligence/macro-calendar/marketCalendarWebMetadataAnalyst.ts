import type { ReleaseValueSearchPort } from '../release-lookup/calendarReleaseValueLookup'
import { toUtcIsoFromOfficialEasternTime } from '@capabilities/event-watch/browser'
import { nameForMetricKey } from '@capabilities/event-watch/browser'
import type { WebMetadataAnalyst, WebMetadataAnalystReply } from './marketCalendarWebMetadataTick'

/**
 * **时间补齐的取证口**（用户 2026-12-10 第③句；Chief 2026-12-10 交给丑牛这条线）。
 *
 * 作业每拍派一条日期型事件过来，这里拿着三个字段去网上找「几点公布」，找到就把原文里的时刻、
 * 出处 URL、抓取时刻、逐字片段交回去；**落库不在这里**——校验与写覆盖层在作业那一侧一处完成
 * （`runWebMetadataTick`），这样写入口只有一条，殿上「谁做的」也只有一个答案。
 *
 * 四条与「不猜」对齐的边界：
 * 1. **只认原文明确写了钟点的句子**：`8:30 a.m. (ET)` / `13:30 UTC` 这种；没有时区的钟点一律不收
 *    （「8:30」是哪个 8:30？猜一次就会把北京时间的读者骗到提前 13 小时）。
 * 2. **钟点必须和这一条事件的日历日对得上**：只在钟点前后一小段文字里认日期，日期不是这一天就不收
 *    （官方页上常并列好几期的时刻，挑错一行就是给这条事件装错时间）。
 * 3. **两个来源两个时刻不替读者选**：报 `not-found`，下一小时再试。
 * 4. **没有可用手段与网上没有分开**：没接检索口 / 开关没开报 `no-means`（等开关，不空转），
 *    检索自己出错报 `failed`（该重试）。
 *
 * 时区换算走现成那一处 `toUtcIsoFromOfficialEasternTime`：美东夏令时由它一处处理，
 * 这里不写死 -4/-5，也不维护第二张偏移表。
 */

/** 片段上限与原文片段一致（写回列 280 字）；`contextChars` 是「这个钟点说的是哪一天」的回看/前看量。 */
export const webMetadataAnalystPolicy = Object.freeze({
  snippetLimit: 280,
  contextChars: 200
})

export type WebMetadataAnalystDeps = Readonly<{
  /** 平台检索口（只读）。`undefined` = 宿主没给，记 `no-means`，不是「网上没有」。 */
  searchWeb?: ReleaseValueSearchPort
  /** 开关 / 授权 / 供应商就绪；每一拍重判（长跑里可能被关掉）。 */
  enabled?: () => Promise<boolean>
  /** `enabled()` 为 false 时**具体是哪一档**（写进 `no-means` 的 reason，别再笼统一个词）。 */
  refusal?: () => Promise<import('../release-lookup/releaseValueLookupPort').ReleaseSearchAbsenceReason | undefined>
  /** 检索词里的指标名：优先英文全名（官方页是英文），没有就用码。 */
  nameOf?: (metricKey: string) => string | undefined
  now?: () => string
}>

/** 检索词只有这一处实现：指标名 + 要什么 + 那一天的日期。 */
export function releaseTimeSearchKeyword(input: Readonly<{ metricKey: string; eventDate: string
  nameOf: (metricKey: string) => string | undefined }>): string {
  const name = input.nameOf(input.metricKey)?.trim() || input.metricKey
  return `${name} release time ${input.eventDate}`
}

const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december'] as const

/** 一个钟点：原文写出来的时、分、上下午（可缺）、时区标签（必须有）。 */
const clockPattern = /(\d{1,2}):(\d{2})\s*(a\.m\.|p\.m\.|am|pm)?\s*\(?\s*(ET|EST|EDT|Eastern(?:\s+Time)?|UTC|GMT|UT)\s*\)?/giu

type ClockMatch = Readonly<{ index: number; text: string; hour: number; minute: number
  meridiem: string | undefined; zone: 'eastern' | 'utc' }>

function clockMatches(content: string): readonly ClockMatch[] {
  const out: ClockMatch[] = []
  for (const match of content.matchAll(clockPattern)) {
    const index = match.index ?? 0
    // 「18:30」这种前面的 1 也是数字：上一字符是数字就说明这是一个更长数字的尾巴，不收。
    if (index > 0 && /\d/u.test(content[index - 1]!)) continue
    const hour = Number(match[1])
    const minute = Number(match[2])
    if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute > 59) continue
    const meridiem = match[3]?.toLowerCase()
    const rawZone = match[4]!.toLowerCase().replace(/\s+/gu, ' ')
    const zone = rawZone === 'utc' || rawZone === 'gmt' || rawZone === 'ut' ? 'utc' : 'eastern'
    // 没有上下午时只收能认出来的 24 小时写法：`08:30 ET` 说不清是早上还是晚上，不收。
    if (meridiem === undefined && hour <= 12) continue
    out.push(Object.freeze({ index, text: match[0], hour, minute, meridiem, zone }))
  }
  return out
}

/** 24 小时制的当地钟点（`HH:MM`），给现成的时区换算用；认不出返回 `undefined`。 */
function localTimeOf(clock: ClockMatch): string | undefined {
  let hour = clock.hour
  if (clock.meridiem !== undefined) {
    if (hour < 1 || hour > 12) return undefined
    hour = hour % 12 + (clock.meridiem === 'p.m.' || clock.meridiem === 'pm' ? 12 : 0)
  }
  return `${String(hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')}`
}

/**
 * 原文这一段写的是哪一天：认 `2026-12-04` / `12/04/2026` / `December 4, 2026` 三种写法。
 * **必须说年份**：只写「December 4」的页可能说的是别的年份，猜年份就是编时间。
 */
export function dateStatedIn(text: string): string | undefined {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/u.exec(text)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const slashed = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/u.exec(text)
  if (slashed) {
    const month = Number(slashed[1]).toString().padStart(2, '0')
    const day = Number(slashed[2]).toString().padStart(2, '0')
    return `${slashed[3]}-${month}-${day}`
  }
  const named = new RegExp(`(${monthNames.join('|')})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})`, 'iu')
    .exec(text)
  if (named === null) return undefined
  const month = monthNames.indexOf(named[1]!.toLowerCase() as typeof monthNames[number]) + 1
  if (month === 0) return undefined
  return `${named[3]}-${String(month).padStart(2, '0')}-${String(Number(named[2])).padStart(2, '0')}`
}

function instantOf(clock: ClockMatch, eventDate: string): string | undefined {
  const localTime = localTimeOf(clock)
  if (localTime === undefined) return undefined
  if (clock.zone === 'eastern') return toUtcIsoFromOfficialEasternTime(eventDate, localTime)
  // `UTC/GMT`：日期 × 钟点直接就是瞬时，不需要偏移。
  const parsed = Date.parse(`${eventDate}T${localTime}:00.000Z`)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined
}

function excerptAround(content: string, index: number): string {
  const start = Math.max(0, index - Math.floor(webMetadataAnalystPolicy.snippetLimit / 3))
  return content.slice(start, start + webMetadataAnalystPolicy.snippetLimit).trim()
}

/**
 * 从一段原文里读「这一天的公布时刻」：钟点必须带时区、且同一段文字里写明了这一条事件的日期，
 * 且换算出来的瞬时仍落在这一天（跨到次日的钟点不收——写回契约要求日期与瞬时同一天）。
 */
export function statedReleaseInstant(
  content: string,
  eventDate: string
): Readonly<{ instant: string; snippet: string }> | undefined {
  const normalized = content.replace(/\s+/gu, ' ').trim()
  for (const clock of clockMatches(normalized)) {
    const windowStart = Math.max(0, clock.index - webMetadataAnalystPolicy.contextChars)
    const windowEnd = Math.min(normalized.length,
      clock.index + clock.text.length + webMetadataAnalystPolicy.contextChars)
    const statedDate = dateStatedIn(normalized.slice(windowStart, windowEnd))
    if (statedDate !== eventDate) continue
    const instant = instantOf(clock, eventDate)
    if (instant === undefined || !instant.startsWith(`${eventDate}T`)) continue
    return Object.freeze({ instant, snippet: excerptAround(normalized, clock.index) })
  }
  return undefined
}

type Candidate = Readonly<{ instant: string; url: string; snippet: string }>

export function createWebMetadataAnalystFromSearch(deps: WebMetadataAnalystDeps): WebMetadataAnalyst {
  const now = deps.now ?? (() => new Date().toISOString())
  const nameOf = deps.nameOf ?? ((metricKey: string) => nameForMetricKey(metricKey)?.enFull)

  return async (request) => {
    if (deps.searchWeb === undefined) return reply({ kind: 'no-means', reason: 'no-means' })
    if (deps.enabled !== undefined && !(await deps.enabled())) {
      // 细分原因（2026-12-10）：开关关 / 没授权 / 供应商没就绪，三者分开记。
      return reply({ kind: 'no-means', reason: (await deps.refusal?.()) ?? 'not-enabled' })
    }
    let results: Readonly<{ url: string; content: string }>[]
    try {
      const response = await deps.searchWeb({
        keywords: [releaseTimeSearchKeyword({ metricKey: request.metricKey,
          eventDate: request.eventDate, nameOf })]
      })
      results = [...(response.results ?? [])]
    } catch {
      // 检索自己出错与「网上没有」分开：一个该重试，一个该等有新内容。
      return reply({ kind: 'failed', failureCode: 'search-error' })
    }

    const fetchedAt = now()
    const candidates: Candidate[] = []
    for (const result of results) {
      const content = typeof result.content === 'string' ? result.content : ''
      const stated = statedReleaseInstant(content, request.eventDate)
      if (stated === undefined) continue
      const url = parsedHttpsUrl(result.url)
      if (url === undefined) continue
      candidates.push(Object.freeze({ instant: stated.instant, url, snippet: stated.snippet }))
    }
    if (candidates.length === 0) return reply({ kind: 'not-found' })
    // 两个来源两个时刻：不替读者选，等下一小时（可能只是检索命中了旧页面）。
    if (new Set(candidates.map((candidate) => candidate.instant)).size > 1) return reply({ kind: 'not-found' })
    const best = candidates[0]!
    return reply({ kind: 'found', scheduledAt: best.instant, scheduledDate: request.eventDate,
      sourceUrl: best.url, fetchedAt, snippet: best.snippet })
  }
}

function parsedHttpsUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' ? url.toString() : undefined
  } catch {
    return undefined
  }
}

function reply(value: WebMetadataAnalystReply): WebMetadataAnalystReply {
  return Object.freeze(value)
}
