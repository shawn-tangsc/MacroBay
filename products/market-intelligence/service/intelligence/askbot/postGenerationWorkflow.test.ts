import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { afterEach, describe, expect, it } from 'vitest'

import { forgetGroupTaskRoomsForTest, setGroupTaskRooms } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRooms'
import type { HostRoomClient } from '@platform/desktop/main/bypassEmbed/bypassEmbedHostRooms'

import { workLogPolicy } from '../../../contracts/workLog'
import { createWorkLogStore } from '../store/workLogStore'
import { createPostGenerationRunner, reviewVerdictOf } from './postGenerationWorkflow'

/**
 * 「生成帖子」新线的守卫（2026-12-13）：
 * 1. 素材来自注入的新闻（标题原样进群名与对象），不从天上掉；
 * 2. 写手按初判定的版面选（默认快讯=青鳞），平台只发第一条开场；
 * 3. 记录挂巳蛇名下（zodiac-snake），payload 里带那条新闻的 itemId 与三棒原文；
 * 4. 运行时没注册房间客户端时不假装跑过。
 */
const material = {
  itemId: 'news-1',
  title: 'BTC 算力创新高',
  body: '正'.repeat(500),
  publishedAt: '2026-12-13T01:00:00.000Z',
  url: 'https://example.com/news-1'
}

/** 群成员（用户 2026-12-13 C 方案）：巳蛇、苍鳞、三只写手全在群里；白鳞不再出场。 */
const BOTS = [
  { id: 'bot-canglin', name: '苍鳞 · 素材' },
  { id: 'bot-qinglin', name: '青鳞 · 快讯' },
  { id: 'bot-molin', name: '墨鳞 · 深度' },
  { id: 'bot-jinlin', name: '金鳞 · 盘口' },
  { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }
] as const

const SNAKE_SPEAKER = { botId: 'bot-snake', name: '巳蛇 · 新闻编辑部' }
const CANGLIN_SPEAKER = { botId: 'bot-canglin', name: '苍鳞 · 素材' }
const QINGLIN_SPEAKER = { botId: 'bot-qinglin', name: '青鳞 · 快讯' }
const MOLIN_SPEAKER = { botId: 'bot-molin', name: '墨鳞 · 深度' }

/**
 * 十一步流程每一步的发言人（2026-12-13 用户定：同一个人出现多步）。
 * 写手那五步（2 候选 / 4 开工卡 / 5 大纲 / 7 正文 / 9 标题）**不写死**：默认这单初判写「版面快讯」，
 * 于是全是青鳞；换版面那两条用例自己换人（`fakeRooms` 的 `speakers` 参数）。
 */
const STEP_SPEAKERS = [
  SNAKE_SPEAKER,
  CANGLIN_SPEAKER,
  QINGLIN_SPEAKER,
  SNAKE_SPEAKER,
  QINGLIN_SPEAKER,
  QINGLIN_SPEAKER,
  SNAKE_SPEAKER,
  QINGLIN_SPEAKER,
  SNAKE_SPEAKER,
  QINGLIN_SPEAKER,
  SNAKE_SPEAKER
] as const

/** 每一步的默认交付（用户 2026-12-13 定稿 11 步：正文与标题分两次审）。 */
const DEFAULT_STEP_TEXTS = [
  '初判：能，要看 BTC 算力与成本线这两方面，版面快讯。',
  '素材单：\n事实句：算力创高\n原文引句：「算力 1,050 EH/s」\n读数明细：成本 48,000 美元（2026-12-13）\n来源与链接：https://example.com/news-1（2026-12-13T01:00:00Z）\n发布时间：2026-12-13T01:00:00Z\n传导：算力→成本→价格\n失效条件：算力跌破 800 EH/s',
  '三候选：\n1 算力成本抬升｜理由：单位成本曲线在抬\n2 价格还没反映｜理由：合约持仓背离\n3 算力外溢｜理由：同业扩产',
  '选观点：选第 2 条，理由是价格与成本背离最直接。',
  '素材：BTC 算力创新高\n问题：对持币的人意味着什么\n受众与标的：BTC 持有者\n传导：算力 → 成本 → 价格\n关键读数：算力 1,050 EH/s；成本 48,000 美元（含参与成本：费率 0.3%）\n论证：成本抬升压制抛压\n简报：一页纸\n钱怎么办：窗口 1 月；触发 48,000 跌破；不满足就不动\n身份：持仓读者\n心情：观望\n版面：单屏',
  '逻辑大纲：\n① 判断：还不到卖的时候\n② 数据：算力 1,050 EH/s，成本 48,000 美元\n③ 换算：每枚浮亏约 3,000 美元\n④ 行动：窗口 1 月；触发 48,000 跌破；不满足就不动\n⑤ 成本与门槛：费率 0.3%\n⑥ 情绪落点：成本线就在脚下',
  '审卡与大纲：过，11 项都有结论，六段齐。',
  `【正文】\n${'稿'.repeat(220)}`,
  '结论：发\n理由：正文三点齐\n改稿轮次：1',
  '标题：算力新高不是利好，是成本线在抬',
  '结论：发\n理由：标题有情绪也有事件\n改稿轮次：1'
] as const

