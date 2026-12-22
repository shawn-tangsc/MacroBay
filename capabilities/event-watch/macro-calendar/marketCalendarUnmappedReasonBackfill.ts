/**
 * **未映射原因的重算**（幂等，启动链与采集前各跑一次）。
 *
 * 为什么要有：`missing-country` 是**写入那一刻**的原因。国家后来补上了、码后来建出来了，
 * 那一行却还挂着旧原因——1871 条里有一千多条早就不是「缺国家」了，盘点读到的永远是假数。
 * 2026-11-18 Chief 定：重算一遍，把有国家的改判成真实原因，然后接进启动链，让它自己保持正确。
 *
 * 分类只看**事实**，不看字面：
 * 1. 源自己给的 `eventKind` 不是 `economic-indicator`（央行活动、金融事件）→ 事件；
 * 2. 已转正（`identity_kind = 'code'）或源内 id 在按国家的映射表里且同国家 → 清单里的过期条目，删；
 * 3. 标准表里根本没有这一行（采集时缺国家被跳过）→ `no-standard-row`：不在等映射；
 * 4. 标题能唯一对上该国码表的一个码：测度定得出期次（`MOM`/`YOY`/`QOQ`）→ 缺的是映射条目，
 *    读者眼里仍是「没有码」→ `no-code`；测度定不出（`LEVEL`/`AMOUNT`/…) → `period-unresolved`
 *    （码认出来了，缺的是源没给统计期）；
 * 5. 其余 → `no-code`。
 *
 * 三条硬约束：
 * - **幂等**：同一库跑两次结果一致，第二次不会有任何写；
 * - **跑前备份**：第一次写之前把整表复制到 `mi_calendar_unmapped__reasons_v26`，只建一次，不覆盖；
 * - **不猜期次**：`LEVEL` 那批就是「源没给统计期」，不改写、不推算（见 15 号文档第二十三节）。
 */
import type { DatabaseSync } from 'node:sqlite'

import { calendarStandardTablePolicy } from '@capabilities/event-watch/browser'
import { groupKeyOf } from '@capabilities/event-watch/browser'
import { marketCalendarCodeTable } from '@capabilities/event-watch/browser'
import { marketCalendarCountryCodeTable } from '@capabilities/event-watch/browser'
import { marketCalendarCountrySourceMappings } from '@capabilities/event-watch/browser'

export const unmappedReasonBackupTable = 'mi_calendar_unmapped__reasons_v26'

export type UnmappedReasonReport = Readonly<{
  scanned: number
  deleted: number
  updated: number
  counts: Readonly<Partial<Record<string, number>>>
}>

/**
 * **区间括号**（`（至0925）` / `(to 0925)`）：它是源标题里「截至哪一天」的区间写法，不是期次词，
 * 也不是码名的一部分。剥掉只用于**比对**，落库的 raw 一个字不改（Chief 2026-11-18）。
 */
const RANGE_PARENTHETICAL = /[（(]\s*(?:至|to)\s*\d{4}\s*[）)]/giu

