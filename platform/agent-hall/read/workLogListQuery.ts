/**
 * 殿列表的取页（2026-12-14 从 `workLogReader.ts` 抽出：那个文件顶在 500 行门禁上）。
 *
 * 这里只管一件事：**按「可汇报」取一页**（用户 2026-12-14 第三次催「还是没有默认 10 条」）。
 * 三条口径写死在参数里，别处不再各算：
 * 1. 折叠在过滤之前（每条链只要最新那一行）；
 * 2. 可汇报判据只有一份（`workLogListFilter`），在**取页之前**筛，所以「最新 10 条」是 10 条可汇报行；
 * 3. `hasMore` 按「给满一页」算，不看总数——满页就有下一页，空页才到底。
 */
import type { DatabaseSync } from 'node:sqlite'

import { workLogPolicy } from '../contracts/workLog'
import { isFixedRoleWorkLogActor, isReportableWorkLogOf } from './workLogListFilter'
import type { WorkLogListItem, WorkLogListQueryInput, WorkLogPage } from './workLogShapes'

/** 首屏默认 10 条（用户 2026-12-14 真机定）；上限 100。 */
const PAGE_DEFAULT_LIMIT = 10
const PAGE_MAX_LIMIT = 100

export function createWorkLogListQuery(input: Readonly<{
  database: DatabaseSync
  /** 行 → 殿的那一行（读口那份唯一实现，这里不重写）。 */
  itemOf: (row: Record<string, unknown>) => WorkLogListItem
}>): (query?: WorkLogListQueryInput) => WorkLogPage {
  const { database, itemOf } = input

  /**
   * 每条链只取最新一行（`work_key` 折叠到 `max(seq)`）——折叠在**过滤之前**做（殿开发 2026-12-14）：
   * 反过来（先按状态筛掉 skipped 再折叠）会把「最新一行 skipped」的链折到一条更早的旧版本上，
   * 殿里就冒出一条已经过时的状态。
   *
   * 谓词写进 SQL 而不是在 JS 里切页：`seq in (select max(seq) … group by work_key)`，
   * 游标（`seq <`/`seq >`）套在折叠后的键上，页与页之间不重不漏。
   */
  function foldedWhere(): string {
    return `seq in (select max(seq) from ${workLogPolicy.table} group by work_key)`
  }

  /** 折叠后的候选行（带方向）：`cursor` 给了就只要更小（`older`）或更大（`newer`）的。 */
  function candidateRows(query: Readonly<{
    direction: 'older' | 'newer'
    cursor: number | null
    take: number
    filters: readonly string[]
    parameters: readonly (string | number)[]
  }>): readonly Record<string, unknown>[] {
    const conditions = [foldedWhere(), ...query.filters]
    const parameters: (string | number)[] = [...query.parameters]
    if (query.cursor !== null) {
      conditions.push(`seq ${query.direction === 'older' ? '<' : '>'} ?`)
      parameters.push(query.cursor)
    }
    const order = query.direction === 'older' ? 'desc' : 'asc'
    return database.prepare(`select * from ${workLogPolicy.table} where ${conditions.join(' and ')} order by seq ${order} limit ?`)
      .all(...parameters, query.take) as unknown as readonly Record<string, unknown>[]
  }

  function list(query: WorkLogListQueryInput = {}): WorkLogPage {
    const afterSeq = query.afterSeq ?? null
    const beforeSeq = query.beforeSeq ?? null
    // 两个都给＝读者自己也不知道要哪一种方向：拒绝，不猜。
    if (afterSeq !== null && beforeSeq !== null) throw new Error('work-log-cursor-conflict')
    const limit = Math.max(1, Math.min(PAGE_MAX_LIMIT, Number.isSafeInteger(query.limit) ? Number(query.limit) : PAGE_DEFAULT_LIMIT))
    // 殿列表只要**真发生了的事**：`skipped`（规则触发但没做）不进列表，
    // 否则一屏「已跳过 · 没有记录内容」。账本行仍在库里，详情与巡检照旧读得到；日志 tab 传
    // `includeUnproductive: true` 才看得见它们（用户 2026-12-11）。
    const productiveOnly = query.includeUnproductive !== true
    /**
     * 「可汇报」过滤（用户 2026-12-14）：不看内容好坏，只看有没有话说（对象/摘要/记录数/对账）。
     * **在取页之前筛**，这样「最新 10 条」是 10 条可汇报行、能跨日期；不再是「先取 50 再筛」。
     * 判据只有一份（`workLogListFilter`），殿渲染前不再二次筛。
     */
    const reportableOnly = query.reportableOnly === true
    let hiddenFixedRoleCount = 0
    const hiddenFixedRoleItems: WorkLogListItem[] = []
    const rememberHiddenFixedRole = (item: WorkLogListItem): void => {
      if (hiddenFixedRoleItems.some((entry) => entry.workKey === item.workKey)) return
      hiddenFixedRoleItems.push(item)
      hiddenFixedRoleCount += 1
    }

    const filters: string[] = []
    const parameters: (string | number)[] = []
    if (query.actorKeys !== undefined && query.actorKeys.length > 0) {
      filters.push(`actor_key in (${query.actorKeys.map(() => '?').join(',')})`)
      parameters.push(...query.actorKeys)
    }
    if (query.eventKinds !== undefined && query.eventKinds.length > 0) {
      filters.push(`event_kind in (${query.eventKinds.map(() => '?').join(',')})`)
      parameters.push(...query.eventKinds)
    }
    // 「不继续」不是「没跑」：refused 是跑过并给出结论（用户 2026-12-11：结论含 A 做成 / B 不继续）。
    // 只有 rule-trigger 的 skipped 才算「没跑」，不进殿列表；它仍在日志 tab 与巡检里。
    if (productiveOnly) filters.push(`status <> 'skipped'`)

    const oldestRow = database.prepare(
      `select min(seq) as oldest from ${workLogPolicy.table} where ${foldedWhere()}${filters.length === 0 ? '' : ` and ${filters.join(' and ')}`}`
    ).get(...parameters) as Record<string, unknown> | undefined
    const oldestSeq = oldestRow?.oldest === null || oldestRow?.oldest === undefined ? null : Number(oldestRow.oldest)

    /** 一条候选行要不要进结果：状态级过滤已在 SQL 里，内容级只认那一份判据。 */
    const keep = (item: WorkLogListItem): boolean => !reportableOnly || isReportableWorkLogOf(item)

    if (afterSeq !== null) {
      // 游标比最老的还老：中间那一段已经被保留期删了。**不许**当成「没有新记录」。
      const cursorExpired = oldestSeq !== null && afterSeq < oldestSeq - 1
      const rows = candidateRows({ direction: 'newer', cursor: afterSeq, take: limit + 1, filters, parameters })
      const hasMore = rows.length > limit
      const pageRows = rows.slice(0, limit)
      const mapped = pageRows.map(itemOf)
      if (reportableOnly) {
        for (const item of mapped) {
          if (isFixedRoleWorkLogActor(item.actorKey)) rememberHiddenFixedRole(item)
        }
      }
      const items = mapped.filter(keep)
      // 增量方向：旧→新。游标取**取到的**最后一行：被筛掉的也是读过了的，否则会原地打转。
      const rawLastSeq = pageRows.length === 0 ? afterSeq : Number(pageRows[pageRows.length - 1]!.seq)
      return Object.freeze({
        items: Object.freeze(items),
        nextAfterSeq: rawLastSeq,
        nextBeforeSeq: null,
        oldestSeq,
        hasMore,
        cursorExpired,
        hiddenFixedRoleCount,
        ...(hiddenFixedRoleItems.length === 0 ? {} : { hiddenFixedRoleItems: Object.freeze(hiddenFixedRoleItems) })
      })
    }

    // 默认与向后翻：最近发生的在前。要多少条可汇报，就往下翻多少批（一批都是链表最新行）。
    const scanBatch = Math.max(limit * 4, 50)
    const collected: WorkLogListItem[] = []
    let cursor: number | null = beforeSeq
    let exhausted = false
    while (collected.length < limit && !exhausted) {
      const batch = candidateRows({ direction: 'older', cursor, take: scanBatch, filters, parameters })
      if (batch.length === 0) { exhausted = true; break }
      cursor = Number(batch[batch.length - 1]!.seq)
      for (const row of batch) {
        if (collected.length >= limit) break
        const item = itemOf(row)
        if (reportableOnly && isFixedRoleWorkLogActor(item.actorKey)) {
          rememberHiddenFixedRole(item)
          continue
        }
        if (keep(item)) collected.push(item)
      }
      if (batch.length < scanBatch) exhausted = true
    }
    /**
     * `hasMore` 按「给满一页」算（殿开发 2026-12-14）：满页就还能再要一页，最后一页恰好给满时
     * 会多要一次空页——那一次才是真验到底。**不看总数**，总数是另一条查询、会和页不同步。
     */
    const hasMore = collected.length === limit
    /**
     * 翻页游标只认**本页常规行**里最旧那条；下面并入的「每只哨兵」只进返回 items，
     * 不改变游标。否则哨兵比常规页最旧还旧时，下一页会从哨兵 seq 之前开始，把中间整段跳过。
     */
    const regularOldestSeq = collected.length === 0
      ? beforeSeq
      : collected.reduce((oldest, item) => Math.min(oldest, item.seq), Number.POSITIVE_INFINITY)
    /**
     * 每只的哨兵（用户 2026-12-14）：首页除常规一页外，把**每位 actor 最近一条可汇报行**并进来。
     * 只认「向后翻」这一支（`beforeSeq` 为空）——增量与翻页不动，否则会在旧页里重复冒出别人的行。
     *
     * 每只往下看几行：最近几版可能都被「可汇报」筛掉（旧行只有指针），所以要能在自己的链上退几步，
     * 但**不许**退成全表扫描：`(actor_key, seq desc)` 索引 + 每只 5 行上限。
     */
    if (query.homeSentinels === true && beforeSeq === null) {
      const perActor = database.prepare(`select * from (
        select *, row_number() over (partition by actor_key order by seq desc) as rn
        from ${workLogPolicy.table}
        where ${[foldedWhere(), ...filters].join(' and ')}
      ) where rn <= 5`).all(...parameters) as unknown as readonly Record<string, unknown>[]
      const seenWorkKeys = new Set(collected.map((item) => item.workKey))
      const sentinelByActor = new Map<string, WorkLogListItem>()
      for (const row of perActor) {
        const item = itemOf(row)
        if (reportableOnly && isFixedRoleWorkLogActor(item.actorKey)) {
          rememberHiddenFixedRole(item)
          continue
        }
        if (!keep(item) || sentinelByActor.has(item.actorKey)) continue
        sentinelByActor.set(item.actorKey, item)
      }
      for (const item of sentinelByActor.values()) {
        if (seenWorkKeys.has(item.workKey)) continue
        collected.push(item)
        seenWorkKeys.add(item.workKey)
      }
      // 并进来之后仍按「最新在前」：渲染层还要按发生时刻排一次，但读口自己先守约定。
      collected.sort((left, right) => right.seq - left.seq)
    }
    // 向后翻的游标取本页**最旧**那条（页尾，且是筛后的真实行），不是页首、也不是原始页尾。
    return Object.freeze({
      items: Object.freeze(collected),
      nextAfterSeq: null,
      nextBeforeSeq: regularOldestSeq,
      oldestSeq,
      hasMore,
      cursorExpired: false,
      hiddenFixedRoleCount,
      ...(hiddenFixedRoleItems.length === 0 ? {} : { hiddenFixedRoleItems: Object.freeze(hiddenFixedRoleItems) })
    })
  }

  return list
}