const fakeRooms = (
  repliesAtPoll: number,
  texts?: readonly string[],
  extra?: Readonly<{ createReason?: string }>,
  laterTexts?: readonly string[],
  /** 换谁来说那五步写手话（默认青鳞：这单初判写的是「版面快讯」）。 */
  speakers: readonly Readonly<{ botId: string; name: string }>[] = STEP_SPEAKERS,
  /** 插在某一步之前的一句「旁听抢话」：`at` 是步骤序号，这一句不算那一棒。 */
  interjections: readonly Readonly<{
    at: number
    speaker: Readonly<{ botId: string; name: string }>
    text: string
  }>[] = []
) => {
  let polls = 0
  const posts: string[] = []
  const created: string[] = []
  const notices: string[] = []
  const list = texts ?? DEFAULT_STEP_TEXTS
  const client: HostRoomClient = {
    createRoom: async (input) => {
      created.push(input.name)
      // 建群被拒（2026-12-13 真机：同名群）——宿主原话原样带回来。
      return extra?.createReason === undefined
        ? { ok: true, value: { roomId: 'room-1', name: input.name } }
        : { ok: false, reason: extra.createReason }
    },
    updateRoom: async (input) => { notices.push(input.notice ?? ''); return { ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } } },
    postMessage: async ({ text }) => { posts.push(text); return { ok: true, value: null } },
    roomIdByName: async () => ({ ok: true, value: null }),
    readState: async () => ({
      ok: true,
      value: { bots: BOTS.map((bot) => ({ ...bot })) }
    }),
    progress: async () => {
      polls += 1
      // 重跑（redo）后换一批文本：用例用它验「退回写手那一步、正文与标题一起重交」。
      const active = laterTexts !== undefined && polls > 2 ? laterTexts : list
      const count = polls >= repliesAtPoll ? active.length : 0
      const base = Date.parse('2026-12-13T02:00:00.000Z')
      const replies = active.slice(0, count).flatMap((text, index) => [
        ...interjections
          .filter((entry) => entry.at === index)
          .map((entry) => ({
            ...entry.speaker,
            text: entry.text,
            time: new Date(base + index * 1_000 - 500).toISOString()
          })),
        { ...speakers[index]!, text, time: new Date(base + index * 1_000).toISOString() }
      ])
      return { ok: true, value: [{ callId: 'c1', replies, speaking: [] }] }
    }
  }
  return { client, posts, created, notices }
}

afterEach(() => { forgetGroupTaskRoomsForTest() })

function seededStore() {
  const db = new DatabaseSync(':memory:')
  return { db, store: createWorkLogStore(db) }
}

import { publishedReceiptOf } from './postGenerationWorkflow'

describe('生成帖子：新线走群任务运行时', () => {
  it('十一步接力：群名带新闻标题，记录挂巳蛇名下，开工卡 11 项与大纲都进 payload', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })

    const result = await runner()
    expect(result.ok, result.detail).toBe(true)

    // 群名三段合规，第三段是标题（标题原样，不是占位）。
    expect(rooms.created).toHaveLength(1)
    expect(rooms.created[0]).toMatch(/^巳蛇 · 生成帖子 · BTC 算力创新高/)
    // 公告按**步骤**列：初判 → 三候选 → 开工卡 11 项 → 大纲 → 审卡与大纲 → 正文 → 审稿。
    expect(rooms.notices[0]).toContain('巳蛇 · 新闻编辑部：交 初判')
    expect(rooms.notices[0]).toContain('本单写手：交 三候选')
    expect(rooms.notices[0]).toContain('开工卡 11 项')
    expect(rooms.notices[0]).toContain('逻辑大纲')
    expect(rooms.notices[0]).toContain('正文：')
    expect(rooms.notices[0]).toContain('标题：一句，≤20 字')
    // 平台只发一条开场，只点第一个人（巳蛇先判能不能出）。
    expect(rooms.posts).toHaveLength(1)
    expect(rooms.posts[0]).toContain('@巳蛇 · 新闻编辑部')

    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    // 一条主记录逐版演进：进行中 → 群已建好已点名 → 终态 → 送达状态（成功也要写）。
    expect(rows).toHaveLength(4)
    expect(rows.every((row) => row.actor_key === 'zodiac-snake')).toBe(true)
    expect(rows.map((row) => row.status)).toEqual(['running', 'running', 'succeeded', 'succeeded'])

    const final = rows[3]!
    const payload = JSON.parse(String(final.payload_json)) as Record<string, unknown>
    expect(payload.kind).toBe('post-generation')
    expect((payload.news as Record<string, unknown>).itemId).toBe('news-1')
    expect((payload.news as Record<string, unknown>).title).toBe('BTC 算力创新高')
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.actor)).toEqual([
      '巳蛇 · 新闻编辑部', '苍鳞 · 素材', '青鳞 · 快讯', '巳蛇 · 新闻编辑部', '青鳞 · 快讯',
      '青鳞 · 快讯', '巳蛇 · 新闻编辑部', '青鳞 · 快讯', '巳蛇 · 新闻编辑部',
      '青鳞 · 快讯', '巳蛇 · 新闻编辑部'
    ])
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(String(final.title_params_json)).toContain('关于〈BTC 算力创新高〉的帖子')
    // 记录里能回查群 id（阶段 1 口径）。
    expect(JSON.parse(String(final.detail_ref_json))).toMatchObject({ roomId: 'room-1', newsItemId: 'news-1' })
    // 开工前 12 项：11 项来自写手的卡，逻辑大纲取同一只写手大纲那一段原文；键全在。
    const parsed = JSON.parse(String(final.payload_json)) as Record<string, unknown>
    expect(Object.keys(parsed.prep as Record<string, string>)).toHaveLength(12)
    expect((parsed.prep as Record<string, string>)['关键读数']).toContain('0.3%')
    expect((parsed.prep as Record<string, string>)['逻辑大纲']).toContain('① 判断')
    expect(parsed.review).toMatchObject({ verdict: '发', rounds: '1' })
    // 交付即落库（2026-12-14）：结构化字段按**步名**写，不按序号。
    expect(parsed.schema).toBe(2)
    expect(parsed.plan).toEqual({ style: '快讯', writer: '青鳞 · 快讯', defaulted: false })
    expect(Object.keys(parsed.materialSheet as Record<string, unknown>)).toHaveLength(7)
    expect((parsed.materialSheet as Record<string, string>)['事实句']).toContain('算力创高')
    expect(Object.keys(parsed.outline as Record<string, unknown>)).toHaveLength(6)
    expect((parsed.outline as Record<string, string>)['判断']).toContain('还不到卖的时候')
    // 大纲只来自大纲那一步：绝不含正文。
    expect(JSON.stringify(parsed.outline)).not.toContain('稿'.repeat(10))
    expect(parsed.reviews).toMatchObject({
      card: { verdict: '过' },
      draft: { verdict: '发' },
      title: { verdict: '发' }
    })
    // 三只写手全在群里（C 方案），成员表是 5 个；交接写的是真名，不是占位。
    expect(parsed.members).toHaveLength(5)
    expect(String(parsed.handover)).toContain('→')
    // 标题由写手在正文那一步单独给：独立字段，不从正文第一行切。
    expect((parsed.post as Record<string, string>).title).toBe('算力新高不是利好，是成本线在抬')
    // 推送成功（用例没注入 submitNotification → no-channel）：送达状态必须有值，不许空。
    expect((JSON.parse(String(final.payload_json)) as Record<string, unknown>).delivery).toMatchObject({ state: 'none', reason: 'no-channel' })
  })

  it('房间客户端没注册：如实回「未接线」，不建群、不写记录', async () => {
    const { db, store } = seededStore()
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('未接线')
    expect((db.prepare(`select count(*) as n from ${workLogPolicy.table}`).get() as Record<string, unknown>).n).toBe(0)
  })

  it('新闻库里没有可用原文：如实回，不编素材', async () => {
    const { store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    // dataDir 指向不存在的库 → 读口回 undefined。
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/definitely-no-news-db' })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('没有可用的原文')
  })
})

