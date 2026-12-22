/**
 * 「生成帖子」的素材：从**现有新闻库**捞一条最新可用的新闻（标题 + 正文原文）。
 *
 * 口径（用户 2026-12-13：输入素材从现有新闻库里捞一条）：
 * 1. 只认正文可用的：`news_document.state='available'` 且正文字数够写一帖（>= 400 字），
 *    `list-summary` 那种摘要也认（它是当时拿到的全部信息，正文块会写清来源）；
 * 2. 标题要有：没有标题的条目不能当「关于〈…〉的帖子」的对象，跳过；
 * 3. 取最新：按 `published_at` 倒序取第一条，取不到就回 undefined——**不编素材、不拿旧闻凑**。
 *
 * 只读：打开库时 `readOnly`，不写新闻库。
 */
import { join } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

export type PostGenerationMaterial = Readonly<{
  itemId: string
  title: string
  body: string
  url?: string
  publishedAt: string
  /** 正文是从哪条路取到的（article / search-result / list-summary）；旧行缺席。 */
  bodySource?: string
}>

const NEWS_DATABASE_FILE = 'intelligence-news-sentiment.sqlite'
/** 太短的正文写不成一帖：400 字是「够说明一件事」的下限（不做内容判断，只挡空壳）。 */
export const MIN_POST_MATERIAL_CHARS = 400

/**
 * 频道那条路显式传进来的素材（2026-12-14）：标题、正文、**素材 id** 与发布时间原样收下。
 * 不猜、不自己挑一条；id 带不到就空着，后面按「标题＋发布时间」匹配，再不中如实写「没有 id」。
 */
export function materialFromChannelRequest(request: Readonly<{
  title: string
  body: string
  itemId?: string
  publishedAt?: string
  url?: string
}>): PostGenerationMaterial {
  const url = request.url?.trim() ?? ''
  return Object.freeze({
    itemId: request.itemId?.trim() ?? '',
    title: request.title.trim(),
    body: request.body.trim(),
    publishedAt: request.publishedAt?.trim() ?? '',
    ...(url === '' ? {} : { url })
  })
}

/**
 * 这一单的素材：频道那条路显式传（有 id 就以库里原文为准，引用的文本可能被截断），
 * 殿按钮从库里取最新一条。**只做取材，不判够不够**（够不够由 `materialUsableOf` 一处判）。
 */
export function channelMaterialOf(input: Readonly<{
  request?: Readonly<{ title: string; body: string; itemId?: string; publishedAt?: string; url?: string }>
  injected?: PostGenerationMaterial
  database?: import('node:sqlite').DatabaseSync
  dataDir: string
}>): PostGenerationMaterial | undefined {
  const { request } = input
  if (request === undefined) return input.injected ?? readLatestNewsMaterial(input.dataDir)
  const explicit = materialFromChannelRequest(request)
  if (explicit.itemId === '') return explicit
  const byId = input.database === undefined
    ? readNewsMaterialByItemId(input.dataDir, explicit.itemId)
    : newsMaterialByItemIdOf(input.database, explicit.itemId)
  return byId ?? explicit
}

/** 门槛只剩一条（2026-12-14）：正文或链接任意一样在，就跑；两样都空才是真没料。 */
export function materialUsableOf(material: PostGenerationMaterial | undefined): material is PostGenerationMaterial {
  return material !== undefined && (material.body.trim() !== '' || material.url !== undefined)
}

/** 素材来源三态：有 id 走 news、贴文本走 quoted、只给链接走 external（老行按有 id／有正文推）。 */
export function materialSourceOf(
  material: PostGenerationMaterial,
  explicit?: 'news' | 'quoted' | 'external'
): 'news' | 'quoted' | 'external' {
  if (explicit !== undefined) return explicit
  if (material.itemId !== '') return 'news'
  return material.body.trim() !== '' ? 'quoted' : 'external'
}

export function newsDatabasePathOf(dataDir: string): string {
  return join(dataDir, NEWS_DATABASE_FILE)
}