const PERIOD = [/^第[一二三四]季度/u, /^\d{4}年/u, /^\d{1,2}月/u, /^\d{1,2}-\d{1,2}月/u,
  /\((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\)/iu, /\(Q[1-4]\)/iu]
const STAGE = [/\(Preliminary\)/iu, /\(Final\)/iu, /\(Revised\)/iu, /^初值/u, /^终值/u, /^修正值/u,
  /\(初值\)/u, /\(终值\)/u, /\(修正值\)/u]

/** 剥掉期次与阶段后比对：名字属于那一行，码不该带着它。 */
function comparableName(name: string): string {
  let text = name.replace(RANGE_PARENTHETICAL, '').replaceAll('（', '(').replaceAll('）', ')').trim()
  for (let round = 0; round < 4; round += 1) {
    const before = text
    for (const pattern of PERIOD) text = text.replace(pattern, '').trim()
    for (const pattern of STAGE) text = text.replace(pattern, '').trim()
    if (text === before) break
  }
  return text.toLowerCase()
}

/** 该国码表里，名字命中的码（中文名或英文名，剥掉期次后精确相等）。 */
function codesByName(): ReadonlyMap<string, readonly string[]> {
  const index = new Map<string, string[]>()
  const rows = [...Object.values(marketCalendarCodeTable), ...Object.values(marketCalendarCountryCodeTable)]
  for (const row of rows) {
    if (row.kind !== 'metric' || row.status === 'retired' || row.countryCode === null) continue
    for (const name of [row.names.zhFull, row.names.enFull]) {
      const comparable = comparableName(name)
      if (comparable === '') continue
      const key = `${row.countryCode}|${comparable}`
      index.set(key, [...(index.get(key) ?? []), row.code])
    }
  }
  return index
}

const PERIOD_RULES = new Set(['MOM', 'YOY', 'QOQ'])

export function recomputeUnmappedReasons(database: DatabaseSync, options?: Readonly<{ dryRun?: boolean }>):
UnmappedReasonReport {
  const { eventsTable, unmappedTable } = calendarStandardTablePolicy
  const byName = codesByName()
  const rows = database.prepare(`select rowid, source_key, raw_json, reason from ${unmappedTable}`).all() as
    { rowid: number; source_key: string; raw_json: string; reason: string }[]
  /**
   * **事件表一次读完建索引**（2026-12-18）：以前每一条未映射行都问一次
   * `where source_event_id = ?`，而标准表 2.8 万行、这一列**没有索引**——每条都是一次全表扫，
   * 未映射表上千行时实测 **2.65 秒**，正是启动时那一段 2.9 秒的主线程停顿。现在扫一次建 `Map`，
   * 单行判定与从前逐字一致（同 id 多行仍取先到的那一条）。
   */
  const eventsBySourceId = new Map<string, Readonly<{ country_code: string | null; identity_kind: string }>>()
  for (const event of database.prepare(`select source_event_id, country_code, identity_kind from ${eventsTable}`)
    .all() as Array<{ source_event_id: string | null; country_code: string | null; identity_kind: string }>) {
    if (event.source_event_id === null || eventsBySourceId.has(event.source_event_id)) continue
    eventsBySourceId.set(event.source_event_id, { country_code: event.country_code, identity_kind: event.identity_kind })
  }

  /**
   * **「已解决」按同一场发布判**（Chief 2026-11-18）：中英两条只有一条能落标准行，按 key 逐条比会
   * 只清掉一半（109 件写进去、168 只降到 113）。判定改用「**这一场里任一条 locale 的 key 在标准表
   * 有带码行**」，分组键与 `groupUnmappedByRelease` 同一份实现（`groupKeyOf`，不复制一份）。
   *
   * **没有源内 id 的行退回按自己的 `source_event_id` 精确比对**：不许借别人的行判已解决。
   */
  const sourceIdOf = (sourceKey: string): string => {
    try {
      const parsed: unknown = JSON.parse(sourceKey)
      if (Array.isArray(parsed) && parsed.length > 0) return String(parsed[0])
    } catch { /* 不是 JSON 就整串当 id */ }
    return sourceKey
  }
  const releaseKeyOfRow = (sourceKey: string, rawJson: string): string => {
    let scheduledAt = ''
    try {
      const parsed: unknown = JSON.parse(rawJson)
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const value = (parsed as Record<string, unknown>).scheduledAt
        if (typeof value === 'string') scheduledAt = value
      }
    } catch { /* 坏 JSON 按空时刻处理，分组自然只跟自己一组 */ }
    return groupKeyOf({ sourceId: sourceIdOf(sourceKey), scheduledAt, scheduledDate: '', title: '',
      reason: '', hasStandardRow: false })
  }
  /**
   * **从标准表这侧建索引**：带码的行自己带 `scheduled_at` 与 `source_event_id`，
   * 用「源内 id 第一段 + 排期时刻」算出它属于哪一场发布——不依赖未映射那条 key 与库里存的
   * `source_event_id` 逐字相等（写入端有「先到的赢」规则，存下来的 id 未必是我插入时那个）。
   */
  const keyHasCodeRow = new Map<string, boolean>()
  const codeRows = database.prepare(`select source_event_id, scheduled_at from ${eventsTable}
    where identity_kind = 'code'`).all() as { source_event_id: string; scheduled_at: string | null }[]
  for (const row of codeRows) {
    const key = groupKeyOf({
      sourceId: sourceIdOf(row.source_event_id), scheduledAt: row.scheduled_at ?? '', scheduledDate: '',
      title: '', reason: '', hasStandardRow: false
    })
    keyHasCodeRow.set(key, true)
  }

  const deletions: number[] = []
  const updates: { rowid: number; reason: string }[] = []
  const counts: Record<string, number> = {}
  for (const row of rows) {
    const parsedRaw = ((): Record<string, unknown> => {
      try {
        const value: unknown = JSON.parse(row.raw_json)
        return value !== null && typeof value === 'object' && !Array.isArray(value)
          ? value as Record<string, unknown> : {}
      } catch { return {} }
    })()
    const name = typeof parsedRaw.name === 'string' ? parsedRaw.name : ''
    const eventKind = typeof parsedRaw.eventKind === 'string' ? parsedRaw.eventKind : ''
    const parts = ((): string[] => {
      try {
        const value: unknown = JSON.parse(row.source_key)
        return Array.isArray(value) ? value.map((item: unknown) => String(item)) : []
      } catch { return [] }
    })()
    const event = eventsBySourceId.get(row.source_key)
      ?? (parts[0] === undefined ? undefined : eventsBySourceId.get(parts[0]))
    const country = event?.country_code ?? null

    // 无源内 id 的行（`source_key` 不是数组）不并件：只看自己这条 key 有没有带码行。
    const resolvedByRelease = sourceIdOf(row.source_key) !== row.source_key
      && keyHasCodeRow.get(releaseKeyOfRow(row.source_key, row.raw_json)) === true

    let reason: string
    if (eventKind !== '' && eventKind !== 'economic-indicator') reason = 'unknown-event-type'
    else if (resolvedByRelease || event?.identity_kind === 'code') reason = 'stale'
    // 没有标准行：当年因缺国家被跳过，之后没人写回来——它不在等映射（没有行可挂）。
    else if (event === undefined) reason = 'no-standard-row'
    else if (country === null) reason = 'no-code'
    else {
      const mapped = parts[0] === undefined ? undefined : marketCalendarCountrySourceMappings[parts[0]]
      if (mapped !== undefined && mapped.metricKey.startsWith(`${country}.`)) reason = 'stale'
      else {
        const matches = [...new Set(byName.get(`${country}|${comparableName(name)}`) ?? [])]
        if (matches.length !== 1) reason = 'no-code'
        // 码已经认出来了（名字唯一命中）、缺的只是统计期 → `period-unresolved`：
        // 映射那一半做完了，缺的是源没给的那一半，不该算「未映射」。
        else reason = PERIOD_RULES.has(matches[0]!.split('.')[3] ?? '') ? 'no-code' : 'period-unresolved'
      }
    }
    if (reason === 'stale') { deletions.push(row.rowid); counts['已过期（删）'] = (counts['已过期（删）'] ?? 0) + 1 }
    else {
      counts[reason] = (counts[reason] ?? 0) + 1
      if (reason !== row.reason) updates.push({ rowid: row.rowid, reason })
    }
  }

  const report: UnmappedReasonReport = Object.freeze({
    scanned: rows.length, deleted: deletions.length, updated: updates.length, counts: Object.freeze(counts),
  })
  if (options?.dryRun === true) return report
  if (deletions.length === 0 && updates.length === 0) return report

  // **跑前备份**：整表复制一份，只建一次；第二次跑不再覆盖（否则备份会被自己的结果污染）。
  database.exec(`create table if not exists ${unmappedReasonBackupTable} as select * from ${unmappedTable}`)
  const remove = database.prepare(`delete from ${unmappedTable} where rowid = ?`)
  const relabel = database.prepare(`update ${unmappedTable} set reason = ? where rowid = ?`)
  database.exec('begin')
  try {
    for (const rowid of deletions) remove.run(rowid)
    for (const item of updates) relabel.run(item.reason, item.rowid)
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
  return report
}