describe('写手按版面选人（2026-12-13 用户 C 方案：三只都在群里，同一单全程一只）', () => {
  /** 写手那五步：三候选 / 开工卡 11 项 / 大纲 / 正文 / 标题。 */
  const WRITER_STEPS: readonly number[] = [2, 4, 5, 7, 9]

  const speakersWith = (writer: Readonly<{ botId: string; name: string }>) =>
    STEP_SPEAKERS.map((speaker, index) => (WRITER_STEPS.includes(index) ? writer : speaker))

  const payloadOfLast = (db: DatabaseSync): Record<string, unknown> => {
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    return JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
  }

  it('初判点「深度」→ 候选／卡／大纲／正文／标题五步都是墨鳞，记录与交接写真名、不写占位', async () => {
    const { db, store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[0] = '初判：能，要看 BTC 算力与成本线这两方面，版面：深度。'
    setGroupTaskRooms(fakeRooms(1, texts, undefined, undefined, speakersWith(MOLIN_SPEAKER)).client)
    const result = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    expect(result.ok, result.detail).toBe(true)
    const payload = payloadOfLast(db)
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.actor)).toEqual([
      '巳蛇 · 新闻编辑部', '苍鳞 · 素材', '墨鳞 · 深度', '巳蛇 · 新闻编辑部', '墨鳞 · 深度',
      '墨鳞 · 深度', '巳蛇 · 新闻编辑部', '墨鳞 · 深度', '巳蛇 · 新闻编辑部',
      '墨鳞 · 深度', '巳蛇 · 新闻编辑部'
    ])
    expect(String(payload.handover)).toContain('墨鳞 · 深度')
    expect(String(payload.handover)).not.toContain('本单写手')
  })

  it('初判没写版面、也没点名 → 群里问一次版面；问过仍认不出才按快讯兜底（留痕）', async () => {
    const { db, store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[0] = '初判：能，要看 BTC 算力与成本线这两方面。'
    const rooms = fakeRooms(1, texts)
    setGroupTaskRooms(rooms.client)
    const logs: Array<{ event: string }> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      // 用例把「问过版面多久兜底」压到 0：不必真等 60 秒。
      writerAskTimeoutMs: 0,
      log: (level, event) => { void level; logs.push({ event }) }
    })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    // 认不出不静默：先在群里问一次版面；兜底那句也要说清「按快讯兜的」。
    expect(rooms.posts.some((text) => text.includes('哪一档版面'))).toBe(true)
    expect(rooms.posts.some((text) => text.includes('按快讯兜的'))).toBe(true)
    // 只记一次（不刷屏）。
    expect(logs.filter((entry) => entry.event === 'post-generation-style-defaulted')).toHaveLength(1)
    const payload = payloadOfLast(db)
    expect((payload.steps as Array<Record<string, unknown>>)[2]!.actor).toBe('青鳞 · 快讯')
  })

  it('真机原文「版面定死深度，写手是本单的墨鳞」→ 五步写手全是墨鳞，且没有 style-defaulted', async () => {
    const { db, store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[0] = '初判：能，看 BTC 算力与成本线；版面定死深度，写手是本单的墨鳞 · 深度，后头不换人。'
    setGroupTaskRooms(fakeRooms(1, texts, undefined, undefined, speakersWith(MOLIN_SPEAKER)).client)
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      log: (level, event, fields) => { void level; logs.push({ event, fields }) }
    })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    const steps = payloadOfLast(db).steps as Array<Record<string, unknown>>
    for (const index of WRITER_STEPS) expect(steps[index]!.actor).toBe('墨鳞 · 深度')
    // 认出来就是认出来：不许再写「默认兜底」。
    expect(logs.some((entry) => entry.event === 'post-generation-style-defaulted')).toBe(false)
    const picked = logs.find((entry) => entry.event === 'post-generation-writer-picked')
    expect(picked?.fields).toMatchObject({ writer: '墨鳞', source: 'name' })
  })

  it('写手名优先于版面词：初判说「版面快讯，交给墨鳞」→ 墨鳞', async () => {
    const { db, store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[0] = '初判：能，先按快讯的节奏；这单交给墨鳞写，后头不换人。'
    setGroupTaskRooms(fakeRooms(1, texts, undefined, undefined, speakersWith(MOLIN_SPEAKER)).client)
    const result = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    expect(result.ok, result.detail).toBe(true)
    const steps = payloadOfLast(db).steps as Array<Record<string, unknown>>
    expect(steps[2]!.actor).toBe('墨鳞 · 深度')
  })

  it('认不出写手也不点名 → 不冻结（记不下写手那几步）、群里问一次，不猜一只', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1, ['初判：能，要看 BTC 算力与成本线这两方面。'])
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material, deadlineMs: 300, pollMs: 20, totalLimitSeconds: 2
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    // 不冻结：写手那五步一步都没记（谁说话都不算）。
    const steps = payloadOfLast(db).steps as Array<Record<string, unknown>>
    expect(steps.some((step) => step.actor === '青鳞 · 快讯' || step.actor === '墨鳞 · 深度' || step.actor === '金鳞 · 盘口')).toBe(false)
    // 群里问了一次版面（不按错的表催人）。
    expect(rooms.posts.filter((text) => text.includes('哪一档版面'))).toHaveLength(1)
  })

  it('旁听的青鳞在写手那一步抢话：不算那一棒，真写手（墨鳞）开口才算', async () => {
    const { db, store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[0] = '初判：能，要看 BTC 算力与成本线这两方面，版面：深度。'
    texts[2] = '三候选：\n1 成本线在抬｜理由：单位成本曲线抬升\n2 价格背离｜理由：持仓背离\n3 同业扩产｜理由：扩产'
    setGroupTaskRooms(fakeRooms(1, texts, undefined, undefined, speakersWith(MOLIN_SPEAKER), [
      { at: 2, speaker: QINGLIN_SPEAKER, text: '三候选：我旁听，先替它说三条（1 算力 2 成本 3 价格）' }
    ]).client)
    const result = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    expect(result.ok, result.detail).toBe(true)
    const steps = payloadOfLast(db).steps as Array<Record<string, unknown>>
    // 候选那一步记的是墨鳞的原文，不是旁听青鳞抢的那句。
    expect(steps[2]!.actor).toBe('墨鳞 · 深度')
    expect(String(steps[2]!.data)).toContain('成本线在抬')
    expect(steps.some((step) => step.actor === '青鳞 · 快讯')).toBe(false)
  })
})

