import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { goalOf } from '../workflow/postGenerationGoal'
import { createPublishBoardStore } from './publishBoardStore'
import {
  recentPublishedFromDataDir,
  recentPublishedPosts,
  type RecentPublishedPromptPost
} from './recentPublished'

const material = {
  itemId: 'news-1', title: 'BTC 算力新高', body: '正文素材', publishedAt: '2026-12-25T00:00:00.000Z'
}
const judgement = { state: 'available' as const, source: 'get_news_material' as const, itemId: 'news-1', text: '判读', message: '' }

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: 1_000 }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function addPublished(
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  id: string,
  title: string,
  body: string,
  updatedAt: number
): void {
  state.now = updatedAt
  store.openPost({ id, at: updatedAt - 100 })
  store.fillOpenedVersion({
    postId: id, version: 1, title, bodyJson: JSON.stringify({ paragraphs: [body] }),
    bodyText: body, contentHash: `hash-${id}`, origin: 'writer', editor: 'writer', now: updatedAt
  })
  store.setPostState(id, 'published', updatedAt)
}

describe('§9.27 最近已发纯读 recentPublished', () => {
  it('N=5 默认上限、倒序、旧版不混入；只取 published', () => {
    const { database, store, state } = seeded()
    for (let index = 0; index < 7; index += 1) {
      addPublished(store, state, `post-${index}`, `标题 ${index}`, `正文 ${index}。`, 10_000 + index)
    }
    // 改到 v2 后当前版本标题变了；旧 v1 不再出现。
    state.now = 30_000
    store.appendVersion({
      postId: 'post-6', version: 2, title: '标题 6 新版', bodyJson: JSON.stringify({ paragraphs: ['新版正文'] }),
      bodyText: '新版正文。', contentHash: 'hash-6-v2', origin: 'writer', editor: 'writer', now: 30_000
    })
    store.setPostState('post-6', 'published', 31_000)
    state.now = 31_002
    store.openPost({ id: 'writing-post', at: 31_000 })
    state.now = 31_003
    store.createPost({ id: 'discarded-post', originKind: 'news', originRef: 'x', state: 'discarded', now: 31_000 })
    const posts = recentPublishedPosts(database)
    expect(posts).toHaveLength(5)
    expect(posts.map((post) => post.title)).toEqual(['标题 6 新版', '标题 5', '标题 4', '标题 3', '标题 2'])
    expect(recentPublishedPosts(database, 2).map((post) => post.title)).toEqual(['标题 6 新版', '标题 5'])
  })

  it('首末句按标点与换行切分；标题 60/句子 80/摘录 240 截断加 …；表情去重最多 10 个、无表情空数组', () => {
    const { database, store, state } = seeded()
    const long = '长'.repeat(100)
    addPublished(store, state, 'long-post', '标'.repeat(80), `${long}。中间😅😭一段😅。\n${'长'.repeat(200)}`, 10_000)
    const [post] = recentPublishedPosts(database)
    expect(post!.title).toBe(`${'标'.repeat(60)}…`)
    expect(post!.firstSentence).toBe(`${'长'.repeat(80)}…`)
    expect(post!.lastSentence).toBe(`${'长'.repeat(80)}…`)
    expect(post!.excerpt.endsWith('…')).toBe(true)
    expect(Array.from(post!.excerpt).length).toBe(241)
    expect(post!.emojis).toEqual(['😅', '😭'])

    addPublished(store, state, 'plain-post', '无表情', '第一句！第二句？\n最后一句', 9_000)
    const plain = recentPublishedPosts(database).find((entry) => entry.title === '无表情')!
    expect(plain.firstSentence).toBe('第一句！')
    expect(plain.lastSentence).toBe('最后一句')
    expect(plain.emojis).toEqual([])
    expect(recentPublishedPosts(database).some((entry) => entry.title === '无表情')).toBe(true)
  })

  it('无已发帖/空库→空数组；查询抛错→空并 warn，不编旧帖', () => {
    const { database } = seeded()
    expect(recentPublishedPosts(database)).toEqual([])
    const warns: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const broken = new DatabaseSync(':memory:')
    const posts = recentPublishedPosts(broken, 5, (_level, event, fields) => { warns.push({ event, fields }) })
    expect(posts).toEqual([])
    expect(warns.some((entry) => entry.event === 'recent-published-read-failed')).toBe(true)
    expect(recentPublishedFromDataDir('/tmp/no-such-we-media-dir')).toEqual([])
  })

  it('生产读取 recentPublishedFromDataDir：只读 dataDir/publish-board.sqlite 取最近已发', () => {
    const dir = mkdtempSync(join(tmpdir(), 'recent-published-'))
    try {
      const db = openSqliteDatabase(join(dir, 'publish-board.sqlite'))
      const store = createPublishBoardStore(db, () => 5_000)
      addPublished(store, { now: 5_000 }, 'post-disk', '磁盘旧标题', '磁盘正文。', 5_000)
      db.close()
      const posts = recentPublishedFromDataDir(dir)
      expect(posts).toHaveLength(1)
      expect(posts[0]).toMatchObject({ title: '磁盘旧标题', firstSentence: '磁盘正文。', excerpt: '磁盘正文。' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('§9.27 开场「最近已发」块与注入', () => {
  const post = (overrides: Readonly<Partial<RecentPublishedPromptPost>> = {}): RecentPublishedPromptPost => ({
    title: '旧标题', firstSentence: '旧首句。', lastSentence: '旧末句。', emojis: ['😅'], excerpt: '旧摘录',
    ...overrides
  })

  it('无已发帖/空列表→整块不出现；取到→块含标题/首句/末句/表情/摘录与别重复提示', () => {
    const base = goalOf(material, { canglin: '苍鳞', snake: '巳蛇', writer: '墨鳞' }, judgement)
    expect(base).not.toContain('最近已发')
    expect(base).not.toContain('最近没有帖子')
    const withPosts = goalOf(material, { canglin: '苍鳞', snake: '巳蛇', writer: '墨鳞' }, judgement,
      undefined, undefined, undefined, 'material', [post(), post({ title: '第二篇', firstSentence: undefined, lastSentence: undefined, emojis: [], excerpt: '' })]
    )
    expect(withPosts).toContain('【最近已发（最近 2 篇，只作「别重复」的参考，不是本单事实、别照抄）】')
    expect(withPosts).toContain('1. 标题：旧标题 ｜首句：旧首句。 ｜末句：旧末句。 ｜表情：😅 ｜正文摘录：旧摘录')
    expect(withPosts).toContain('2. 标题：第二篇 ｜表情：无')
    expect(withPosts).toContain('别复用同一种固定感叹开头、金句/对仗结尾、同一个口头禅、同位置每篇挂表情')
    // 在判读之后、平台叫醒/规则读法说明之前。
    expect(withPosts.indexOf('【最近已发')).toBeGreaterThan(withPosts.indexOf('判读'))
    expect(withPosts.indexOf('【最近已发')).toBeLessThan(withPosts.indexOf('本单规则读法'))
  })
})
