/**
 * 兜底收口写下的那条记录（用户 2026-12-14）：**不改稿、不换署名**。
 *
 * 断言的是数据本身：正文与群里最后一版逐字相等（零处理）；记录挂业务线属主；payload 标清是谁代报的。
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { zstdCompressSync } from 'node:zlib'

import { afterEach, describe, expect, it } from 'vitest'

import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { setDshProcessAccess } from '@platform/ai/agent/capabilities/runtime'
import { forgetGroupTaskRoomsForTest, setGroupTaskRooms } from '@platform/ai/agent/capabilities/groupTask'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import {
  BODY_MISSING_NOTE, FALLBACK_RECORD_NOTE, SUMMARY_NOTE, objectOfRoomNameOf,
  postGenerationFallbackFinishPortOf, postGenerationFinishStateOf,
  registerPostAgentDirectory, registerPostKickoffCopy, registerPostNewsReadPort, setPostReadyWriter, weMediaRoleRows
} from '@capabilities/we-media'
import { postNewsReadPort } from '@capabilities/intelligence'
import { newsInterpretationTemplateText } from '@capabilities/intelligence/browser'
import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'
import { appendRunVersion } from './postGenerationRecordWrite'
import { forgetFailedGroupNoticesForTest } from './postGenerationFailNotice'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

const room = '巳蛇 · 生成帖子 · Bitcoin OG Wallet Moves 3,901 BTC 13:11:00'
const body = '<稿> 北京时间 12 月 14 日 6:27，一个休眠了六年多的钱包把 3,901 枚 $BTC（1.8585 亿美元）挪进新地址——链上动了，交易所一枚没进。\n\n所以这是潜在卖压，不是已经卖出的抛压。'

function storeOf() {
  const db = new DatabaseSync(':memory:')
  const store = createWorkLogStoreCore(db)
  return { db, store }
}

// 能力包自带的角色行与新闻读口：用例直接建 runner 时自己登记一次，不 import 产品。
registerPostAgentDirectory(weMediaRoleRows.map((role) => ({
  agentId: role.agentId, title: role.title, en: role.en, zh: role.zh, emoji: role.emoji
})))
registerPostNewsReadPort(postNewsReadPort)
registerPostKickoffCopy({
  receivedLine: newsInterpretationTemplateText.receivedLine['zh-CN'],
  sectionTitles: newsInterpretationTemplateText.sectionTitles['zh-CN']
})

describe('小道童兜底补记：正文逐字、署名不变、标清谁代报', () => {
  it('① 正文与群里最后一版逐字相等；payload 标「小道童兜底补记（业务侧未上报）」', () => {
    const { db, store } = storeOf()
    const pushed: Array<Record<string, unknown>> = []
    const port = postGenerationFallbackFinishPortOf(store, (request: unknown) => { pushed.push(request as Record<string, unknown>) })
    const result = port({ roomName: room, status: 'succeeded', detail: '稿已定稿', body, at: Date.parse('2026-12-14T14:22:00.000Z') })
    expect(result.ok).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows).toHaveLength(1)
    // 署名仍是这条业务线的属主（不换成小道童）。
    expect(rows[0]!.actor_key).toBe('zodiac-snake')
    const payload = JSON.parse(String(rows[0]!.payload_json)) as Record<string, unknown>
    // 零处理：存的原文与群里那段逐字相等（不是包含）。
    expect((payload.news as Record<string, unknown>).body).toBe(body)
    expect((payload.fallback as Record<string, unknown>).reason).toBe(FALLBACK_RECORD_NOTE)
    expect(String(payload.detail)).toContain(FALLBACK_RECORD_NOTE)
    // 推送/详情读的 post：只走既有那一处切稿（【正文】/【回执】标记去掉），没有标记就原样。
    expect((payload.post as Record<string, unknown>).body).toBe(body)
    const detailRef = JSON.parse(String(rows[0]!.detail_ref_json)) as Record<string, unknown>
    expect(detailRef.fallback).toBe(true)
    expect(detailRef.reportedBy).toBe('chief')
    expect(detailRef.groupName).toBe(room)
    // §9.34：成功收口默认成稿，不自动推读者通道；记录仍留成品与 awaiting-send。
    expect(pushed).toHaveLength(0)
    expect(payload.delivery).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    expect(String((payload.post as Record<string, unknown>).body)).toBe(body.trim())
  })

  it('①b 显式标题与正文：标题用上报方给的那个，推送正文逐字等于传入的', () => {
    const { db, store } = storeOf()
    const pushed: Array<Record<string, unknown>> = []
    const port = postGenerationFallbackFinishPortOf(store, (request: unknown) => { pushed.push(request as Record<string, unknown>) })
    const title = '醒醒吧，六年没动的 3,901 枚只是换了地址'
    port({ roomName: room, status: 'succeeded', detail: '完', title, body, bodySource: 'explicit', at: 1 })
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows[0]!.payload_json)) as Record<string, unknown>
    expect((payload.post as Record<string, unknown>).title).toBe(title)
    expect((payload.news as Record<string, unknown>).body).toBe(body)
    // §9.34：成功收口不推；记录保留标题/正文；显式传入写明这版是谁总结的。
    expect(pushed).toHaveLength(0)
    expect(payload.delivery).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    expect(String(payload.detail)).toContain(SUMMARY_NOTE)
  })

  it('①c 成功但没正文：不推空稿；失败没有稿则推那句原话', () => {
    const { db, store } = storeOf()
    const pushed: Array<Record<string, unknown>> = []
    const port = postGenerationFallbackFinishPortOf(store, (request: unknown) => { pushed.push(request as Record<string, unknown>) })
    const result = port({ roomName: room, status: 'failed', detail: '没成', body: '', bodySource: 'none', at: 2 })
    expect(result.ok).toBe(true)
    // 失败没有稿：推的是那一句原话（不是空稿）；发送者头照旧。
    expect(pushed).toHaveLength(1)
    expect((pushed[0]!.rendered as Record<string, Record<string, string>>)['zh-CN']!.body).toBe('没成')
    pushed.length = 0
    // 成功但没有正文：绝不推一条空稿。
    postGenerationFallbackFinishPortOf(store)({ roomName: `${room} 2`, status: 'succeeded', detail: '完', body: '', bodySource: 'none', at: 5 })
    expect(pushed).toHaveLength(0)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows[0]!.payload_json)) as Record<string, unknown>
    expect(payload.fail).toEqual({ code: 'fallback-failed', group: room, step: '终审', last: '没成' })
    expect(String(payload.detail)).toContain(BODY_MISSING_NOTE)
    expect((payload.fallback as Record<string, unknown>).bodySource).toBe('none')
  })

  it('①e 群消息里只有【标题】那一棒 / 只有候选：不当正文，不推（2026-12-14 真机）', () => {
    const { db, store } = storeOf()
    const pushed: Array<Record<string, unknown>> = []
    const port = postGenerationFallbackFinishPortOf(store, (request: unknown) => { pushed.push(request as Record<string, unknown>) })
    const titleStep = ['【标题】', '候选1：麻了，卡在 BitMart 的钱被清算人接管', '选：候选1', '已交：【标题】，请审标题。'].join('\n')
    const result = port({ roomName: room, status: 'succeeded', detail: '完', body: '', bodySource: 'group', groupMessages: [titleStep], at: 9 })
    expect(result.ok).toBe(true)
    expect(pushed).toHaveLength(0)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows[0]!.payload_json)) as Record<string, unknown>
    expect((payload.fallback as Record<string, unknown>).bodySource).toBe('none')
    expect((payload.post as Record<string, unknown>).body).toBe('')
    expect(String(payload.detail)).toContain(BODY_MISSING_NOTE)
  })

  it('①f 群消息里有【正文】【标题】两棒：收成稿留成品（标题取成品句，候选不进正文），不自动推', () => {
    const { db, store } = storeOf()
    const pushed: Array<Record<string, unknown>> = []
    const port = postGenerationFallbackFinishPortOf(store, (request: unknown) => { pushed.push(request as Record<string, unknown>) })
    const titleStep = ['【标题】麻了，卡在 BitMart 的钱被清算人接管', '候选1：麻了，卡在 BitMart 的钱被清算人接管', '选：候选1', '已交：【标题】，请审标题。'].join('\n')
    const draftStep = '【正文】\n卡在 BitMart 的钱已经进了清算程序，三条赎回方案被法院叫停。\n\n第二段。'
    port({ roomName: room, status: 'succeeded', detail: '完', body: '', bodySource: 'group', groupMessages: [titleStep, draftStep], at: 10 })
    expect(pushed).toHaveLength(0)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const post = payload.post as Record<string, unknown>
    expect(post.title).toBe('麻了，卡在 BitMart 的钱被清算人接管')
    expect(String(post.body)).toContain('卡在 BitMart 的钱已经进了清算程序')
    expect(String(post.body)).not.toContain('候选')
    expect(String(post.body)).not.toContain('已交')
  })

  it('①d 兜底前先看业务做没做：业务终态 / 已兜底 / 还在跑 / 没记录四种', () => {
    const { store } = storeOf()
    const probe = postGenerationFinishStateOf(store)
    expect(probe({ roomName: room })).toBe('none')
    // 业务自己收口了的记录。
    store.appendWorkLog({
      workKey: `postgen:${room}@2026-12-14T06:00:00.000Z`, revision: 1, actorKey: 'zodiac-snake',
      eventKind: 'work', status: 'succeeded',
      occurredAt: '2026-12-14T06:11:00.000Z', recordedAt: '2026-12-14T06:11:00.000Z',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
      titleParams: { object: '关于〈某新闻〉的帖子' },
      detailRef: { groupName: room },
      payload: { kind: 'post-generation' }
    })
    expect(probe({ roomName: room })).toBe('business-done')
    // 还在跑。
    store.appendWorkLog({
      workKey: `postgen:${room}@2026-12-14T06:30:00.000Z`, revision: 1, actorKey: 'zodiac-snake',
      eventKind: 'work', status: 'running',
      occurredAt: '2026-12-14T06:30:00.000Z', recordedAt: '2026-12-14T06:30:00.000Z',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
      titleParams: { object: '关于〈另一条〉的帖子' },
      detailRef: { groupName: room },
      payload: { kind: 'post-generation' }
    })
    expect(probe({ roomName: room })).toBe('running')
    // 兜底补记过。
    postGenerationFallbackFinishPortOf(store)({ roomName: room, status: 'succeeded', detail: '完', body, at: 3 })
    expect(probe({ roomName: room })).toBe('fallback-done')
    // 群名少给末尾时刻也能认到（前缀）。
    expect(probe({ roomName: room.replace(/ 13:11:00$/u, '') })).toBe('fallback-done')
  })

  it('② 对象取群名第三段（去掉末尾时刻），与正常记录同一句式', () => {
    expect(objectOfRoomNameOf(room)).toBe('关于〈Bitcoin OG Wallet Moves 3,901 BTC〉的帖子')
  })

  it('③ 写库失败：如实回 append-failed，不假装收口', () => {
    const port = postGenerationFallbackFinishPortOf({
      appendWorkLog: () => { throw new Error('db-locked') }
    } as never)
    const result = port({ roomName: room, status: 'failed', detail: '没成', body: '正文', at: 1 })
    expect(result.ok).toBe(false)
    expect(result.ok === false ? result.reason : '').toContain('db-locked')
  })
})

describe('两条轴分开（用户 2026-12-14：稿生成就算成功，没推手机不算失败）', () => {
  it('稿在、上报的是 failed → 终态仍是 succeeded，投递另记一条（不因推送改结论）', () => {
    const rows: Array<Record<string, unknown>> = []
    const port = postGenerationFallbackFinishPortOf({ appendWorkLog: (entry: unknown) => { rows.push(entry as Record<string, unknown>); return entry as never } } as never)
    const result = port({ roomName: '巳蛇 · 生成帖子 · 某新闻 13:11:00', status: 'failed', detail: '没发出去', body: '正文一整篇', at: 1 })
    expect(result).toMatchObject({ ok: true })
    expect(rows[0]!.status).toBe('succeeded')
    const payload = rows[0]!.payload as Record<string, unknown>
    expect((payload.delivery as Record<string, unknown>).state).toBe('no-channel')
  })

  it('稿不在 → 才算 failed（真没稿）', () => {
    const rows: Array<Record<string, unknown>> = []
    const port = postGenerationFallbackFinishPortOf({ appendWorkLog: (entry: unknown) => { rows.push(entry as Record<string, unknown>); return entry as never } } as never)
    port({ roomName: '群', status: 'succeeded', detail: '说成功但没稿', body: '', at: 2 })
    expect(rows[0]!.status).toBe('failed')
  })

  it('驳回照原样：refused 不因没稿被改成 failed', () => {
    const rows: Array<Record<string, unknown>> = []
    const port = postGenerationFallbackFinishPortOf({ appendWorkLog: (entry: unknown) => { rows.push(entry as Record<string, unknown>); return entry as never } } as never)
    port({ roomName: '群', status: 'refused', detail: '不写：素材不行', body: '', at: 3 })
    expect(rows[0]!.status).toBe('refused')
  })
})

describe('兜底不许写空壳（真机 1970：收口那版 schema/steps 全丢）', () => {
  it('这一单已有记录链 → 兜底新版本继承 schema/steps/plan，只多出终态与 delivery', () => {
    const rows: Array<Record<string, unknown>> = []
    const existing = {
      workKey: 'postgen:群一@2026-12-14T06:00:00.000Z',
      items: [{
        payload: {
          kind: 'post-generation',
          schema: 2,
          steps: [{ index: 0, name: '初判' }, { index: 1, name: '素材单' }],
          plan: { form: 'opinion-comment', writer: '墨鳞 · 观点评论', defaulted: false },
          prep: { 素材: 'A' }
        }
      }]
    }
    const port = postGenerationFallbackFinishPortOf({
      appendWorkLog: (entry: unknown) => { rows.push(entry as Record<string, unknown>); return entry as never },
      list: () => ({ items: [{ workKey: existing.workKey, detailRef: { groupName: '群一' }, status: 'running', payload: {} }], nextAfterSeq: null, nextBeforeSeq: null, oldestSeq: null, hasMore: false, cursorExpired: false }),
      detail: () => existing as never
    } as never)
    port({ roomName: '群一', status: 'failed', detail: '兜底收口', body: '正文一整篇', at: Date.parse('2026-12-14T06:10:00.000Z') })
    expect(rows[0]!.workKey).toBe(existing.workKey)
    const payload = rows[0]!.payload as Record<string, unknown>
    expect(payload.schema).toBe(2)                       // 字段没丢
    expect((payload.steps as unknown[]).length).toBe(2)  // 步没丢
    expect(payload.plan).toMatchObject({ form: 'opinion-comment' })
    expect(payload.delivery).toBeDefined()               // 只多出投递与终态
    expect(rows[0]!.status).toBe('succeeded')            // 有稿＝成功（另一轴）
  })
})

afterEach(() => setDshProcessAccess(undefined))

describe('兜底收口也写 token（成功行不能两个字段都不写）', () => {
  it('有 roomId 且参与 bot 群会话有 usage → 写 tokens；读不到 → tokensUnavailable: true', () => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-home-'))
    const dir = join(home, 'sessions', 'ws', 'session-a')
    mkdirSync(dir, { recursive: true })
    const frames = [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'assistant/message', data: { turn: 1, step: 1, usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 0 } } }
    ].map((event) => zstdCompressSync(Buffer.from(`${JSON.stringify(event)}\n`)))
    writeFileSync(join(dir, 'session.v4.jsonl.zstd'), Buffer.concat(frames))
    mkdirSync(join(home, 'bot'), { recursive: true })
    writeFileSync(join(home, 'bot', 'state.json'), JSON.stringify({
      rooms: { 'room-1': { id: 'room-1', members: ['bot-a'], sessions: { 'bot-a': 'session-a' } } }
    }))
    setDshProcessAccess({ start: async () => ({ state: 'ready', url: 'http://127.0.0.1:1/?token=x' }) as never, dshHome: home, fetchImpl: fetch })

    const { db, store } = storeOf()
    const port = postGenerationFallbackFinishPortOf(store)
    const ok = port({ roomName: room, roomId: 'room-1', status: 'succeeded', detail: '稿已定稿', body, at: Date.parse('2026-12-25T02:32:02.000Z') })
    expect(ok.ok).toBe(true)
    const rows = db.prepare(`select payload_json from ${workLogPolicy.table} order by seq`).all() as Array<{ payload_json: string }>
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(payload.tokens).toMatchObject({ input: 13, output: 2, cached: 3, calls: 1 })
    expect(payload.tokensUnavailable).toBeUndefined()

    const missing = postGenerationFallbackFinishPortOf(store)
    missing({ roomName: `${room} 2`, status: 'succeeded', detail: '稿已定稿', body, at: Date.parse('2026-12-25T02:33:02.000Z') })
    const rows2 = db.prepare(`select payload_json from ${workLogPolicy.table} order by seq`).all() as Array<{ payload_json: string }>
    const payload2 = JSON.parse(String(rows2.at(-1)!.payload_json)) as Record<string, unknown>
    expect(payload2.tokens).toBeUndefined()
    expect(payload2.tokensUnavailable).toBe(true)
  })

  it('已有 running 记录的 detailRef.roomId（独立列）→ 兜底请求不带 roomId 仍汇总真实 tokens，并保留 roomId', () => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-home-'))
    const dir = join(home, 'sessions', 'ws', 'session-a')
    mkdirSync(dir, { recursive: true })
    const frames = [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'assistant/message', data: { turn: 1, step: 1, usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 0 } } }
    ].map((event) => zstdCompressSync(Buffer.from(`${JSON.stringify(event)}\n`)))
    writeFileSync(join(dir, 'session.v4.jsonl.zstd'), Buffer.concat(frames))
    mkdirSync(join(home, 'bot'), { recursive: true })
    writeFileSync(join(home, 'bot', 'state.json'), JSON.stringify({
      rooms: { 'room-1': { id: 'room-1', members: ['bot-a'], sessions: { 'bot-a': 'session-a' } } }
    }))
    setDshProcessAccess({ start: async () => ({ state: 'ready', url: 'http://127.0.0.1:1/?token=x' }) as never, dshHome: home, fetchImpl: fetch })

    const { db, store } = storeOf()
    const workKey = `postgen:${room}@2026-12-25T02:00:00.000Z`
    appendRunVersion({
      workLog: store,
      run: { workKey, roomId: 'room-1', roomName: room, steps: [], ok: true, detail: '', seconds: 1, nudges: 0, redos: 0, stuckAt: null } as never,
      revision: 1, status: 'running', object: '对象', newsItemId: '', actorKey: 'zodiac-snake',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction', payload: { schema: 2, steps: [{ name: '初判' }] }
    })
    const port = postGenerationFallbackFinishPortOf(store)
    // 真实兜底调用只带群名，不带 roomId。
    const result = port({ roomName: room, status: 'succeeded', detail: '稿已定稿', body, at: Date.parse('2026-12-25T02:32:02.000Z') })
    expect(result.ok).toBe(true)
    const rows = db.prepare(`select work_key, revision, status, payload_json, detail_ref_json from ${workLogPolicy.table} order by seq`).all() as Array<{ work_key: string; revision: number; status: string; payload_json: string; detail_ref_json: string }>
    expect(rows).toHaveLength(2)
    // 已有 running 链沿用同一 workKey 写下一版，不另起一条、不留旧 running 单挂。
    expect(rows[0]!.work_key).toBe(workKey)
    expect(rows[1]!.work_key).toBe(workKey)
    expect(rows[1]!.revision).toBe(2)
    expect(rows[1]!.status).toBe('succeeded')
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(payload.tokens).toMatchObject({ input: 13, output: 2, cached: 3, calls: 1 })
    expect(payload.tokensUnavailable).toBeUndefined()
    const detailRef = JSON.parse(String(rows.at(-1)!.detail_ref_json)) as Record<string, unknown>
    expect(detailRef.roomId).toBe('room-1')
    expect(postGenerationFinishStateOf(store)({ roomName: room })).toBe('fallback-done')
  })

  it('没有已有记录时新建一条 workKey（revision 1）', () => {
    const { db, store } = storeOf()
    const at = Date.parse('2026-12-25T02:32:02.000Z')
    const port = postGenerationFallbackFinishPortOf(store)
    const result = port({ roomName: room, status: 'succeeded', detail: '稿已定稿', body, at })
    expect(result.ok).toBe(true)
    const expectedKey = `postgen:${room}@${new Date(at).toISOString()}`
    expect(result.ok ? result.order : '').toBe(expectedKey)
    const rows = db.prepare(`select work_key, revision, status from ${workLogPolicy.table} order by seq`).all() as Array<{ work_key: string; revision: number; status: string }>
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({ work_key: expectedKey, revision: 1, status: 'succeeded' })
  })
})

describe('§9.40 兜底成稿即推手机', () => {
  it('兜底写 ready 后推一次成品并写 readyPush；delivery 仍 awaiting-send', async () => {
    const { db, store } = storeOf()
    const pushed: Array<Record<string, unknown>> = []
    setPostReadyWriter(() => 'ready')
    try {
      const port = postGenerationFallbackFinishPortOf(store, (request: unknown) => {
        pushed.push(request as Record<string, unknown>)
      })
      const result = port({ roomName: room, status: 'succeeded', detail: '稿已定稿', body, at: Date.parse('2026-12-14T14:22:00.000Z') })
      expect(result.ok).toBe(true)
      for (let i = 0; i < 6; i += 1) await Promise.resolve()
      expect(pushed).toHaveLength(1)
      const rendered = pushed[0]!.rendered as Record<string, { body: string }>
      expect(rendered['zh-CN']!.body).toContain('休眠了六年多的钱包')
      const rows = db.prepare(`select payload_json from ${workLogPolicy.table} order by seq`).all() as Array<{ payload_json: string }>
      const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
      expect(payload.readyPush).toMatchObject({ state: 'sent', channel: 'phone' })
      expect(payload.delivery).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    } finally {
      setPostReadyWriter(undefined)
    }
  })

  it('兜底推送失败：readyPush 记 failed+原因，成稿记录仍 succeeded/awaiting-send', async () => {
    const { db, store } = storeOf()
    setPostReadyWriter(() => 'ready')
    try {
      const port = postGenerationFallbackFinishPortOf(store, () => { throw new Error('channel-down') })
      const result = port({ roomName: room, status: 'succeeded', detail: '稿已定稿', body, at: Date.parse('2026-12-14T14:22:00.000Z') })
      expect(result.ok).toBe(true)
      for (let i = 0; i < 6; i += 1) await Promise.resolve()
      const rows = db.prepare(`select status, payload_json from ${workLogPolicy.table} order by seq`).all() as Array<{ status: string; payload_json: string }>
      const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
      expect(rows.at(-1)!.status).toBe('succeeded')
      expect(payload.readyPush).toMatchObject({ state: 'failed', channel: 'phone', reason: 'channel-down' })
      expect(payload.delivery).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    } finally {
      setPostReadyWriter(undefined)
    }
  })
})

describe('§102 syntheticGroup：无真实群可绑时不新建假记录/成稿', () => {
  it('平台标了 syntheticGroup → 不写工作记录、不写合成群名、不落成稿、不推手机，明确回失败', () => {
    const { db, store } = storeOf()
    const pushed: unknown[] = []
    let readyCalls = 0
    setPostReadyWriter(() => { readyCalls += 1; return 'ready' })
    try {
      const port = postGenerationFallbackFinishPortOf(store, (request) => { pushed.push(request) })
      const synthetic = '小道童兜底 · 2026-12-26T05:35:38.211Z'
      const result = port({
        roomName: synthetic, syntheticGroup: true, status: 'succeeded', detail: '完',
        title: '有效标题：谁做了什么，代价是什么', body, at: Date.parse('2026-12-26T05:35:38.214Z')
      })
      expect(result).toEqual({ ok: false, reason: 'synthetic-group' })
      expect(db.prepare(`select count(*) as n from ${workLogPolicy.table}`).get()).toEqual({ n: 0 })
      expect(readyCalls).toBe(0)
      expect(pushed).toHaveLength(0)
      expect(postGenerationFinishStateOf(store)({ roomName: synthetic })).toBe('none')
    } finally {
      setPostReadyWriter(undefined)
    }
  })
})

describe('§9.42.4 兜底 failed 群说明与 13:27 旧 stub 回退', () => {
  it('兜底 failed 用既有 postMessage 往生成群发一次说明；发群失败只日志；同单不重复', async () => {
    const { store } = storeOf()
    const sent: Array<{ sessionId: string; text: string }> = []
    setGroupTaskRooms({
      postMessage: async (message: { sessionId: string; text: string }) => {
        sent.push(message)
        return { ok: true as const, value: null }
      }
    } as never)
    try {
      const port = postGenerationFallbackFinishPortOf(store)
      const first = port({
        roomName: room, roomId: 'room-fail-1', status: 'failed', detail: '没成', body: '', bodySource: 'none',
        at: Date.parse('2026-12-26T07:00:00.000Z')
      })
      expect(first.ok).toBe(true)
      for (let i = 0; i < 6; i += 1) await Promise.resolve()
      expect(sent).toEqual([{ sessionId: 'room-fail-1', text: '本单失败：没成' }])

      // 同一单同群名再兜底一版：不重复发群说明。
      port({
        roomName: room, status: 'failed', detail: '没成', body: '', bodySource: 'none',
        at: Date.parse('2026-12-26T07:01:00.000Z')
      })
      for (let i = 0; i < 6; i += 1) await Promise.resolve()
      expect(sent).toHaveLength(1)

      // 发群失败只日志，不改变兜底写入结果/终态。
      const logs: Array<Record<string, unknown>> = []
      setGroupTaskRooms({
        postMessage: async () => { throw new Error('group-send-down') }
      } as never)
      const failing = postGenerationFallbackFinishPortOf(store, undefined, (event, fields) => {
        logs.push({ event, ...(fields ?? {}) })
      })
      const result = failing({
        roomName: `${room} 2`, roomId: 'room-fail-2', status: 'failed', detail: '还是没成', body: '', bodySource: 'none',
        at: Date.parse('2026-12-26T07:02:00.000Z')
      })
      expect(result.ok).toBe(true)
      if (!result.ok) return
      for (let i = 0; i < 6; i += 1) await Promise.resolve()
      expect(logs.some((entry) => entry.event === 'post-generation-fail-group-message-failed')).toBe(true)
      const row = store.list({ limit: 100 }).items.find((item) => item.workKey === result.order)
      expect(row?.status).toBe('failed')
    } finally {
      forgetGroupTaskRoomsForTest()
      forgetFailedGroupNoticesForTest()
    }
  })

  it('最新版 stopped 且 payload 恰为 startup stub：回退上一完整版作底，保留 news/steps/roomId，fail=runtime-failed/初判', () => {
    const { db, store } = storeOf()
    const workKey = `postgen:${room}@2026-12-26T05:27:21.023Z`
    const detailRef = { groupName: room, roomId: 'session-real', newsItemId: 'news-1' }
    const news = {
      itemId: 'news-1', title: 'China Stocks Head for Worst Week in Two Months', body: '原文正文',
      publishedAt: '2026-12-25T05:25:39.000Z'
    }
    const basePayload = {
      kind: 'post-generation', currentStep: { index: 0, name: '接初判' }, news, steps: [],
      requestKey: workKey, roomId: 'session-real', roomName: room,
      post: { title: '', body: '', source: 'structured' }
    }
    const baseEntry = {
      workKey, actorKey: 'zodiac-snake', eventKind: 'work',
      status: 'running', occurredAt: '2026-12-26T05:35:51.185Z', recordedAt: '2026-12-26T05:35:51.185Z',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
      titleParams: { object: '关于〈China Stocks Head for Wo…〉的帖子' },
      detailRef, payload: basePayload
    }
    store.appendWorkLog({ ...baseEntry, revision: 31 } as never)
    store.appendWorkLog({
      ...baseEntry, revision: 32, status: 'stopped',
      occurredAt: '2026-12-26T05:55:43.872Z', recordedAt: '2026-12-26T05:55:43.872Z',
      payload: { reason: 'startup-reconciled-unknown' }
    } as never)
    const before = db.prepare(`select seq, payload_json, detail_ref_json from ${workLogPolicy.table} order by seq`).all() as Array<Record<string, unknown>>
    expect(before).toHaveLength(2)
    const approved = '卡在初判：旧版步骤名与交付标记不一致，交付没落步（应用重启后记为 stopped）'
    const port = postGenerationFallbackFinishPortOf(store)
    const result = port({
      roomName: room, roomId: 'session-real', status: 'failed', detail: approved, body: '', bodySource: 'none',
      at: Date.parse('2026-12-26T06:00:00.000Z')
    })
    expect(result.ok).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Array<Record<string, unknown>>
    expect(rows).toHaveLength(3)
    expect(rows[0]!.payload_json).toBe(before[0]!.payload_json)
    expect(rows[1]!.payload_json).toBe(before[1]!.payload_json)
    expect(rows[2]!.status).toBe('failed')
    const payload = JSON.parse(String(rows[2]!.payload_json)) as Record<string, unknown>
    expect(payload.news).toEqual(news)
    expect(payload.steps).toEqual([])
    expect(payload.requestKey).toBe(workKey)
    expect(payload.detail).toBe(approved)
    expect(payload.fail).toEqual({ code: 'runtime-failed', group: room, step: '初判', last: approved })
    const ref = JSON.parse(String(rows[2]!.detail_ref_json)) as Record<string, unknown>
    expect(ref.groupName).toBe(room)
    expect(ref.roomId).toBe('session-real')
  })
})
