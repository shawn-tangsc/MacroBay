import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import {
  newsMaterialFieldOf,
  type NewsMaterialRow,
  type NewsMaterialSource
} from '../contracts/newsMaterialFields'

/**
 * 新闻素材表（用户 2026-12-13 定）：**一行一个字段**，不存整段题面/答复。
 *
 * 这些值（谁最关心、经济影响、事件类、量级…）是深评的入参；深评取素材就是
 * `where item_id = ?`，拿到的直接是字段，不用再从整段文本里解析一遍。
 *
 * 硬约束：
 * 1. **没有 gzip / prompt / answer 列**——这是这张表存在的理由；
 * 2. 多值字段（实体、原文引句）一行一个值；同一批同字段用 `ordinal` 区分（主键含它），
 *    不拼串、不互相覆盖；
 * 3. 字段名必须在共享闭集里（`contracts/newsMaterialFields.ts`），不认的名字写库前就拒；
 * 4. 某问解析失败：落一行三个值全 NULL、`unit='failed:<码>'`，**不落原文**；
 * 5. 写失败由调用方兜住（只记诊断、不影响评分/判读结果）。
 */

export const NEWS_MATERIAL_SCHEMA_VERSION = 1

export type NewsMaterialStoredRow = Readonly<{
  itemId: string
  field: string
  source: NewsMaterialSource
  ordinal: number
  textValue?: string
  numValue?: number
  boolValue?: boolean
  unit?: string
  at: string
}>

/** 读口的结构化结果：单值进 `text`，多值进 `lists`，数字/布尔各归位。 */
export type NewsMaterials = Readonly<{
  text: Readonly<Record<string, string>>
  lists: Readonly<Record<string, readonly string[]>>
  numbers: Readonly<Record<string, number>>
  booleans: Readonly<Record<string, boolean>>
  sensitivity?: 'high' | 'medium' | 'low'
  /** 这批素材最近一次判读的时刻（行上 at 的最大值）；没有行就没有这个字段。 */
  judgedAt?: string
  failed: readonly Readonly<{ field: string; code: string }>[]
}>

const CREATE_TABLE_SQL = `
  create table if not exists news_material (
    item_id    text not null,
    field      text not null,
    source     text not null,
    ordinal    integer not null default 0,
    text_value text,
    num_value  real,
    bool_value integer,
    unit       text,
    at         text not null,
    primary key (item_id, field, source, at, ordinal)
  );
  create index if not exists news_material_item on news_material(item_id);
`

const SOURCES: readonly NewsMaterialSource[] = ['scoring', 'interpretation']

function assertRow(row: NewsMaterialRow): void {
  if (row.itemId.trim() === '') throw new Error('news-material-item-required')
  if (newsMaterialFieldOf(row.field) === undefined) throw new Error(`news-material-field-unknown:${row.field}`)
  if (!SOURCES.includes(row.source)) throw new Error(`news-material-source-unknown:${row.source}`)
  if (typeof row.at !== 'string' || row.at.trim() === '') throw new Error('news-material-at-required')
  const values = [row.textValue, row.numValue, row.boolValue].filter(value => value !== undefined)
  const failed = typeof row.unit === 'string' && row.unit.startsWith('failed:')
  if (failed) {
    if (values.length > 0) throw new Error('news-material-failed-row-has-value')
    return
  }
  if (values.length !== 1) throw new Error('news-material-row-needs-one-value')
}