describe('步骤序号不许前移（2026-12-14 真机：群里缺前三步，巳蛇的「选观点」被当成「初判」）', () => {
  it('带首行标记的后段交付：记在步骤表原值 3/4/7/8/9/10，绝不出现 0/1/2', async () => {
    const { db, store } = seededStore()
    const texts = [
      '【选观点】\n选：第 1 条。理由：最稳。',
      '【开工卡】\n素材：基金新闻\n问题：对持币人意味着什么',
      '【正文】\n' + '稿'.repeat(220),
      '【审正文】\n不发，改三处',
      '【标题】\n亏掉 94% 的 2 倍基金',
      '【审标题】\n不过：改标题'
    ]
    const speakers = [SNAKE_SPEAKER, MOLIN_SPEAKER, MOLIN_SPEAKER, SNAKE_SPEAKER, MOLIN_SPEAKER, SNAKE_SPEAKER]
    setGroupTaskRooms(fakeRooms(1, texts, undefined, undefined, speakers).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      deadlineMs: 200, pollMs: 20, totalLimitSeconds: 2,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    // 序号是步骤表原值：选观点 3、开工卡 4、正文 7、审正文 8、标题 9、审标题 10。
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.index)).toEqual([3, 4, 7, 8, 9, 10])
    // 没交的那几棒一律 null：绝不把正文塞进大纲、也不拿别的步凑。
    expect(payload.plan).toBeNull()
    expect((payload.outline as Record<string, unknown>)['判断']).toBeNull()
    expect((payload.reviews as Record<string, Record<string, unknown>>).card!.verdict).toBeNull()
    // 卡点写中文步骤名（初判没交），推送一条。
    expect(result.detail).toContain('初判')
    expect(sent).toHaveLength(1)
  })
})

