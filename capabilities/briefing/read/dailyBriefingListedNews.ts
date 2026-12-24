import type { DailyBriefingLocale } from '../contracts/dailyBriefingLocale'
import type { BriefingListedNewsReadInput, BriefingListedNewsResult } from '../contracts/dailyBriefingListedNews'
import type { DailyBriefingStoredEdition } from '../service/dailyBriefingServiceContracts'

/**
 * 从日报自己的存储读「当日已列新闻 id」。
 *
 * 只调用 store 的只读 `list(date, date, locale)`，不做任何写入；不传 locale 时合并
 * zh-CN / en-US 两种语言的当日各期。每一条读到的行都按 `edition_date` 精确匹配；
 * 形状不对、读抛错、日期/语言非法都归 `unavailable`（绝不冒充 `none`）。
 */
export type DailyBriefingListedNewsDeps = Readonly<{
  list: (from: string, to: string, locale: DailyBriefingLocale) => Promise<readonly DailyBriefingStoredEdition[]>
  now?: () => string
}>

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const ALL_LOCALES: readonly DailyBriefingLocale[] = Object.freeze(['zh-CN', 'en-US'])

function isStoredEdition(value: unknown, date: string, locale: DailyBriefingLocale): value is DailyBriefingStoredEdition {
  if (typeof value !== 'object' || value === null) return false
  const row = value as { date?: unknown; locale?: unknown; document?: unknown }
  return row.date === date
    && row.locale === locale
    && typeof row.document === 'object'
    && row.document !== null
}

function itemIdsOf(edition: DailyBriefingStoredEdition): readonly string[] {
  const news = (edition.document as { news?: unknown }).news
  if (typeof news !== 'object' || news === null) return []
  const items = (news as { items?: unknown }).items
  if (!Array.isArray(items)) return []
  const ids: string[] = []
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue
    const itemId = (item as { itemId?: unknown }).itemId
    if (typeof itemId === 'string' && itemId.length > 0) ids.push(itemId)
  }
  return ids
}

export function createDailyBriefingListedNewsQuery(
  deps: DailyBriefingListedNewsDeps
): (input: BriefingListedNewsReadInput) => Promise<BriefingListedNewsResult> {
  const now = deps.now ?? (() => new Date().toISOString())
  const unavailable = (date: string, reason: string): BriefingListedNewsResult =>
    Object.freeze({ state: 'unavailable' as const, date, reason, readAt: now() })

  return async (input) => {
    const date = typeof input?.date === 'string' ? input.date : ''
    if (!DATE_PATTERN.test(date)) return unavailable(date, 'invalid-date')
    if (input.locale !== undefined && input.locale !== 'zh-CN' && input.locale !== 'en-US') {
      return unavailable(date, 'invalid-locale')
    }
    const locales: readonly DailyBriefingLocale[] = input.locale === undefined ? ALL_LOCALES : [input.locale]
    const editions: DailyBriefingStoredEdition[] = []
    try {
      for (const locale of locales) {
        const rows = await deps.list(date, date, locale)
        if (!Array.isArray(rows)) return unavailable(date, 'shape-mismatch')
        for (const row of rows) {
          if (!isStoredEdition(row, date, locale)) return unavailable(date, 'shape-mismatch')
          editions.push(row)
        }
      }
    } catch {
      return unavailable(date, 'read-failed')
    }
    if (editions.length === 0) return Object.freeze({ state: 'none' as const, date, readAt: now() })
    const itemIds: string[] = []
    const seen = new Set<string>()
    for (const edition of editions) {
      for (const itemId of itemIdsOf(edition)) {
        if (seen.has(itemId)) continue
        seen.add(itemId)
        itemIds.push(itemId)
      }
    }
    return Object.freeze({
      state: 'available' as const,
      date,
      editionCount: editions.length,
      itemIds: Object.freeze(itemIds),
      readAt: now()
    })
  }
}
