import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore } from './publishBoardStore'

/**
 * 发帖两列只读列表（技术方案 §二·五 S1.1）：
 * - 只返回 `writing` / `published` 两态（界面七态的 drafting / published）；
 * - 按更新时间倒序；`updatedAt`/`createdAt` 是 ISO UTC 瞬时；
 * - 不返回正文全文；字数服务侧按 Unicode 码点算一次；空稿是空串与 0；
 * - 写手按角色表映射为显示名（`墨鳞`），映射不到不透出内部 id；
 * - `counts` 用 SQL 计数（不是 rows.length），两列各自计数。
 */
function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => 1_000)
  return { database, store }
}

describe('发帖两列只读列表', () => {
  it('只返回 writing / ready / published，按更新时间倒序，字段与状态投影正确', () => {
    const { store } = seeded()
    store.createPost({ id: 'p-draft', originKind: 'reader', state: 'writing', now: 100 })
    store.createPost({ id: 'p-news', originKind: 'news', originRef: 'news-1', state: 'published', groupName: '发稿·13:44', now: 300 })
    store.appendVersion({
      postId: 'p-news', version: 1, title: '标题一行', bodyJson: '[]', bodyText: 'a😳b',
      contentHash: 'h-news', writer: 'publish-writer-molin', origin: 'writer', editor: 'writer', now: 400
    })
    // 不在这两态里的行不进列表（虽然七态投影不同，本读口只接两列）。
    store.createPost({ id: 'p-ready', originKind: 'reader', state: 'ready', now: 500 })
    store.createPost({ id: 'p-proposed', originKind: 'reader', state: 'proposed', now: 200 })
    store.createPost({ id: 'p-rejected', originKind: 'reader', state: 'rejected', now: 600 })

    const data = store.listBoardPosts()
    expect(data.rows.map((row) => row.postId)).toEqual(['p-ready', 'p-news', 'p-draft'])
    expect(data.counts).toEqual({ drafting: 1, ready: 1, published: 1 })

    expect(data.rows[0]).toMatchObject({ postId: 'p-ready', boardState: 'ready', title: '', bodyChars: 0 })
    expect(data.rows[1]).toEqual({
      postId: 'p-news',
      boardState: 'published',
      title: '标题一行',
      bodyChars: 3,
      groupName: '发稿·13:44',
      writerName: '墨鳞',
      updatedAt: new Date(400).toISOString(),
      createdAt: new Date(300).toISOString()
    })
    expect('bodyText' in data.rows[1]!).toBe(false)

    expect(data.rows[2]).toEqual({
      postId: 'p-draft',
      boardState: 'drafting',
      title: '',
      bodyChars: 0,
      updatedAt: new Date(100).toISOString(),
      createdAt: new Date(100).toISOString()
    })
    expect('groupName' in data.rows[2]!).toBe(false)
    expect('writerName' in data.rows[2]!).toBe(false)
  })

  it('旧在编行 group_name 为空时按 postId 回退解析群名；已发旧行不因回退新增群名', () => {
    const { database, store } = seeded()
    store.createPost({ id: 'postgen:巳蛇 · 生成帖子 · 旧新闻 08:39:32@2026-12-25T00:39:32.000Z', originKind: 'reader', state: 'writing', now: 100 })
    store.createPost({ id: 'postgen:巳蛇 · 生成帖子 · 已发旧新闻 08:39:32@2026-12-25T00:39:32.000Z', originKind: 'reader', state: 'published', now: 200 })
    store.createPost({ id: 'post-old-nonpostgen', originKind: 'reader', state: 'writing', now: 300 })
    const rows = new Map(store.listBoardPosts().rows.map((row) => [row.postId, row]))
    expect(rows.get('postgen:巳蛇 · 生成帖子 · 旧新闻 08:39:32@2026-12-25T00:39:32.000Z')?.groupName)
      .toBe('巳蛇 · 生成帖子 · 旧新闻 08:39:32')
    expect(rows.get('postgen:巳蛇 · 生成帖子 · 已发旧新闻 08:39:32@2026-12-25T00:39:32.000Z')?.groupName).toBeUndefined()
    expect(rows.get('post-old-nonpostgen')?.groupName).toBeUndefined()
    // 开单写入后 shared parse 存库：直接查库确认旧行仍为 null 不被读口回写。
    const raw = database.prepare('select group_name from publish_post where id = ?').get('postgen:巳蛇 · 生成帖子 · 旧新闻 08:39:32@2026-12-25T00:39:32.000Z') as Record<string, unknown>
    expect(raw.group_name).toBeNull()
  })

  it('开单即落行（空 v1）：列表里出现 drafting 空稿，字数 0 且不编造内容', () => {
    const { store } = seeded()
    store.openPost({ id: 'post-opened', at: 2_000 })
    const data = store.listBoardPosts()
    expect(data.counts).toEqual({ drafting: 1, ready: 0, published: 0 })
    expect(data.rows).toHaveLength(1)
    expect(data.rows[0]).toMatchObject({
      postId: 'post-opened',
      boardState: 'drafting',
      title: '',
      bodyChars: 0
    })
  })

  it('未知写手不把内部 id 透上屏（省略 writerName，由界面按空处理）', () => {
    const { store } = seeded()
    store.createPost({ id: 'p-unknown-writer', originKind: 'reader', state: 'published', now: 100 })
    store.appendVersion({
      postId: 'p-unknown-writer', version: 1, title: '标题', bodyJson: '[]', bodyText: '正文',
      contentHash: 'h', writer: 'publish-writer-unknown', origin: 'writer', editor: 'writer', now: 200
    })
    const row = store.listBoardPosts().rows[0]!
    expect('writerName' in row).toBe(false)
  })
})
