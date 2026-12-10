import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { publishBoardStates, toBoardState } from '../../../contracts/publishBoard'
import { createPublishBoardStore } from './publishBoardStore'

/**
 * 帖子三张表 + 写口（设计 §5.34、S20）。
 *
 * 核心一条：**写口判「能不能存」，不判「写得好不好」**（用户 2026-12-10）——
 * 那份 tag 数 0、标题 30 字、emoji 0 个的稿子必须成功入库；它若被拦，这条用例就红。
 */
function seeded() {
  const database = new DatabaseSync(':memory:')
  return { database, store: createPublishBoardStore(database, () => 1_000) }
}

const draftWithNothingToItsName = {
  title: '卧槽这句话一共有整整三十个字而且没有任何表情符号用来证明写口不判好不好',
  bodyJson: JSON.stringify({ blocks: [] }),
  bodyText: '标题就是这么长，正文里一个标签都没有，也没有任何表情。',
  contentHash: 'hash-tag0',
  origin: 'writer' as const,
  editor: 'writer' as const
}

describe('发帖看板存储', () => {
  it('tag 数 0、标题 30 字、emoji 0 个的稿子照样入库（写口不判好坏）', () => {
    const { database, store } = seeded()
    store.createPost({ id: 'post-1', originKind: 'news', originRef: 'item-1', now: 1_000 })
    expect(store.appendVersion({ postId: 'post-1', version: 1, ...draftWithNothingToItsName })).toBe('written')

    const row = database.prepare('select title, body_text from publish_post_version').get() as Record<string, unknown>
    expect(String(row.title)).toBe(draftWithNothingToItsName.title)
    expect(String(row.body_text)).toContain('正文里一个标签都没有')
    expect(store.listPosts()).toHaveLength(1)
  })

  it('入口四样随帖子快照：圈子与标的触发源带了就落，之后只读', () => {
    const { database, store } = seeded()
    store.createPost({
      id: 'post-1', originKind: 'news', originRef: 'item-1',
      circle: 'crypto', symbols: ['SOL', 'USDC']
    })
    const row = database.prepare('select circle, symbols_json from publish_post where id = ?').get('post-1') as Record<string, unknown>
    expect(row.circle).toBe('crypto')
    expect(JSON.parse(String(row.symbols_json))).toEqual(['SOL', 'USDC'])
  })

  it('一帖一行、一版一行：(post_id,version) 重复追加返回 existing，不覆盖', () => {
    const { database, store } = seeded()
    store.createPost({ id: 'post-1', originKind: 'news' })
    store.appendVersion({ postId: 'post-1', version: 1, ...draftWithNothingToItsName })
    expect(store.appendVersion({
      postId: 'post-1', version: 1, ...draftWithNothingToItsName, title: '改过的标题', contentHash: 'hash-v2'
    })).toBe('existing')

    const counts = database.prepare(
      'select (select count(*) from publish_post) as posts, (select count(*) from publish_post_version) as versions'
    ).get() as Record<string, unknown>
    expect(counts).toEqual({ posts: 1, versions: 1 })
    // 旧版不被覆盖：库里还是原来那个标题。
    const row = database.prepare('select title from publish_post_version where version = 1').get() as Record<string, unknown>
    expect(String(row.title)).toBe(draftWithNothingToItsName.title)
  })

  it('证据一条一行，能逐条读回来', () => {
    const { store } = seeded()
    store.createPost({ id: 'post-1', originKind: 'news' })
    store.appendVersion({
      postId: 'post-1', version: 1, ...draftWithNothingToItsName,
      evidence: [
        { kind: 'fact', tokenRef: 'fig-1', refId: 'fact-btc', asOf: 900, snapshotHash: 'snap-1' },
        { kind: 'quote', refId: 'item-9', scoredAt: 950, quote: '原文一句' }
      ]
    })
    const view = store.getPost('post-1')!
    expect(view.evidence).toHaveLength(2)
    expect(view.evidence[0]).toMatchObject({ seq: 1, kind: 'fact', tokenRef: 'fig-1', refId: 'fact-btc' })
    expect(view.evidence[1]).toMatchObject({ seq: 2, kind: 'quote', quote: '原文一句' })
  })

  it('读口对外只给七态，数据层原始值不透出', () => {
    const { store } = seeded()
    store.createPost({ id: 'post-1', originKind: 'news', state: 'ready' })
    store.appendVersion({ postId: 'post-1', version: 1, ...draftWithNothingToItsName })

    const [summary] = store.listPosts()
    expect(summary!.boardState).toBe('reviewable')
    expect(publishBoardStates).toContain(summary!.boardState)
    // 数据层原值仍在行里（内部用），但界面读的那一格是映射后的七态。
    expect(summary!.state).toBe('ready')
    expect(toBoardState(summary!.state)).toBe(summary!.boardState)
  })

  it('身份随版本存：换一位身份就是新版本，旧版不被覆盖', () => {
    const { store } = seeded()
    store.createPost({ id: 'post-1', originKind: 'news' })
    store.appendVersion({
      postId: 'post-1', version: 1, ...draftWithNothingToItsName,
      personaText: '我这种把稳定币放链上的人',
      personaJson: JSON.stringify({ template: 'holder', subject: 'USDC', concerne: '迁移日' })
    })
    store.appendVersion({
      postId: 'post-1', version: 2, ...draftWithNothingToItsName, contentHash: 'hash-v2',
      personaText: '我这种拿 SOL 的人',
      personaJson: JSON.stringify({ template: 'holder', subject: 'SOL', concerne: '2027 交付日' })
    })
    expect(store.getPost('post-1', 1)!.version.personaText).toBe('我这种把稳定币放链上的人')
    expect(store.getPost('post-1')!.version.personaText).toBe('我这种拿 SOL 的人')
  })

  it('尝试记录：recent 按时间倒序，byJudgment 反查同一条判断的几次尝试', () => {
    const { database, store } = seeded()
    store.createPost({ id: 'post-1', originKind: 'news' })
    store.appendVersion({ postId: 'post-1', version: 1, ...draftWithNothingToItsName, judgment: '抗量子是机构入场券' })
    const insert = database.prepare(
      `insert into publish_delivery_attempt (post_id, version, channel_id, attempt_no, at, result, failure_code)
       values (?, ?, ?, ?, ?, ?, ?)`
    )
    insert.run('post-1', 1, 'tg-1', 1, 10, 'failed', 'timeout')
    insert.run('post-1', 1, 'tg-1', 2, 20, 'sent', null)

    expect(store.recentAttempts().map((row) => row.result)).toEqual(['sent', 'failed'])
    expect(store.attemptsByJudgment('抗量子是机构入场券')).toHaveLength(2)
  })
})
