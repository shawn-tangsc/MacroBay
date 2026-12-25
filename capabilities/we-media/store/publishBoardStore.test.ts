import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { publishBoardStates, toBoardState } from '../contracts/publishBoard'
import { createPublishBoardSchema, createPublishBoardStore } from './publishBoardStore'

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

describe('开单即落行（2026-12-13 用户截图：进行中的单打开是「数据未上报」）', () => {
  const rowCount = (database: DatabaseSync, table: string): number =>
    Number((database.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n)

  it('开单就把 post 行与 v1 空版本建出来，state=writing、origin_ref 是完整单号', () => {
    const { database, store } = seeded()
    expect(store.openPost({ id: 'post-x-20261213', at: 2_000 })).toBe('opened')
    const post = store.getPost('post-x-20261213')!
    expect(post.state).toBe('writing')
    expect(post.originRef).toBe('post-x-20261213')
    // 版本行也在：留痕（timeline）才有地方写，否则 setVersionTraces 命中 0 行。
    expect(store.getVersionTraces('post-x-20261213', 1)).not.toBeNull()
    expect(rowCount(database, 'publish_post')).toBe(1)
  })

  it('重复开单不覆盖：第二次返回 existing，行数与创建时刻都不变', () => {
    const { database, store } = seeded()
    store.openPost({ id: 'post-y-20261213', at: 2_000 })
    expect(store.openPost({ id: 'post-y-20261213', at: 9_999 })).toBe('existing')
    expect(rowCount(database, 'publish_post')).toBe(1)
    expect(store.getPost('post-y-20261213')!.state).toBe('writing')
  })

  it('2026-12-13 回归：投递 sent 之后状态落到 published，且不许被后来的 ready 退回去', () => {
    const { store } = seeded()
    store.openPost({ id: 'post-regress-20261213', at: 2_000 })
    store.setPostState('post-regress-20261213', 'ready', 2_500)
    store.appendAttempt({ postId: 'post-regress-20261213', version: 1, attemptedAt: 3_000, channelId: 'channel:enabled-targets', result: 'sent', attemptNo: 1 })
    store.setPostState('post-regress-20261213', 'published', 3_000)
    expect(store.getPost('post-regress-20261213')!.state).toBe('published')
    // 收尾那一步又把 ready 写回来——账上已经 sent，状态不许倒退。
    store.setPostState('post-regress-20261213', 'ready', 3_100)
    expect(store.getPost('post-regress-20261213')!.state).toBe('published')
  })

  it('逐步写 timeline 之后发出去：补全这一版、不丢 timeline、post 仍一行、attempt 一行', () => {
    const { database, store } = seeded()
    store.openPost({ id: 'post-z-20261213', at: 2_000 })
    store.setVersionTraces('post-z-20261213', 1, { timeline: [{ at: 2_100, step: '建群', ms: 0, outcome: 'ok' }] })
    expect(store.setPostState('post-z-20261213', 'ready', 2_500)).toBe('updated')
    // 发布那一刻：旧写法是 createPost + appendVersion，开单之后两者都会撞「已经在」。
    expect(store.appendVersion({ postId: 'post-z-20261213', version: 1, title: '', bodyJson: '[]', bodyText: '', contentHash: '', origin: 'writer', editor: 'writer', now: 3_000 })).toBe('existing')
    expect(store.fillOpenedVersion({ postId: 'post-z-20261213', version: 1, title: '标题一行', bodyJson: JSON.stringify({ paragraphs: ['正文'] }), bodyText: '正文', contentHash: 'h1', origin: 'writer', editor: 'writer', now: 3_000 })).toBe('filled')
    store.appendAttempt({ postId: 'post-z-20261213', version: 1, attemptedAt: 3_000, channelId: 'channel:enabled-targets', result: 'sent', attemptNo: 1 })
    store.setPostState('post-z-20261213', 'published', 3_000)

    const post = store.getPost('post-z-20261213')!
    expect(post.state).toBe('published')
    expect(post.version.title).toBe('标题一行')
    // timeline 没被补全动作冲掉（fillOpenedVersion 不碰 segment_positions_json）。
    expect((store.getVersionTraces('post-z-20261213', 1) as { timeline: unknown[] }).timeline).toHaveLength(1)
    expect(rowCount(database, 'publish_post')).toBe(1)
    expect(rowCount(database, 'publish_post_version')).toBe(1)
    expect(rowCount(database, 'publish_delivery_attempt')).toBe(1)
  })
})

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

  it('群名可查可改：别的单占用的名字查得到，重放换新群名改得动（旧群一个字不碰）', () => {
    const { database, store } = seeded()
    store.createPost({ id: 'post-a', originKind: 'news', originRef: 'item-a', groupName: '发稿·申猴重点舆情 00:24', now: 1_000 })
    store.createPost({ id: 'post-b', originKind: 'news', originRef: 'item-b', now: 1_000 })
    store.appendVersion({ postId: 'post-b', version: 1, ...draftWithNothingToItsName })
    expect(store.listGroupNames()).toEqual(['发稿·申猴重点舆情 00:24'])
    const kept = database.prepare('select group_name from publish_post where id = ?').get('post-a') as Record<string, unknown>
    expect(String(kept.group_name)).toBe('发稿·申猴重点舆情 00:24')

    store.setGroupName('post-b', '发稿·申猴重点舆情 00:24-07', 2_000)
    expect(store.getPost('post-b')!.groupName).toBe('发稿·申猴重点舆情 00:24-07')
    expect([...store.listGroupNames()].sort()).toEqual(['发稿·申猴重点舆情 00:24', '发稿·申猴重点舆情 00:24-07'])
    const row = database.prepare('select updated_at from publish_post where id = ?').get('post-b') as Record<string, unknown>
    expect(Number(row.updated_at)).toBe(2_000)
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

  it('写手与保底两位：派给写手就记 writer，退回巳蛇就记 writer_fallback=1', () => {
    const { store } = seeded()
    store.createPost({ id: 'post-1', originKind: 'news' })
    store.appendVersion({
      postId: 'post-1', version: 1, ...draftWithNothingToItsName,
      writer: 'publish-writer-qinglin', writerFallback: 0
    })
    store.appendVersion({
      postId: 'post-1', version: 2, ...draftWithNothingToItsName, contentHash: 'hash-v2', writerFallback: 1
    })
    expect(store.getPost('post-1', 1)!.version).toMatchObject({ writer: 'publish-writer-qinglin', writerFallback: 0 })
    // 退回时没有 writer（是巳蛇自己写的），只有 fallback 标记。
    expect(store.getPost('post-1', 2)!.version).toMatchObject({ writerFallback: 1 })
  })

  it('一帖一群两列：建成的群名与「没用群」的标记都能读出来', () => {
    const { store } = seeded()
    store.createPost({ id: 'post-1', originKind: 'news', groupName: '一帖·liuyao-post-1' })
    store.appendVersion({ postId: 'post-1', version: 1, ...draftWithNothingToItsName })
    store.createPost({ id: 'post-2', originKind: 'news', groupFallback: 1 })
    expect(store.getPost('post-1')!.groupName).toBe('一帖·liuyao-post-1')
    expect(store.getPost('post-1')!.groupFallback).toBe(0)
    // 没建成群：只剩「没用群」标记，群名留空（不是空串）——列表行上读得到。
    const fallbackRow = store.listPosts().find((row) => row.postId === 'post-2')!
    expect(fallbackRow.groupName).toBeUndefined()
    expect(fallbackRow.groupFallback).toBe(1)
  })

  it('旧库原地补两列：老表能开、老行读得出、不 drop 不重建', () => {
    // 造一张「加列之前」的 version 表，插一行旧数据，再让 store 打开它。
    const database = new DatabaseSync(':memory:')
    database.exec(`
      create table publish_post (
        id text primary key, created_at integer not null, updated_at integer not null,
        origin_kind text not null, origin_ref text, circle text, symbols_json text,
        audience_text text, draft_source text not null default 'board', state text not null,
        current_version integer not null default 1
      );
      create table publish_post_version (
        post_id text not null, version integer not null, created_at integer not null,
        title text not null, body_json text not null, body_text text not null, content_hash text not null,
        segment_positions_json text, persona_sentence_pos integer, ai_flavor_hits_json text,
        hook_point text, judgment text, opinion_source_json text, counter_evidence_json text,
        invalidation text, persona_text text, persona_json text, origin text not null, editor text not null,
        edited_at integer, sealed_at integer, superseded_by integer,
        primary key (post_id, version)
      );
      insert into publish_post (id, created_at, updated_at, origin_kind, state, current_version)
        values ('post-old', 1, 1, 'news', 'writing', 1);
      insert into publish_post_version (post_id, version, created_at, title, body_json, body_text, content_hash, origin, editor)
        values ('post-old', 1, 1, '旧标题', '{}', '旧正文', 'h0', 'writer', 'writer');
    `)
    const store = createPublishBoardStore(database, () => 1_000)
    // 老行读得出，且两位按「不知道谁写的」处理：writer 空、fallback 0。
    expect(store.getPost('post-old')!.version).toMatchObject({ title: '旧标题', writerFallback: 0 })
    // 列真的加上了：新数据能写进去。
    store.appendVersion({
      postId: 'post-old', version: 2, ...draftWithNothingToItsName, contentHash: 'h2',
      writer: 'publish-writer-molin'
    })
    expect(store.getPost('post-old', 2)!.version.writer).toBe('publish-writer-molin')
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

describe('attemptsOf：这一单（这一版）的投递尝试（抽屉「发布与投递」读它）', () => {
  it('只回这一单的、按时刻升序；另一单的尝试不混进来', () => {
    const { database, store } = seeded()
    store.createPost({ id: 'post-1', originKind: 'news', originRef: 'item-1', now: 1_000 })
    store.createPost({ id: 'post-2', originKind: 'news', originRef: 'item-2', now: 1_000 })
    store.appendVersion({ postId: 'post-1', version: 1, ...draftWithNothingToItsName })
    store.appendVersion({ postId: 'post-2', version: 1, ...draftWithNothingToItsName })
    const insert = database.prepare(
      `insert into publish_delivery_attempt (post_id, version, channel_id, attempt_no, at, result, external_message_id)
       values (?, ?, ?, ?, ?, ?, ?)`
    )
    insert.run('post-1', 1, 'tg-1', 2, 20, 'sent', '8841')
    insert.run('post-1', 1, 'tg-1', 1, 10, 'failed', null)
    insert.run('post-2', 1, 'tg-1', 1, 30, 'sent', '9999')

    const attempts = store.attemptsOf('post-1', 1)
    expect(attempts.map((row) => [row.attemptNo, row.result])).toEqual([[1, 'failed'], [2, 'sent']])
    // 没传版本：这一单所有版本的尝试（抽屉按「这一单发没发出去」问，不按版本问）。
    expect(store.attemptsOf('post-1')).toHaveLength(2)
    expect(store.attemptsOf('post-nope')).toEqual([])
  })
})

describe('旧库迁移（2026-12-12 真机：库里没有 circle 列，插入报 no column named circle）', () => {
  it('旧 schema 打开 → 自动补列 → 带 circle 的插入成功，旧行一条不丢', () => {
    const database = new DatabaseSync(':memory:')
    // 12-11 那版建表：没有 circle／symbols_json／audience_text／draft_source／origin_ref。
    database.exec(`
      create table publish_post (
        id text primary key, created_at integer not null, updated_at integer not null,
        origin_kind text not null, group_name text, group_fallback integer not null default 0,
        state text not null, current_version integer not null default 1
      );
    `)
    database.prepare('insert into publish_post (id, created_at, updated_at, origin_kind, state) values (?, ?, ?, ?, ?)')
      .run('post-old', 1, 1, 'reader', 'draft')
    createPublishBoardSchema(database)
    const store = createPublishBoardStore(database, () => 1_000)
    expect(() => store.createPost({ id: 'post-new', state: 'published', originKind: 'reader', circle: '币圈', now: 1 })).not.toThrow()
    // 旧行还在，且新列可读（不重建、不 drop）
    const rows = database.prepare('select id, circle from publish_post order by id').all() as Array<Record<string, unknown>>
    expect(rows.map((row) => row.id)).toEqual(['post-new', 'post-old'])
    expect(rows[0]!.circle).toBe('币圈')
  })
})

describe('群 id 列（2026-12-13：读群原文要按 id，按名会读到同名的别的群）', () => {
  it('旧库自动补 group_room_id 一列：只加不 drop、旧行还在、已有值的新行读得出来', () => {
    const database = new DatabaseSync(':memory:')
    database.exec(`
      create table publish_post (
        id text primary key, created_at integer not null, updated_at integer not null,
        origin_kind text not null, group_name text, group_fallback integer not null default 0,
        state text not null, current_version integer not null default 1
      );
    `)
    database.prepare('insert into publish_post (id, created_at, updated_at, origin_kind, state) values (?, ?, ?, ?, ?)')
      .run('post-old', 1, 1, 'reader', 'published')
    const store = createPublishBoardStore(database, () => 1_000)
    // 旧行没有群 id：读出来是 undefined，不是空串，也不是 null 冒充「确实没有」。
    expect(store.getPost('post-old')).toBeNull() // 没有版本行 → 整条读不出（保证不假读）
    const columns = database.prepare('pragma table_info(publish_post)').all() as Array<{ name: string }>
    expect(columns.map((column) => column.name)).toContain('group_room_id')
    store.createPost({ id: 'post-new', state: 'writing', originKind: 'reader', groupName: '发稿·x', now: 2 })
    // 回填一次，之后按 id 读。
    store.setGroupRoomId('post-new', 'room-42', 3)
    const row = database.prepare('select group_room_id from publish_post where id = ?').get('post-new') as Record<string, unknown>
    expect(String(row.group_room_id)).toBe('room-42')
    // 旧行一个字节没动
    const kept = database.prepare('select state, group_room_id from publish_post where id = ?').get('post-old') as Record<string, unknown>
    expect(String(kept.state)).toBe('published')
    expect(kept.group_room_id).toBeNull()
  })
})


describe('开单写入群名与旧行回退（在编标题未产出时显示群名）', () => {
  it('postgen 开单写入解析出的 group_name；非 postgen 不写', () => {
    const { database, store } = seeded()
    const key = 'postgen:巳蛇 · 生成帖子 · Binance 监控标签 08:39:32@2026-12-25T00:39:32.000Z'
    expect(store.openPost({ id: key, at: 2_000 })).toBe('opened')
    const row = database.prepare('select group_name from publish_post where id = ?').get(key) as Record<string, unknown>
    expect(row.group_name).toBe('巳蛇 · 生成帖子 · Binance 监控标签 08:39:32')
    store.openPost({ id: 'post-legacy', at: 2_000 })
    const legacy = database.prepare('select group_name from publish_post where id = ?').get('post-legacy') as Record<string, unknown>
    expect(legacy.group_name).toBeNull()
  })

  it('旧在编行 group_name 为空时 getPost 回退解析；已发旧行不回退；解析不出不编', () => {
    const { database, store } = seeded()
    store.openPost({ id: 'postgen:巳蛇 · 生成帖子 · 旧单 08:39:32@2026-12-25T00:39:32.000Z', at: 2_000 })
    store.openPost({ id: 'postgen:巳蛇 · 生成帖子 · 已发旧单 08:39:32@2026-12-25T00:39:32.000Z', at: 2_000 })
    database.prepare("update publish_post set state = 'published' where id = 'postgen:巳蛇 · 生成帖子 · 已发旧单 08:39:32@2026-12-25T00:39:32.000Z'").run()
    database.prepare("update publish_post set group_name = null").run()
    expect(store.getPost('postgen:巳蛇 · 生成帖子 · 旧单 08:39:32@2026-12-25T00:39:32.000Z')?.groupName).toBe('巳蛇 · 生成帖子 · 旧单 08:39:32')
    expect(store.getPost('postgen:巳蛇 · 生成帖子 · 已发旧单 08:39:32@2026-12-25T00:39:32.000Z')?.groupName).toBeUndefined()
    store.openPost({ id: 'postgen:no-at', at: 2_000 })
    expect(store.getPost('postgen:no-at')?.groupName).toBeUndefined()
  })
})