export function latestNewsMaterialOf(database: import('node:sqlite').DatabaseSync): PostGenerationMaterial | undefined {
  const row = database.prepare(`
    select s.item_id as itemId, s.title as title, s.published_at as publishedAt,
           d.url as url, d.body_text as body, d.body_source as bodySource
      from news_sentiment s
      join news_document d on d.item_id = s.item_id
     where d.state = 'available'
       and coalesce(d.body_chars, 0) >= ?
       and s.title is not null
       and trim(s.title) <> ''
       and d.body_text is not null
       and trim(d.body_text) <> ''
     order by s.published_at desc, s.scored_at desc
     limit 1
  `).get(MIN_POST_MATERIAL_CHARS) as Record<string, unknown> | undefined
  if (row === undefined) return undefined
  const title = String(row.title ?? '').trim()
  // 零处理（用户 2026-12-14）：正文原样返回，只判空，不 trim、不规范化。
  const body = String(row.body ?? '')
  if (title === '' || body.trim() === '') return undefined
  const url = typeof row.url === 'string' ? row.url.trim() : ''
  return Object.freeze({
    itemId: String(row.itemId ?? ''),
    title,
    body,
    publishedAt: String(row.publishedAt ?? ''),
    ...(url === '' ? {} : { url }),
    ...(typeof row.bodySource === 'string' && row.bodySource !== '' ? { bodySource: row.bodySource } : {})
  })
}

/**
 * 按素材 id 取这一条的原文（2026-12-14 真机：引用的那段文本被截断，id 却一直在里面）。
 * 拿到 id 就以库里的标题/正文为准——不拿被截断的残文当素材；查不到回 undefined。
 */
export function newsMaterialByItemIdOf(database: import('node:sqlite').DatabaseSync, itemId: string): PostGenerationMaterial | undefined {
  const id = itemId.trim()
  if (id === '') return undefined
  const row = database.prepare(`
    select s.item_id as itemId, s.title as title, s.published_at as publishedAt,
           d.url as url, d.body_text as body, d.body_source as bodySource
      from news_sentiment s
      join news_document d on d.item_id = s.item_id
     where s.item_id = ?
       and d.state = 'available'
       and s.title is not null
       and trim(s.title) <> ''
       and d.body_text is not null
       and trim(d.body_text) <> ''
     limit 1
  `).get(id) as Record<string, unknown> | undefined
  if (row === undefined) return undefined
  const title = String(row.title ?? '').trim()
  // 零处理（用户 2026-12-14）：正文原样返回，只判空，不 trim、不规范化。
  const body = String(row.body ?? '')
  if (title === '' || body.trim() === '') return undefined
  const url = typeof row.url === 'string' ? row.url.trim() : ''
  return Object.freeze({
    itemId: String(row.itemId ?? '').trim(),
    title,
    body,
    publishedAt: String(row.publishedAt ?? ''),
    ...(url === '' ? {} : { url }),
    ...(typeof row.bodySource === 'string' && row.bodySource !== '' ? { bodySource: row.bodySource } : {})
  })
}

/** 打开新闻库按 id 取一条；库打不开/查不到都回 undefined（调用方回落引用正文，不猜）。 */
export function readNewsMaterialByItemId(dataDir: string, itemId: string): PostGenerationMaterial | undefined {
  let database: import('node:sqlite').DatabaseSync | undefined
  try {
    database = openSqliteDatabase(newsDatabasePathOf(dataDir), { readOnly: true })
    return newsMaterialByItemIdOf(database, itemId)
  } catch {
    return undefined
  } finally {
    try {
      database?.close()
    } catch {
      // 同上：关不掉不影响读到的结果。
    }
  }
}

/** 打开新闻库取一条素材；库打不开/查不到都回 undefined（由调用方如实报「没有可用原文」）。 */
export function readLatestNewsMaterial(dataDir: string): PostGenerationMaterial | undefined {
  let database: import('node:sqlite').DatabaseSync | undefined
  try {
    database = openSqliteDatabase(newsDatabasePathOf(dataDir), { readOnly: true })
    return latestNewsMaterialOf(database)
  } catch {
    return undefined
  } finally {
    try {
      database?.close()
    } catch {
      // 关不掉不影响读到的结果；不在这里吞掉调用方的判断。
    }
  }
}
