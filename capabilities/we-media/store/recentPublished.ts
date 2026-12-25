/**
 * §9.27 跨篇不重复上下文：发帖库已发成帖的最近 N 篇**事实实样**（只读、只放群开场词）。
 *
 * 只取 `publish_post.state='published'` 的当前版本；不读工作记录（改稿多版本会重复），
 * 不做口头禅/固定感叹词表提取——是否同模由写手/审稿模型自己看实样判断。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

/** 群开场给最近几篇（5–10 内单点可调）。 */
export const RECENT_PUBLISHED_PROMPT_LIMIT = 5

export type RecentPublishedPromptPost = Readonly<{
  title: string
  firstSentence?: string
  lastSentence?: string
  emojis: readonly string[]
  excerpt: string
}>

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void

function cutChars(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : text
}

function sentencesOf(body: string): readonly string[] {
  return (body.match(/[^。！？!?…\r\n]+[。！？!?…]*/gu) ?? [])
    .map((part) => part.trim())
    .filter((part) => part !== '')
}

function emojisOf(body: string): readonly string[] {
  const unique: string[] = []
  for (const match of body.matchAll(/\p{Extended_Pictographic}/gu)) {
    const ch = match[0]
    if (!unique.includes(ch)) unique.push(ch)
    if (unique.length >= 10) break
  }
  return Object.freeze(unique)
}

function promptPostOf(title: string, body: string): RecentPublishedPromptPost {
  const sentences = sentencesOf(body)
  const first = sentences[0]
  const last = sentences[sentences.length - 1]
  return Object.freeze({
    title: cutChars(title.trim(), 60),
    ...(first === undefined ? {} : { firstSentence: cutChars(first, 80) }),
    ...(last === undefined ? {} : { lastSentence: cutChars(last, 80) }),
    emojis: emojisOf(body),
    excerpt: cutChars(body.trim(), 240)
  })
}

/** 纯读：published 当前版本、按 updated_at 倒序最近 N 篇；查询抛错返回空并 warn。 */
export function recentPublishedPosts(
  database: DatabaseSync,
  limit: number = RECENT_PUBLISHED_PROMPT_LIMIT,
  log?: LogFn
): readonly RecentPublishedPromptPost[] {
  const n = Number.isFinite(limit) ? Math.max(1, Math.trunc(limit)) : RECENT_PUBLISHED_PROMPT_LIMIT
  try {
    const rows = database.prepare(
      `select v.title as title, v.body_text as body_text
         from publish_post p
         join publish_post_version v on v.post_id = p.id and v.version = p.current_version
        where p.state = 'published'
        order by p.updated_at desc, p.created_at desc, p.id asc
        limit ?`
    ).all(n) as ReadonlyArray<Record<string, unknown>>
    return Object.freeze(rows.map((row) => promptPostOf(String(row.title ?? ''), String(row.body_text ?? ''))))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (log !== undefined) log('warn', 'recent-published-read-failed', { message })
    else console.warn(JSON.stringify({ marker: 'recent-published-read-failed', message }))
    return Object.freeze([])
  }
}

/** 生产读取：用 dataDir 的 publish-board.sqlite 只读打开；无库/读失败返回空（不阻断建群写稿）。 */
export function recentPublishedFromDataDir(
  dataDir: string,
  limit: number = RECENT_PUBLISHED_PROMPT_LIMIT,
  log?: LogFn
): readonly RecentPublishedPromptPost[] {
  const path = join(dataDir, 'publish-board.sqlite')
  if (!existsSync(path)) return Object.freeze([])
  let database: DatabaseSync | undefined
  try {
    database = openSqliteDatabase(path, { readOnly: true })
    return recentPublishedPosts(database, limit, log)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (log !== undefined) log('warn', 'recent-published-read-failed', { message })
    else console.warn(JSON.stringify({ marker: 'recent-published-read-failed', message }))
    return Object.freeze([])
  } finally {
    try { database?.close() } catch { /* 读失败不影响生成 */ }
  }
}
