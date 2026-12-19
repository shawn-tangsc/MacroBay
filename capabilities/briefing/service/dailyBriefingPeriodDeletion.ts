/**
 * Deleting one edition — one day, one language. The edition row and that language's legacy session
 * links go; the attempts and period runs stay, because they record what happened to the issue, not
 * what one language of it said. A failure on the link side returns what the edition side removed
 * and says it is partial — the caller can retry the rest, and nobody is told an edition is gone
 * when half of it is not.
 *
 * Extracted from the module assembly: the function is business logic with two collaborators, and
 * keeping it there pushed that file past its size baseline.
 */
export type DailyBriefingDeleteEntry = 'toolbar' | 'row-menu'

/** 「删除这一版」的操作记录条目：只记录、不还原（用户 2026-11-06）。 */
export type DailyBriefingDeleteAuditEntry = Readonly<{
  at: string
  entry: DailyBriefingDeleteEntry
  editionDate: string
  periodId: string
  locale: 'zh-CN' | 'en-US'
  outcome: 'success' | 'failed'
  failureCode?: string
}>

export type DailyBriefingDeleteAuditWriter = (entry: DailyBriefingDeleteAuditEntry) => Promise<void>

export type DailyBriefingPeriodDeletion = (input: Readonly<{
  date: string
  periodId: string
  locale: 'zh-CN' | 'en-US'
  /** 从哪个入口删的：工具栏那颗、还是行右键菜单。操作记录要能回答这个（用户 2026-11-06）。 */
  entry: DailyBriefingDeleteEntry
}>) => Promise<Readonly<{
  editions: number
  attempts: number
  periodRuns: number
  sessionLinks: number
  /** How many issues that day still has; null means this path cannot tell (the UI shows no count). */
  remaining: number | null
  allDone: boolean
}>>

type BriefSideCounts = Readonly<{ editions: number; attempts: number; periodRuns: number }>

export function createDailyBriefingPeriodDeletion(deps: Readonly<{
  store: Readonly<{ deletePeriod?: (date: string, periodId: string, locale: 'zh-CN' | 'en-US') => Promise<BriefSideCounts> }>
  links: Readonly<{
    deletePeriod: (date: string, periodId: string, locale: 'zh-CN' | 'en-US') => Promise<number>
  }>
  /** 操作记录：只记录、不还原。写失败不许影响删除本身。 */
  recordDeleteAudit?: DailyBriefingDeleteAuditWriter
  /** 记录时刻；缺省取当前时刻（测试可注入）。 */
  now?: () => string
}>): DailyBriefingPeriodDeletion {
  return async function deleteDailyBriefingPeriod(input) {
    const brief = await deps.store.deletePeriod?.(input.date, input.periodId, input.locale)
    const counts = brief ?? { editions: 0, attempts: 0, periodRuns: 0 }
    let sessionLinks = 0
    let allDone = true
    try {
      sessionLinks = await deps.links.deletePeriod(input.date, input.periodId, input.locale)
    } catch {
      allDone = false
    }
    // 每次删除都留一条操作记录（用户 2026-11-06）：时间、入口、哪一版（日期+期号+语言）、成没成。
    // 只记录不还原——这里写的是"发生过这件事"，不是"怎么把它拿回来"。
    await deps.recordDeleteAudit?.({
      at: (deps.now ?? (() => new Date().toISOString()))(),
      entry: input.entry,
      editionDate: input.date,
      periodId: input.periodId,
      locale: input.locale,
      outcome: allDone ? 'success' : 'failed',
      ...(allDone ? {} : { failureCode: 'delete-partial' })
    }).catch(() => undefined)
    // 这一版不从存储再读一次剩余期数：读不准的「剩余 N 期」比 null（不知道）更糟。
    return Object.freeze({ ...counts, sessionLinks, remaining: null, allDone })
  }
}