describe('业务时限（2026-12-14：触发归业务——到点认输、卡点写清、推送只一条）', () => {
  it('第 3 步永远没人交 → 到业务时限收口失败，推送恰好一条且含卡点与最后发言', async () => {
    const { db, store } = seededStore()
    // 只交前两步（初判、素材单），候选那一步永远没人交。
    const rooms = fakeRooms(1, DEFAULT_STEP_TEXTS.slice(0, 2))
    setGroupTaskRooms(rooms.client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      // 用例把整单时限压到 2 秒；轮询也压短，不等真时间。
      deadlineMs: 200, pollMs: 20, totalLimitSeconds: 2,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    // 卡点写中文步骤名（不写「第 N 棒」），并带最后一次发言摘要。
    expect(result.detail).toContain('卡在')
    expect(result.detail).toContain('三候选')
    expect(result.detail).toContain('最后一次发言')
    expect(result.detail).not.toContain('第 3 棒')
    // 任何结局都推一次：失败也推，恰好一条。
    expect(sent).toHaveLength(1)
    const body = String((sent[0]!.bodyParams as Record<string, unknown>).body)
    expect(body).toContain('三候选')
    expect(body).toContain('最后一次发言')
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('failed')
  })
})

describe('频道那跳把素材 id 带进来（2026-12-14 真机：id 一直写在推送正文最末一行）', () => {
  const ITEM_ID = 'item-binance-square-news:398483682207362'
  const NEWS_TITLE = "US Leveraged Chip ETFs Repeat Korea's $12 Billion Wipeout"
  const PUSH_TEXT = [
    '🐵 申猴 · 重点舆情',
    '',
    `刚刚收到消息： ${NEWS_TITLE}`,
    '币安广场',
    '',
    '发生了什么',
    '据 Yahoo Finance 报道，Tradr 的 2 倍 SanDisk 基金从 6 月底约 46 美元跌到 12 月初约 2.60 美元。',
    '',
    '素材 id：' + ITEM_ID
  ].join('\n')

  /** 造一个只读新闻库：`news_material` 一行判读；`news_sentiment` 一行（标题＋发布时间，供无 id 匹配）。 */
  const newsDirWith = (input: Readonly<{ sentiment?: Readonly<{ title: string; publishedAt: string }> }> = {}): string => {
    const dir = mkdtempSync(join(tmpdir(), 'postgen-id-'))
    const db = openSqliteDatabase(join(dir, 'intelligence-news-sentiment.sqlite'))
    db.exec('create table news_material (item_id text, field text, source text, ordinal integer, text_value text, num_value real, bool_value integer, unit text, at text)')
    db.exec('create table news_sentiment (item_id text primary key, engine text, title text, title_zh text, published_at text)')
    db.prepare('insert into news_material (item_id, field, source, ordinal, text_value, at) values (?, ?, ?, ?, ?, ?)')
      .run(ITEM_ID, 'event_kind', 'model', 0, 'policy', '2026-12-14T02:00:00.000Z')
    if (input.sentiment !== undefined) {
      db.prepare('insert into news_sentiment (item_id, engine, title, title_zh, published_at) values (?, ?, ?, ?, ?)')
        .run(ITEM_ID, 'model', input.sentiment.title, null, input.sentiment.publishedAt)
    }
    db.close()
    return dir
  }

  const payloadOfLast = (db: DatabaseSync): Record<string, unknown> => {
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    return JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
  }

  it('① request 带 itemId → payload.news.itemId 就是它、判读 available、开场词带判读原文', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: newsDirWith(), material: undefined })
    const result = await runner({ title: NEWS_TITLE, body: PUSH_TEXT, itemId: ITEM_ID })
    expect(result.ok, result.detail).toBe(true)
    const payload = payloadOfLast(db)
    expect((payload.news as Record<string, unknown>).itemId).toBe(ITEM_ID)
    const judgement = payload.judgement as Record<string, unknown>
    expect(judgement.state).toBe('available')
    expect(String(judgement.text)).toContain('事件类')
    // 开场词里带上判读原文（苍鳞与后续各棒都从它取）。
    expect(rooms.posts[0]).toContain('申猴判读')
  })

  it('② request 只带 title＋publishedAt → 按 ±60 秒匹配到同一条，记录写匹配出来的 id', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: newsDirWith({ sentiment: { title: NEWS_TITLE, publishedAt: '2026-12-14T02:00:00.000Z' } })
    })
    const result = await runner({ title: NEWS_TITLE, body: PUSH_TEXT, publishedAt: '2026-12-14T02:00:30.000Z' })
    expect(result.ok, result.detail).toBe(true)
    const payload = payloadOfLast(db)
    expect((payload.news as Record<string, unknown>).itemId).toBe(ITEM_ID)
    expect((payload.judgement as Record<string, unknown>).state).toBe('available')
  })

  it('③ 只带 title＋publishedAt 但没命中 → 写「找不到这条素材」，不挑一条', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: newsDirWith({ sentiment: { title: '完全不同的一条标题', publishedAt: '2026-12-14T02:00:00.000Z' } })
    })
    await runner({ title: NEWS_TITLE, body: PUSH_TEXT, publishedAt: '2026-12-14T02:00:30.000Z' })
    const judgement = payloadOfLast(db).judgement as Record<string, unknown>
    expect(judgement.state).toBe('unavailable')
    expect(String(judgement.message)).toContain('找不到这条素材')
  })

  it('④ id 与发布时间都没有 → 照旧写「没有 item id」，不假装', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/definitely-no-news-db' })
    await runner({ title: NEWS_TITLE, body: PUSH_TEXT })
    const payload = payloadOfLast(db)
    expect((payload.news as Record<string, unknown>).itemId).toBe('')
    const judgement = payload.judgement as Record<string, unknown>
    expect(judgement.state).toBe('unavailable')
    expect(String(judgement.message)).toContain('没有 item id')
  })

  it('⑥ 没有 id 的素材：开场不塞正文、也不出现截断标记（内容不切）', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/definitely-no-news-db', material: undefined })
    await runner({ title: '一条没有 id 的新闻', body: '引'.repeat(800) })
    const opener = rooms.posts[0] ?? ''
    // 2026-12-14 用户：「内容不切」——没有 id 就不塞正文，也不打任何截断标记；缺 id 那句话要写出来。
    // 2026-12-14 用户「含引用原文一样零处理」：原文逐字进群、不截断；没有 id 就写明没取到。
    expect(opener).not.toContain('[素材已截断]')
    expect(opener).toContain('引'.repeat(800))
    expect(opener).toContain('素材 id：没取到')
  })

  it('⑤ 卡名当标题时如实标一句（记录与开场词都写），不改写标题', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/definitely-no-news-db' })
    const note = '素材来自推送卡（标题为卡名）'
    await runner({ title: '🐵 申猴 · 重点舆情', body: '只有正文。', materialNote: note })
    const news = payloadOfLast(db).news as Record<string, unknown>
    expect(news.title).toBe('🐵 申猴 · 重点舆情')
    expect(news.note).toBe(note)
    expect(rooms.posts[0]).toContain(`素材说明：${note}`)
  })
})

