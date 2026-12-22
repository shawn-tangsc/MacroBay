import type { DatabaseSync } from 'node:sqlite'

import type { PostBoardListCounts, PostBoardListData, PostBoardListRow } from '../contracts/postBoardList'
import { toBoardState, type PublishPostState } from '../contracts/publishBoard'
import { weMediaRoleRows } from '../agents/roles'

function optionalString(value: unknown): string | undefined {
  return value === null || value === undefined || value === '' ? undefined : String(value)
}

function isoOf(value: unknown): string {
  const ms = Number(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : ''
}

/**
 * 写手是 `publish-writer-*` 时按角色表映射显示名（`zh`，如「墨鳞」）；空没有写手；
 * 映射不到不把内部 id 透到屏上（省略 writerName，由界面按「空」处理）。
 * 写手显示名的最终口径（角色名/原记录）若产品另定，只改这一处。
 */
function writerNameOf(writer: unknown): string | undefined {
  const raw = optionalString(writer)
  if (raw === undefined) return undefined
  const role = weMediaRoleRows.find((row) => row.agentId === raw)
  return role === undefined ? undefined : role.zh
}

function countsOf(database: DatabaseSync): PostBoardListCounts {
  const rows = database.prepare(
    `select state, count(*) as n from publish_post
      where state in ('writing', 'published')
      group by state`
  ).all() as ReadonlyArray<Record<string, unknown>>
  let drafting = 0
  let published = 0
  for (const row of rows) {
    const n = Number(row.n ?? 0)
    if (row.state === 'writing') drafting = n
    if (row.state === 'published') published = n
  }
  return Object.freeze({ drafting, published })
}

/**
 * 发帖两列只读查询（技术方案 §二·五 S1.1）：只读 `writing` / `published` 两态。
 * 行按更新时间倒序；`counts` 用 SQL 计数（不是 rows.length）；不返回正文全文。
 */
export function listPublishBoardPosts(database: DatabaseSync): PostBoardListData {
  const rows = database.prepare(
    `select p.id, p.state, p.created_at, p.updated_at, p.group_name,
            v.title, v.body_text, v.writer
       from publish_post p
       left join publish_post_version v on v.post_id = p.id and v.version = p.current_version
      where p.state in ('writing', 'published')
      order by p.updated_at desc, p.created_at desc, p.id asc`
  ).all() as ReadonlyArray<Record<string, unknown>>
  const list: PostBoardListRow[] = rows.map((row) => {
    const state = row.state as PublishPostState
    const bodyText = String(row.body_text ?? '')
    const groupName = optionalString(row.group_name)
    const writerName = writerNameOf(row.writer)
    return Object.freeze({
      postId: String(row.id),
      boardState: toBoardState(state),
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
