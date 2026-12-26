import type { DatabaseSync } from 'node:sqlite'

import type { PostBoardListCounts, PostBoardListData, PostBoardListRow } from '../contracts/postBoardList'
import { toBoardState, type PublishPostState } from '../contracts/publishBoard'
import { writerDisplayName } from '../agents/writerNames'
import { realGroupNameOfPostId } from '../contracts/postGroupName'

function optionalString(value: unknown): string | undefined {
  return value === null || value === undefined || value === '' ? undefined : String(value)
}

function isoOf(value: unknown): string {
  const ms = Number(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : ''
}

function countsOf(database: DatabaseSync): PostBoardListCounts {
  const rows = database.prepare(
    `select state, count(*) as n from publish_post
      where state in ('writing', 'ready', 'published')
      group by state`
  ).all() as ReadonlyArray<Record<string, unknown>>
  let drafting = 0
  let ready = 0
  let published = 0
  for (const row of rows) {
    const n = Number(row.n ?? 0)
    if (row.state === 'writing') drafting = n
    if (row.state === 'ready') ready = n
    if (row.state === 'published') published = n
  }
  return Object.freeze({ drafting, ready, published })
}

/**
 * 发帖两列只读查询（§9.34）：只读 `writing` / `ready` / `published` 三态。
 * 行按更新时间倒序；`counts` 用 SQL 计数（不是 rows.length）；不返回正文全文。
 */
export function listPublishBoardPosts(database: DatabaseSync): PostBoardListData {
  const rows = database.prepare(
    `select p.id, p.state, p.created_at, p.updated_at, p.group_name,
            v.title, v.body_text, v.writer
       from publish_post p
       left join publish_post_version v on v.post_id = p.id and v.version = p.current_version
      where p.state in ('writing', 'ready', 'published')
      order by p.updated_at desc, p.created_at desc, p.id asc`
  ).all() as ReadonlyArray<Record<string, unknown>>
  const list: PostBoardListRow[] = rows.map((row) => {
    const state = row.state as PublishPostState
    const boardState = toBoardState(state)
    const bodyText = String(row.body_text ?? '')
    const storedGroupName = optionalString(row.group_name)
    // 旧在编行 group_name 为空：按 postId 回退解析（只服务在编标题占位；已发旧行不新增群名 chip）。
    const groupName = storedGroupName ?? ((boardState === 'drafting' || boardState === 'ready') ? realGroupNameOfPostId(String(row.id)) : undefined)
    const writerName = writerDisplayName(row.writer)
    return Object.freeze({
      postId: String(row.id),
      boardState,
      title: String(row.title ?? ''),
      bodyChars: [...bodyText].length,
      ...(groupName === undefined ? {} : { groupName }),
      ...(writerName === undefined ? {} : { writerName }),
      updatedAt: isoOf(row.updated_at),
      createdAt: isoOf(row.created_at)
    })
  })
  return Object.freeze({ rows: Object.freeze(list), counts: countsOf(database) })
}