describe('发布回执改判（2026-12-13 真机：记录说失败，稿其实 21:34 已发出）', () => {
  it('群里报了 PUBLISHED:ok / status=sent 就认，别拿「每人说过一次」当判据', () => {
    const steps = [
      { at: '2026-12-13T13:30:00.000Z', actor: '白鳞 · 选题', data: '选题判断：值得写，理由是……' },
      { at: '2026-12-13T13:33:00.000Z', actor: '青鳞 · 快讯', data: '【正文】……' },
      { at: '2026-12-13T13:34:00.000Z', actor: '巳蛇 · 新闻编辑部', data: '已发出：21:34，status=sent。正文逐字用的就是你这一版。' }
    ]
    const receipt = publishedReceiptOf(steps)
    expect(receipt).toBeDefined()
    expect(receipt!.line).toContain('status=sent')
    // 没有回执的那几行不算发出去。
    expect(publishedReceiptOf([{ at: '2026-12-13T13:30:00.000Z', actor: '白鳞 · 选题', data: '选题判断：值得写' }])).toBeUndefined()
  })
})

describe('结算判据：审稿结论怎么算结算（2026-12-13 真机：打回不算做完）', () => {
  it('发/不发/不继续 = 结算；打回/改 = 没结算；没写结论 = 没结算（不猜）', () => {
    expect(reviewVerdictOf('结论：发\n理由：三点齐').final).toBe(true)
    expect(reviewVerdictOf('结论：不发\n理由：不可发').final).toBe(true)
    expect(reviewVerdictOf('结论：不继续').final).toBe(true)
    const revision = reviewVerdictOf('结论：不过：改三处')
    expect(revision.final).toBe(false)
    expect(revision.reason).toContain('打回')
    expect(reviewVerdictOf('我看还行，等稿').final).toBe(false)
  })
})

describe('生成帖子：推手机', () => {
  it('跑完推一条（测试命名空间）；任务结果不受推送影响', async () => {
    const { store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(true)
    expect(sent).toHaveLength(1)
    // 2026-12-13 用户「还【测试】这个是标准流程了」：不再是测试链路，不再用 test 命名空间。
    expect(sent[0]!.namespace).toBeUndefined()
    expect(sent[0]!.eventTypeId).toBe('market-intelligence.post-generation.result')
  })

  it('推送失败只记日志 + 记录写「未送达」，不算任务失败', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const logs: Array<{ event: string }> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      log: (level, event) => { void level; logs.push({ event }) },
      submitNotification: async () => { throw new Error('channel-down') }
    })
    const result = await runner()
    expect(result.ok).toBe(true)
    expect(logs.map((entry) => entry.event)).toContain('post-generation-push-failed')
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const last = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(last.channel).toBe('未送达')
  })
})

describe('生成帖子：终态判据归业务（2026-12-13 真机教训）', () => {
  it('写手那一步只给过程话、没有稿：终态 failed、detail 写「卡在 青鳞 · 快讯（第 8 步）」、手机推卡点不推那段话', async () => {
    const { db, store } = seededStore()
    const processTalk = '稿子还没到我手上。这一棒我只定标准：素材是厂商自述，没有损失数字，也没有可指时间窗的资产读数。'
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[7] = processTalk
    setGroupTaskRooms(fakeRooms(1, texts.slice(0, 7)).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      // 内容不够时运行时不再立刻收口（2026-12-13）：用注入的短预算，不跑 180 秒真时间。
      deadlineMs: 300,
      pollMs: 20,
      totalLimitSeconds: 2,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('青鳞')
    // 卡点写中文步骤名（用户 2026-12-14：不写「第 N 棒」）。
    expect(result.detail).toContain('正文')

    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('failed')
    expect(sent).toHaveLength(1)
    const body = String((sent[0]!.bodyParams as Record<string, unknown>).body)
    expect(body).toContain('正文')
    expect(body).not.toContain('我只定标准')
  })
})

describe('第 ⓪ 步取申猴判读（2026-12-13：只读落库，不现问、不编）', () => {
  it('无 id：记录写「没有 item id，暂无法取细判读」，不拿别的条目凑', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read',
      // 没有 id、也没有发布时间（有发布时间会先走「标题＋时间」那一档，见下面那组用例）。
      material: { ...material, itemId: '', publishedAt: '' }
    })
    await runner()
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const judgement = payload.judgement as Record<string, unknown>
    expect(judgement.state).toBe('unavailable')
    expect(String(judgement.message)).toContain('没有 item id')
    expect(judgement.source).toBe('get_news_material')
  })

  it('细判读没生成 → 用评分判定兜底并标注「细判读未生成，用的是评分判定」', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postgen-judge-'))
    const newsDb = openSqliteDatabase(join(dir, 'intelligence-news-sentiment.sqlite'))
    newsDb.exec('create table news_sentiment (item_id text primary key, polarity text, confidence real, reason_text text, why text, fact_text text, evidence_quote text)')
    newsDb.prepare('insert into news_sentiment values (?, ?, ?, ?, ?, ?, ?)').run(
      'news-1', 'bearish', 0.7, '成本抬升压价', '算力创新高压成本', '算力 1,050 EH/s', '原句引用'
    )
    newsDb.close()
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: dir, material })
    await runner()
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const judgement = payload.judgement as Record<string, unknown>
    expect(judgement.state).toBe('available')
    expect(judgement.fallback).toBe(true)
    expect(String(judgement.text)).toContain('细判读未生成，用的是评分判定')
    expect(String(judgement.text)).toContain('偏空')
    expect(String(judgement.text)).not.toContain('申猴没判')
  })

  it('有 id 但库读不到：写「读不到申猴判读：…」，不许写成「没有这条素材」', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/definitely-no-news-db', material })
    await runner()
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const judgement = payload.judgement as Record<string, unknown>
    expect(judgement.state).toBe('unavailable')
    expect(String(judgement.message)).toContain('读不到申猴判读')
    expect(String(judgement.message)).not.toBe('没有这条素材')
  })
})

