import type { DatabaseSync } from 'node:sqlite'

/**
 * 发帖台三张表的**原地迁移**（2026-12-13 从 `publishBoardStore` 抽出：那个文件到 511 行、超 500 门禁）。
 *
 * 纪律一条都不变：**只加列、不 drop、不重建、不回填**；幂等（列已在就什么都不做）。
 * 抽出来只为体积；每条迁移背后的真机事故注释跟着函数一起搬，不删。
 */

export function migratePublishBoardColumns(database: DatabaseSync): void {
  // 旧库要先补列再建索引：`create index ... on publish_post(origin_ref)` 在缺列的旧表上会直接失败。
  migratePostCircleColumns(database)
  migrateVersionWriterColumns(database)
  migratePostGroupColumns(database)
  migratePostGroupRoomColumn(database)
}

/**
 * 旧库原地补「圈子/标的/受众」三列（2026-12-12 真机：库里没有 `circle` 列，
 * 插入直接报 `table publish_post has no column named circle`，稿发出去了、账一笔没有）。
 * 纪律同前：只加列、不 drop、不重建、不回填。
 */
export function migratePostCircleColumns(database: DatabaseSync): void {
  const names = new Set((database.prepare('pragma table_info(publish_post)').all() as ReadonlyArray<Record<string, unknown>>)
    .map((column) => String(column.name)))
  if (names.size === 0) return // 新库还没建表：交给下面的 create table
  const missing = [
    ['circle', 'text'], ['symbols_json', 'text'], ['audience_text', 'text'], ['origin_ref', 'text'],
    ['draft_source', "text not null default 'board'"], ['current_version', 'integer not null default 1']
  ] as const
  const todo = missing.filter(([name]) => !names.has(name))
  if (todo.length === 0) return
  database.exec('begin immediate')
  try {
    for (const [name, type] of todo) database.exec(`alter table publish_post add column ${name} ${type}`)
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

/**
 * 旧库原地补两列（2026-12-11）：`writer` 与 `writer_fallback`。
 *
 * 纪律与全仓一致：**只加列、不 drop、不重建**；幂等（列已在就什么都不做）。
 * 旧行读出时 `writer` 为空、`writer_fallback=0`——「不知道谁写的」与「巳蛇自己写的」在数据上同形，
 * 所以**不回填**：回填只能靠猜。
 */
/** 旧库原地补一帖一群两列（同上纪律：只加列、幂等、不回填）。 */
/**
 * 旧库原地补「群 id」一列（2026-12-13）：读群原文要按 id，按名读到的是同名别的群。
 * 纪律同前：只加列、不 drop、不重建、**不回填**——第一次按名读到 id 时才写回去。
 */
export function migratePostGroupRoomColumn(database: DatabaseSync): void {
  const names = new Set((database.prepare('pragma table_info(publish_post)').all() as ReadonlyArray<Record<string, unknown>>)
    .map((column) => String(column.name)))
  if (names.size === 0) return
  if (names.has('group_room_id')) return
  database.exec('begin immediate')
  try {
    database.exec('alter table publish_post add column group_room_id text')
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

export function migratePostGroupColumns(database: DatabaseSync): void {
  const names = new Set((database.prepare('pragma table_info(publish_post)').all() as ReadonlyArray<Record<string, unknown>>)
    .map((column) => String(column.name)))
  if (names.has('group_name') && names.has('group_fallback')) return
  database.exec('begin immediate')
  try {
    if (!names.has('group_name')) database.exec('alter table publish_post add column group_name text')
    if (!names.has('group_fallback')) database.exec('alter table publish_post add column group_fallback integer not null default 0')
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

export function migrateVersionWriterColumns(database: DatabaseSync): void {
  const columns = database.prepare('pragma table_info(publish_post_version)').all() as ReadonlyArray<Record<string, unknown>>
  const names = new Set(columns.map((column) => String(column.name)))
  if (names.has('writer') && names.has('writer_fallback')) return
  database.exec('begin immediate')
  try {
    if (!names.has('writer')) database.exec('alter table publish_post_version add column writer text')
    if (!names.has('writer_fallback')) {
      database.exec('alter table publish_post_version add column writer_fallback integer not null default 0')
    }
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

