import {
  newsDailyDigestPolicy,
  type DailyDigestBriefingReadInput,
  type DailyDigestBriefingReadResult
} from '../contracts/newsDailyDigest'
import type { MonkeyHandoffRecord } from '../contracts/monkeyHandoff'
import { readNewsMagnitudeOfMaterials } from '../news-sentiment/newsSentimentMagnitudeReader'
import type { JudgedNewsMaterialItem, NewsMaterials } from '../store/newsMaterialStore'
import type { DailyDigestBloggerLeadCandidate, DailyDigestNewsCandidate } from './newsDailyDigestContent'
import type { LocalDateTime, NewsDailyDigestSources, NewsSentimentDigestHead } from './newsDailyDigestRunTypes'

/**
 * 每日摘要的只读取数（r57 P1）：新闻判读投影、卯兔已列新闻清单（带超时与三态归一）、博主 lead。
 * 不重跑模型判断、不写任何库；异常由 runner 按组降级。
 */

export function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? undefined : trimmed
}

/** 读者时区里的本地日与钟点（`en-CA` 的 YYYY-MM-DD；非法时刻/时区返回 undefined）。 */
export function localDateTimeOf(nowIso: string, timeZone: string): LocalDateTime | undefined {
  const ms = Date.parse(nowIso)
  if (!Number.isFinite(ms)) return undefined
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date(ms))
    const read = (type: Intl.DateTimeFormatPartTypes): string => parts.find((part) => part.type === type)?.value ?? ''
    const year = read('year')
    const month = read('month')
    const day = read('day')
    const hour = read('hour')
    const minute = read('minute')
    if (!year || !month || !day || !hour || !minute) return undefined
    const hourNumber = Number(hour) % 24
    const minuteNumber = Number(minute)
    if (!Number.isFinite(hourNumber) || !Number.isFinite(minuteNumber)) return undefined
    return { date: `${year}-${month}-${day}`, hour: hourNumber, minute: minuteNumber }
  } catch {
    return undefined
  }
}

function normalizeBriefingResult(value: unknown, date: string): DailyDigestBriefingReadResult | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (record.date !== date || typeof record.readAt !== 'string') return undefined
  if (record.state === 'available') {
    if (typeof record.editionCount !== 'number' || !Number.isInteger(record.editionCount) || record.editionCount < 0) return undefined
    if (!Array.isArray(record.itemIds) || !record.itemIds.every((itemId) => typeof itemId === 'string')) return undefined
    return {
      state: 'available',
      date,
      editionCount: record.editionCount,
      itemIds: record.itemIds as string[],
      readAt: record.readAt
    }
  }
  if (record.state === 'none') return { state: 'none', date, readAt: record.readAt }
  if (record.state === 'unavailable') {
    return {
      state: 'unavailable',
      date,
      ...(typeof record.reason === 'string' ? { reason: record.reason } : {}),
      readAt: record.readAt
    }
  }
  return undefined
}

/**
 * 读卯兔已列新闻清单：读口未接/抛错/超时/形状不符一律归 `unavailable`（**绝不当成 none**）。
 * 超时由这里设上限（缺省 3s），并把超时后的拒绝吃掉，避免未捕获拒绝。
 */
