import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { latestNewsMaterialOf, MIN_POST_MATERIAL_CHARS, newsMaterialByItemIdOf } from './postGenerationMaterial'

/**
 * 「生成帖子」的素材读口（用户 2026-12-13：从现有新闻库捞一条）：
 * 1. 只认正文可用的、标题非空的；
 * 2. 取最新一条（published_at 倒序）；
 * 3. 查不到回 undefined——不拿旧闻凑、不编素材。
 */
function seeded(rows: ReadonlyArray<{
  itemId: string
  title: string | null
  publishedAt: string
  body: string | null
  state?: string
  bodySource?: string
}>) {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    create table news_document (
      item_id text primary key, source_id text not null, url text not null, fetched_at text not null,
      body_text text, body_chars integer not null, body_source text, state text not null
    );
    create table news_sentiment (
      item_id text not null, source_id text not null, published_at text not null, scored_at text not null,
      polarity text not null, strength integer, confidence integer not null, symbols_json text not null,
      reason_code text not null, engine text not null, caveats_json text not null, title text
    );
  `)
  for (const [index, row] of rows.entries()) {
    db.prepare(`insert into news_document (item_id, source_id, url, fetched_at, body_text, body_chars, body_source, state)
      values (?, 'news', 'https://example.com/a', '2026-12-13T00:00:00.000Z', ?, ?, ?, ?)`)
      .run(row.itemId, row.body, row.body === null ? 0 : row.body.length, row.bodySource ?? 'article', row.state ?? 'available')
    if (row.title === null) continue
    db.prepare(`insert into news_sentiment (item_id, source_id, published_at, scored_at, polarity, strength, confidence, symbols_json, reason_code, engine, caveats_json, title)
      values (?, 'news', ?, ?, 'neutral', 3, 60, '[]', 'news/scored', 'model', '[]', ?)`)
      .run(row.itemId, row.publishedAt, `2026-12-13T0${String(index)}:10:00.000Z`, row.title)
  }
  return db
}

const longBody = '正'.repeat(MIN_POST_MATERIAL_CHARS + 10)

describe('生成帖子的素材读口', () => {
  it('取最新一条可用的：标题、正文原文、出处都在', () => {
    const db = seeded([
      { itemId: 'old', title: '旧闻标题', publishedAt: '2026-12-12T01:00:00.000Z', body: longBody },
      { itemId: 'new', title: '新新闻标题', publishedAt: '2026-12-13T01:00:00.000Z', body: `${longBody}正文` }
    ])
    const material = latestNewsMaterialOf(db)
    expect(material?.itemId).toBe('new')
    expect(material?.title).toBe('新新闻标题')
    expect(material?.body).toContain('正文')
    expect(material?.publishedAt).toBe('2026-12-13T01:00:00.000Z')
  })

  it('正文太短 / 正文缺失 / 标题为空 / 正文状态不可用：都不算素材', () => {
    expect(latestNewsMaterialOf(seeded([
      { itemId: 'short', title: '短正文', publishedAt: '2026-12-13T01:00:00.000Z', body: '太短' }
    ]))).toBeUndefined()
    expect(latestNewsMaterialOf(seeded([
      { itemId: 'nobody', title: '没正文', publishedAt: '2026-12-13T01:00:00.000Z', body: null }
    ]))).toBeUndefined()
    expect(latestNewsMaterialOf(seeded([
      { itemId: 'notitle', title: null, publishedAt: '2026-12-13T01:00:00.000Z', body: longBody }
    ]))).toBeUndefined()
    expect(latestNewsMaterialOf(seeded([
      { itemId: 'failed', title: '取正文失败', publishedAt: '2026-12-13T01:00:00.000Z', body: longBody, state: 'failed' }
    ]))).toBeUndefined()
  })
})

describe('按素材 id 取原文（2026-12-14 真机：引用文本被截断，id 还在里面）', () => {
  it('① 有 id → 用库里的标题与正文全文，不用截断残文', () => {
    const full = '完整正文'.repeat(200)
    const db = seeded([{ itemId: 'item-binance-square-news:398483682207362', title: '真标题', publishedAt: '2026-12-13T16:03:10.107Z', body: full }])
    const material = newsMaterialByItemIdOf(db, ' item-binance-square-news:398483682207362 ')
    expect(material?.title).toBe('真标题')
    expect(material?.body).toBe(full)
    expect(material?.itemId).toBe('item-binance-square-news:398483682207362')
  })

  it('①b 原文含 Markdown / emoji / 多空行 / 全角 → 按 id 取回逐字相等（零处理）', () => {
    const raw = '## 发生了什么\n\n\n**粗体** 🚫　全角空格\n> 引用\n- 一\n- 二\n\n`行内`\n'
    const db = seeded([{ itemId: 'item-zero', title: '零处理标题', publishedAt: '2026-12-13T01:00:00.000Z', body: raw }])
    const material = newsMaterialByItemIdOf(db, 'item-zero')
    expect(material?.body).toBe(raw)
  })

  it('② 查不到这个 id → undefined（调用方回落引用正文，不猜）', () => {
    const db = seeded([{ itemId: 'other', title: '别的', publishedAt: '2026-12-13T01:00:00.000Z', body: longBody }])
    expect(newsMaterialByItemIdOf(db, 'item-not-exist')).toBeUndefined()
    expect(newsMaterialByItemIdOf(db, '')).toBeUndefined()
  })
})