export function createNewsMaterialStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db: DatabaseSync = openSqliteDatabase(filePath)
  db.exec('pragma journal_mode = wal;')
  db.exec(CREATE_TABLE_SQL)
  db.exec(`pragma user_version = ${NEWS_MATERIAL_SCHEMA_VERSION}`)

  const insert = db.prepare(`
    insert or replace into news_material
      (item_id, field, source, ordinal, text_value, num_value, bool_value, unit, at)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  return {
    /** 一次写入若干行；同一 (item, field, source, at) 内的多值用 ordinal 递增区分。 */
    append(rows: readonly NewsMaterialRow[]): number {
      if (rows.length === 0) return 0
      for (const row of rows) assertRow(row)
      const ordinals = new Map<string, number>()
      db.exec('begin immediate')
      try {
        for (const row of rows) {
          const key = `${row.itemId}\u0000${row.field}\u0000${row.source}\u0000${row.at}`
          const ordinal = ordinals.get(key) ?? 0
          ordinals.set(key, ordinal + 1)
          insert.run(
            row.itemId,
            row.field,
            row.source,
            ordinal,
            row.textValue ?? null,
            row.numValue ?? null,
            row.boolValue === undefined ? null : row.boolValue ? 1 : 0,
            row.unit ?? null,
            row.at
          )
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return rows.length
    },

    /**
     * 「这条新闻此前有没有写过判读侧的量级」（2026-12-19，到达提醒的「首次」判据）。
     *
     * 只回答**有没有**，不返回量级值：提醒侧读这个事实，不许自己去通知表反查「发过没」——
     * 平台的 `isActiveNotification` 会排除 dismissed/expired 的行，反查会把「读者点掉了」
     * 误读成「没发过」，于是同一条再弹一次。
     *
     * 判据落在写入侧：写入前问一次，`false` 才算「新到达」。
     */
    hasInterpretationMagnitude(itemId: string): boolean {
      const row = db.prepare(`
        select 1 as hit from news_material
         where item_id = ? and source = 'interpretation'
           and field in ('magnitude', 'magnitude_score', 'magnitude_s1', 'magnitude_s2', 'magnitude_s3', 'magnitude_s4', 'magnitude_s5')
         limit 1
      `).get(itemId)
      return row !== undefined
    },

    /** 按条目取全部素材行（多值已按 ordinal 展开，调用方不需要再解析）。 */
    listByItem(itemId: string): readonly NewsMaterialStoredRow[] {
      const rows = db.prepare(`
        select item_id, field, source, ordinal, text_value, num_value, bool_value, unit, at
          from news_material where item_id = ? order by field asc, ordinal asc
      `).all(itemId) as Array<Record<string, unknown>>
      return rows.map(row => ({
        itemId: String(row.item_id),
        field: String(row.field),
        source: String(row.source) as NewsMaterialSource,
        ordinal: Number(row.ordinal),
        ...(row.text_value == null ? {} : { textValue: String(row.text_value) }),
        ...(row.num_value == null ? {} : { numValue: Number(row.num_value) }),
        ...(row.bool_value == null ? {} : { boolValue: Number(row.bool_value) === 1 }),
        ...(row.unit == null ? {} : { unit: String(row.unit) }),
        at: String(row.at)
      }))
    }
  }
}

export type NewsMaterialStore = ReturnType<typeof createNewsMaterialStore>

/** 读口依赖的只有这一件事：按条目取行（测试可传内存实现）。 */
export type NewsMaterialStoreRead = Pick<NewsMaterialStore, 'listByItem'>

/**
 * 按条目读「素材对象」：单值进 text、多值进 lists、数字/布尔/敏感度各归位；
 * 失败行只进 `failed[]`（不混进值里）；一条素材行都没有就 `undefined`——不是空对象。
 */
export function readNewsMaterialsOf(store: NewsMaterialStoreRead, itemId: string): NewsMaterials | undefined {
  const rows = store.listByItem(itemId)
  if (rows.length === 0) return undefined
  const text: Record<string, string> = {}
  const lists: Record<string, string[]> = {}
  const numbers: Record<string, number> = {}
  const booleans: Record<string, boolean> = {}
  const failed: Array<{ field: string; code: string }> = []
  let sensitivity: 'high' | 'medium' | 'low' | undefined
  let judgedAt: string | undefined
  for (const row of rows) {
    if (judgedAt === undefined || row.at > judgedAt) judgedAt = row.at
    const definition = newsMaterialFieldOf(row.field)
    if (definition === undefined) continue
    if (row.textValue === undefined && row.numValue === undefined && row.boolValue === undefined) {
      // 失败行：`unit='failed:<码>'`，只报失败，不进任何值。
      if (typeof row.unit === 'string' && row.unit.startsWith('failed:')) {
        failed.push({ field: row.field, code: row.unit.slice('failed:'.length) })
      }
      continue
    }
    if (row.field === 'sensitivity') {
      if (row.textValue === 'high' || row.textValue === 'medium' || row.textValue === 'low') sensitivity = row.textValue
      continue
    }
    if (definition.multiple === true) {
      const value = row.textValue ?? (row.numValue === undefined ? undefined : String(row.numValue))
      if (value !== undefined) (lists[row.field] ??= []).push(value)
      continue
    }
    if (definition.kind === 'number') {
      if (row.numValue !== undefined) numbers[row.field] = row.numValue
      continue
    }
    if (definition.kind === 'boolean') {
      if (row.boolValue !== undefined) booleans[row.field] = row.boolValue
      continue
    }
    if (row.textValue !== undefined) text[row.field] = row.textValue
  }
  return {
    ...(judgedAt === undefined ? {} : { judgedAt }),
    text: Object.freeze(text),
    lists: Object.freeze(lists),
    numbers: Object.freeze(numbers),
    booleans: Object.freeze(booleans),
    ...(sensitivity === undefined ? {} : { sensitivity }),
    failed: Object.freeze(failed)
  }
}

/** 读口专用：打不开就当「没有素材」（不拖垮装配）。 */
export function createNewsMaterialStoreOrUndefined(filePath: string): NewsMaterialStore | undefined {
  try {
    return createNewsMaterialStore(filePath)
  } catch {
    return undefined
  }
}