export async function readBriefingListedNewsSafely(
  read: ((input: DailyDigestBriefingReadInput) => Promise<DailyDigestBriefingReadResult> | undefined) | undefined,
  input: DailyDigestBriefingReadInput,
  timeoutMs: number,
  now: () => string = () => new Date().toISOString()
): Promise<DailyDigestBriefingReadResult> {
  const unavailable = (reason: string): DailyDigestBriefingReadResult =>
    ({ state: 'unavailable', date: input.date, reason, readAt: now() })
  if (read === undefined) return unavailable('port-unwired')
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const call = Promise.resolve().then(() => read(input))
    call.catch(() => undefined)
    const result = await Promise.race([
      call,
      new Promise<DailyDigestBriefingReadResult>((resolve) => {
        timer = setTimeout(() => resolve(unavailable('timeout')), timeoutMs)
      })
    ])
    if (timer !== undefined) clearTimeout(timer)
    if (result === undefined) return unavailable('port-unwired')
    return normalizeBriefingResult(result, input.date) ?? unavailable('shape-mismatch')
  } catch {
    return unavailable('read-failed')
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** 窗口内已判读新闻的候选投影（判读时刻按 `news_material` 的 interpretation 行最新 `at`）。 */
export function collectNewsCandidates(
  sources: NewsDailyDigestSources,
  windowStart: string,
  windowEnd: string
): DailyDigestNewsCandidate[] {
  const startMs = Date.parse(windowStart)
  const endMs = Date.parse(windowEnd)
  const rows: JudgedNewsMaterialItem[] = []
  let after: Readonly<{ judgedAt: string; itemId: string }> | undefined
  for (;;) {
    const page = sources.readJudgedNews({
      since: windowStart,
      limit: newsDailyDigestPolicy.judgedScanPageSize,
      ...(after === undefined ? {} : { after })
    })
    if (page.length === 0) break
    rows.push(...page)
    if (page.length < newsDailyDigestPolicy.judgedScanPageSize) break
    if (rows.length >= newsDailyDigestPolicy.judgedScanMaxItems) break
    const last = page[page.length - 1]!
    if (Date.parse(last.judgedAt) < startMs) break
    after = { judgedAt: last.judgedAt, itemId: last.itemId }
  }
  const candidates: DailyDigestNewsCandidate[] = []
  for (const row of rows.slice(0, newsDailyDigestPolicy.judgedScanMaxItems)) {
    const judgedMs = Date.parse(row.judgedAt)
    if (!Number.isFinite(judgedMs) || judgedMs < startMs || judgedMs > endMs) continue
    let materials: NewsMaterials | undefined
    try {
      materials = sources.readMaterials(row.itemId)
    } catch {
      continue
    }
    if (materials === undefined) continue
    let sentiment: NewsSentimentDigestHead | undefined
    try {
      sentiment = sources.sentimentOf(row.itemId)
    } catch {
      sentiment = undefined
    }
    const title = clean(materials.text.title_zh) ?? clean(materials.text.title)
      ?? clean(sentiment?.titleZh) ?? clean(sentiment?.title)
    const sourceId = clean(sentiment?.sourceId)
    if (title === undefined || sourceId === undefined) continue
    const sourceName = clean(sources.sourceNameOf?.(sourceId)) ?? sourceId
    const magnitude = readNewsMagnitudeOfMaterials(materials)
    const interestRelevance = materials.numbers.interest_relevance
    const publishedAt = clean(sentiment?.publishedAt) ?? row.judgedAt
    const storyKey = clean(sentiment?.storyKey)
    candidates.push({
      itemId: row.itemId,
      title,
      sourceName,
      ...(storyKey === undefined ? {} : { storyKey }),
      publishedAt,
      judgedAt: row.judgedAt,
      ...(magnitude === undefined ? {} : { magnitude }),
      ...(interestRelevance === undefined ? {} : { interestRelevance })
    })
  }
  return candidates
}

function handleOf(record: Extract<MonkeyHandoffRecord, { handoffKind: 'lead' }>): string | undefined {
  const fromRef = typeof record.sourceRef.handle === 'string' ? record.sourceRef.handle : undefined
  const handle = clean(record.subject) ?? clean(fromRef)
  if (handle === undefined) return undefined
  const stripped = handle.replace(/^@+/u, '').trim()
  return stripped.length === 0 ? undefined : stripped
}

function postedAtOf(record: Extract<MonkeyHandoffRecord, { handoffKind: 'lead' }>, fallback: string): string {
  const fromRef = typeof record.sourceRef.postedAt === 'string' ? record.sourceRef.postedAt : undefined
  return clean(fromRef) ?? clean(record.firstSeenAt) ?? fallback
}

/** 窗口内墨尾判为「可能影响价格交易」的博主帖（`x-post` lead），join 交接记录拿 handle/正文/原帖时间。 */
export function collectBloggerLeads(
  sources: NewsDailyDigestSources,
  windowStart: string,
  windowEnd: string
): DailyDigestBloggerLeadCandidate[] {
  const judgments = sources.listLeadJudgments({ from: windowStart, to: windowEnd })
  return judgments.flatMap((judgment) => {
    if (!judgment.affects || !judgment.key.startsWith('x-post:')) return []
    const statusId = judgment.key.slice('x-post:'.length)
    if (statusId.length === 0) return []
    // 价值门槛：drop/未判/读不到一律不入「博主观点」（r55 §十二；读失败由 runner 按组降级）。
    if (!sources.isBloggerPostKeep(statusId)) return []
    const record = sources.handoffLeadOf(statusId)
    if (record === undefined || record.handoffKind !== 'lead' || record.sourceKind !== 'x-post') return []
    const handle = handleOf(record)
    if (handle === undefined) return []
    return [{
      statusId,
      handle,
      ...(judgment.reason === undefined ? {} : { reason: judgment.reason }),
      ...(record.fact === undefined ? {} : { postText: record.fact }),
      postedAt: postedAtOf(record, judgment.judgedAt),
      judgedAt: judgment.judgedAt
    }]
  })
}