describe('第 ① 步驳回（2026-12-13 用户定：判不能出就到此为止）', () => {
  it('初判不能 → 终态 refused、群里一句「不写：原因」、只有第 ① 步、不推稿', async () => {
    const { db, store } = seededStore()
    // 初判是第 ⓪ 步：判「不能」就到此为止，素材那一步都不用跑。
    const rooms = fakeRooms(1, ['初判：不能，素材没有原文，也没有可核的数。'])
    setGroupTaskRooms(rooms.client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      deadlineMs: 300,
      pollMs: 20,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    // 驳回是合格决定：不算失败。
    expect(result.ok).toBe(true)
    expect(result.detail).toContain('不写')
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('refused')
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    // 只有第 ⓪ 步这一条，后面每一步都没跑。
    expect((payload.steps as Array<Record<string, unknown>>).length).toBe(1)
    // 群里立刻说一句「不写：<原因>」（开场之外）。
    expect(rooms.posts.some((text) => text.startsWith('不写：'))).toBe(true)
    // 只推一条、且推的是驳回原因（不是稿）。
    expect(sent).toHaveLength(1)
    const body = String((sent[0]!.bodyParams as Record<string, unknown>).body)
    expect(body).toContain('不写')
    expect(body).not.toContain('稿'.repeat(20))
  })
})

describe('两次审分开（2026-12-13 用户定稿：正文过审才允许写标题）', () => {
  it('审正文不过 → 退回写手改正文，不进标题那一步，不推手机', async () => {
    const { db, store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[8] = '结论：不过：改第 2 处'
    setGroupTaskRooms(fakeRooms(1, texts).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      deadlineMs: 300, pollMs: 20, totalLimitSeconds: 2,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('正文')
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const steps = payload.steps as Array<{ index: number }>
    // 标题那一步（index 8）一次都没跑。
    expect(steps.some((step) => step.index === 8)).toBe(false)
    // 推的是卡点，不是稿。
    expect(sent).toHaveLength(1)
    const body = String((sent[0]!.bodyParams as Record<string, unknown>).body)
    expect(body).toContain('正文')
    expect(body).not.toContain('标题：')
  })
})

describe('标题归写手（2026-12-13 用户定：标题由小弟写，巳蛇只审）', () => {
  it('审稿判「不过：改标题」→ 退回写手那一步重交正文与标题，最多一轮，复审过才成', async () => {
    const { db, store } = seededStore()
    const first: string[] = [...DEFAULT_STEP_TEXTS]
    first[9] = '标题：旧标题'
    first[10] = '结论：不过：改标题'
    const later: string[] = [...DEFAULT_STEP_TEXTS]
    later[9] = '标题：新标题更有情绪'
    later[10] = '结论：发\n理由：标题过了\n改稿轮次：2'
    setGroupTaskRooms(fakeRooms(1, first, undefined, later).client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material, deadlineMs: 500, pollMs: 20 })
    const result = await runner()
    expect(result.ok).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    // 标题取写手第二次给的那句（审稿没改标题，只判过）。
    expect((payload.post as Record<string, string>).title).toBe('新标题更有情绪')
    expect(String(payload.detail)).not.toContain('不过')
  })
})

describe('开工卡关键项缺结论（2026-12-13：不许编、不许进写手那一步）', () => {
  it('写手的卡缺「版面」→ 不往下写，记 prep-incomplete，终态写清缺哪项', async () => {
    const { store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[4] = texts[4]!.split('\n').filter((line) => !line.startsWith('版面：')).join('\n')
    setGroupTaskRooms(fakeRooms(1, texts).client)
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      deadlineMs: 300,
      pollMs: 20,
      totalLimitSeconds: 2,
      log: (level, event, fields) => { void level; logs.push({ event, fields }) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('版面')
    expect(result.detail).toContain('没进写手那一步')
    const incomplete = logs.filter((entry) => entry.event === 'prep-incomplete')
    expect(incomplete.length).toBeGreaterThan(0)
    expect(incomplete[0]!.fields?.missing).toContain('版面')
  })
})

describe('建群这一环（2026-12-13 真机 22:05：同名群被拒 → 0 秒失败还嫁祸给白鳞）', () => {
  it('① 同一标题连跑两次都能建出群：群名第三段带本次时刻', async () => {
    const names: string[] = []
    const { client } = fakeRooms(1)
    const recording = {
      ...client,
      createRoom: async (input: Parameters<typeof client.createRoom>[0]) => {
        names.push(input.name)
        return { ok: true as const, value: { roomId: `room-${String(names.length)}`, name: input.name } }
      }
    }
    setGroupTaskRooms(recording)
    const { store } = seededStore()
    const first = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    setGroupTaskRooms(recording)
    const second = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(names).toHaveLength(2)
    // 时刻由运行时统一补（用户 2026-12-13）：三段格式不变，第三段末尾一个时刻，业务侧不再自己拼。
    expect(names[0]).toMatch(/^巳蛇 · 生成帖子 · .+ [0-9]{2}:[0-9]{2}:[0-9]{2}$/u)
    // 只出现一个时刻（业务拼一次 + 运行时再拼一次就会出现两个）。
    expect(names[0]!.match(/[0-9]{2}:[0-9]{2}:[0-9]{2}/gu)).toHaveLength(1)
  })

  it('② 建群被拒：detail 说真话（建群失败 + 宿主原话），不许改写成「卡在第 1 棒」', async () => {
    const { db, store } = seededStore()
    const host = 'create-room-refused: bot/refused · Another group chat is already called "巳蛇 · 生成帖子 · 某帖"'
    setGroupTaskRooms(fakeRooms(1, undefined, { createReason: host }).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('建群失败')
    expect(result.detail).toContain('Another group chat is already called')
    expect(result.detail).not.toContain('第 1 棒')
    expect(result.detail).not.toContain('没交选题判断')

    // ③ 只写一版（不再补一条送达版本），推送正文是真实原因。
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows).toHaveLength(1)
    expect(rows[0]!.status).toBe('failed')
    expect(sent).toHaveLength(1)
    const body = String((sent[0]!.bodyParams as Record<string, unknown>).body)
    expect(body).toContain('建群失败')
    expect(body).toContain('Another group chat is already called')
    expect(body).not.toContain('第 1 棒')
    expect(body).not.toContain('create-room-refused')
  })
})

describe('频道传来被截断的引用，但带素材 id（2026-12-14 真机）', () => {
  const newsDbWith = (itemId: string, title: string, body: string): DatabaseSync => {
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
    db.prepare(`insert into news_document values (?, 'news', 'https://example.com/a', '2026-12-13T00:00:00.000Z', ?, ?, 'article', 'available')`)
      .run(itemId, body, body.length)
    db.prepare(`insert into news_sentiment values (?, 'news', '2026-12-13T16:03:10.107Z', '2026-12-13T16:05:00.000Z', 'neutral', 3, 60, '[]', 'news/scored', 'model', '[]', ?)`)
      .run(itemId, title)
    return db
  }

  it('③⑤ 有 id → 标题与正文来自库里的全文；记录里 news 的 itemId/title 有值', async () => {
    const { db: workDb, store } = seededStore()
    const fullBody = '完整正文'.repeat(120)
    const newsDb = newsDbWith('item-binance-square-news:398483682207362', '真新闻标题', fullBody)
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', database: newsDb })
    await runner({
      title: '被截断的卡名',
      body: '被截断的残文…素材 id：item-binance-square-news:398483682207362',
      itemId: 'item-binance-square-news:398483682207362'
    })
    const rows = workDb.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const final = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const news = final.news as Record<string, unknown>
    expect(news.itemId).toBe('item-binance-square-news:398483682207362')
    expect(news.title).toBe('真新闻标题')
    // 群名里的对象也用真标题，不是被截断的卡名。
    expect(String(rows.at(-1)!.title_params_json)).toContain('真新闻标题')
  })
})

describe('读者要求进任务说明（原样逐字，不截断；没带就不出现）', () => {
  it('① 800 字原话逐字出现在群开场；③ 不截断', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const reader = `${'写给刚亏钱的人看，不超过 300 字；别提 ETF 资金流。'.repeat(26)}`
    await runner({ title: material.title, body: material.body, itemId: 'news-1', readerMessage: reader })
    const opener = rooms.posts[0] ?? ''
    expect(opener).toContain('读者自己说的话（逐字')
    expect(opener).toContain(reader)
    expect(opener).not.toContain('素材已截断')
  })

  it('② 没带要求 → 整段不出现，也没有「无要求」占位', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    await runner({ title: material.title, body: material.body, itemId: 'news-1' })
    const opener = rooms.posts[0] ?? ''
    expect(opener).not.toContain('读者要求')
    expect(opener).not.toContain('无要求')
    expect(opener).not.toContain('暂无要求')
  })
})

describe('引用原文与读者原话分开传/分开存（2026-12-14 用户「分开传」）', () => {
  it('群开场两段分开、记录两个键分开；引用正文不出现在 reader 里、读者话不出现在引用段里', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const reader = '写给刚亏钱的人看；不超过 300 字；别提 ETF 资金流'
    await runner({ title: material.title, body: material.body, itemId: 'news-1', readerMessage: reader })
    const opener = rooms.posts[0] ?? ''
    const quotedAt = opener.indexOf('读者引用的原文')
    const readerAt = opener.indexOf('读者自己说的话')
    expect(quotedAt).toBeGreaterThanOrEqual(0)
    expect(readerAt).toBeGreaterThan(quotedAt)
    // 两段各是各的：引用段里没有读者的话，读者段里没有引用正文。
    const quotedSection = opener.slice(quotedAt, readerAt)
    const readerSection = opener.slice(readerAt)
    expect(quotedSection).toContain(material.body)
    expect(quotedSection).not.toContain(reader)
    expect(readerSection).toContain(reader)
    expect(readerSection).not.toContain(material.body)

    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect((payload.news as Record<string, unknown>).body).toBe(material.body)
    expect((payload.reader as Record<string, unknown>).message).toBe(reader)
  })
})
