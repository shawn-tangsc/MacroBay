import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import {
  forgetPostDeliveryOnceForTest, setPersistedPostPublishedLookup
} from '@platform/channels/channelPostDeliveryOnce'
import { forgetGroupTaskRoomsForTest } from '@platform/ai/agent/capabilities/groupTask'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'

import { currentPostSendHandler, setPostSendHandler } from '../contracts/postSend'
import { writeConfirmedPublishedPost } from '../records/postPublishWriteBack'
import { createPublishBoardStore, type PublishBoardStore } from '../store/publishBoardStore'
import { wirePostBoard } from './wirePostBoard'
import { createPostSendHandler, forgetPostSendInFlightForTest } from './postSendService'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

const NOW = 50_000_000_000
const title = '成稿标题：谁做了什么，代价是什么'
const body = '稿'.repeat(220)

function setup() {
  const db = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(db, () => NOW)
  return { db, store }
}

function readyPost(store: PublishBoardStore, id: string): void {
  store.openPost({ id, at: NOW - 60_000 })
  expect(store.markPostReadyOf({ postId: id, title, body, at: NOW - 30_000 })).toBe('ready')
}

afterEach(() => {
  forgetPostSendInFlightForTest()
  forgetPostDeliveryOnceForTest()
  forgetGroupTaskRoomsForTest()
  setPostSendHandler(undefined)
  setPersistedPostPublishedLookup(undefined)
})

describe('§9.40 发送动作 sendPostToChannels：只确认已发 + 删群', () => {
  it('成功：ready→published，不投递、不写 attempt、不过发布核心；onSent 一次；重复/已发再点 already-published 不重做', async () => {
    const { store } = setup()
    const id = 'postgen:send-ok@2026-12-26T00:00:00.000Z'
    readyPost(store, id)
    const sent: Array<Record<string, unknown>> = []
    const send = createPostSendHandler({
      board: store,
      now: () => NOW,
      onSent: (input) => { sent.push(input as unknown as Record<string, unknown>) }
    })
    expect(await send({ postId: id })).toEqual({ ok: true, state: 'published', confirmed: true })
    expect(store.getPost(id)?.state).toBe('published')
    expect(store.attemptsOf(id)).toHaveLength(0)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ postId: id, title, body, at: NOW, version: 1 })
    expect(await send({ postId: id })).toEqual({ ok: true, state: 'published', confirmed: true, code: 'already-published' })
    expect(sent).toHaveLength(1)
    expect(store.attemptsOf(id)).toHaveLength(0)
  })

  it('非 ready / 无此单具名拒绝；不写状态、不调 onSent', async () => {
    const { store } = setup()
    const id = 'postgen:not-ready@2026-12-26T00:00:00.000Z'
    store.openPost({ id, at: NOW })
    const sent: unknown[] = []
    const send = createPostSendHandler({ board: store, onSent: (input) => { sent.push(input) } })
    expect(await send({ postId: id })).toEqual({ ok: false, code: 'not-ready' })
    expect(await send({ postId: 'postgen:missing' })).toEqual({ ok: false, code: 'not-found' })
    expect(sent).toHaveLength(0)
    expect(store.getPost(id)?.state).toBe('writing')
  })

  it('单飞锁：同一 postId 并发第二击 already-sending；首个确认成功后已发再点 already-published，onSent 仅一次', async () => {
    const { store } = setup()
    const id = 'postgen:send-lock@2026-12-26T00:00:00.000Z'
    readyPost(store, id)
    let release!: () => void
    let calls = 0
    const send = createPostSendHandler({
      board: store,
      onSent: async () => {
        calls += 1
        await new Promise<void>((resolve) => { release = resolve })
      }
    })
    const first = send({ postId: id })
    expect(await send({ postId: id })).toEqual({ ok: false, code: 'already-sending' })
    release()
    expect(await first).toEqual({ ok: true, state: 'published', confirmed: true })
    expect(calls).toBe(1)
    expect(store.getPost(id)?.state).toBe('published')
    expect(await send({ postId: id })).toEqual({ ok: true, state: 'published', confirmed: true, code: 'already-published' })
    expect(calls).toBe(1)
  })

  it('本地 board 写失败：failed + 保持 ready、不调 onSent；可重试成功', async () => {
    const { store } = setup()
    const id = 'postgen:send-fail@2026-12-26T00:00:00.000Z'
    readyPost(store, id)
    const sent: unknown[] = []
    let fail = true
    const send = createPostSendHandler({
      board: {
        getPost: (postId) => store.getPost(postId),
        setPostState: (postId, state, at) => {
          if (fail) throw new Error('db-locked')
          return store.setPostState(postId, state, at)
        }
      },
      onSent: (input) => { sent.push(input) }
    })
    expect(await send({ postId: id })).toEqual({ ok: false, code: 'failed', state: 'ready' })
    expect(store.getPost(id)?.state).toBe('ready')
    expect(sent).toHaveLength(0)
    fail = false
    expect(await send({ postId: id })).toEqual({ ok: true, state: 'published', confirmed: true })
    expect(store.getPost(id)?.state).toBe('published')
    expect(sent).toHaveLength(1)
    expect(store.attemptsOf(id)).toHaveLength(0)
  })

  it('持久已发布命中：already-published，不写状态、不调 onSent、不新增 attempt', async () => {
    const { store } = setup()
    const id = 'postgen:persisted@2026-12-26T00:00:00.000Z'
    readyPost(store, id)
    setPersistedPostPublishedLookup(() => ({ status: 'sent' as const, at: NOW }))
    const sent: unknown[] = []
    const send = createPostSendHandler({ board: store, onSent: (input) => { sent.push(input) } })
    expect(await send({ postId: id })).toEqual({ ok: true, state: 'published', confirmed: true, code: 'already-published' })
    expect(sent).toHaveLength(0)
    expect(store.getPost(id)?.state).toBe('ready')
    expect(store.attemptsOf(id)).toHaveLength(0)
  })

  it('确认写回：继承 post/tokens/readyPush，只写 delivery=confirm + confirmedAt/sentConfirmedBy，不写 postAuthority', () => {
    const appended: Array<Record<string, unknown>> = []
    const payload = {
      kind: 'post-generation', schema: 3,
      post: { title, body },
      tokens: { input: 10, output: 2, calls: 1 },
      readyPush: { state: 'sent', channel: 'phone', at: '2026-12-26T00:00:00.000Z' },
      delivery: { state: 'none', channel: 'phone', at: null, reason: 'awaiting-send' }
    }
    const workLog = {
      detail: () => ({
        workKey: 'postgen:confirm@t', bodyState: 'ok' as const,
        items: [{
          revision: 1, actorKey: 'zodiac-snake', titleKey: 'k', titleParams: {},
          detailRef: { groupName: '群' }, payload
        }] as never
      }),
      appendWorkLog: (entry: unknown) => { appended.push(entry as Record<string, unknown>); return entry as never }
    }
    expect(writeConfirmedPublishedPost(workLog as never, { postId: 'postgen:confirm@t', at: NOW })).toBe(true)
    expect(appended).toHaveLength(1)
    const entry = appended[0]!
    expect(entry.status).toBe('succeeded')
    expect(entry.postAuthority).toBeUndefined()
    const next = entry.payload as Record<string, unknown>
    expect(next.post).toEqual({ title, body })
    expect(next.tokens).toEqual({ input: 10, output: 2, calls: 1 })
    expect(next.readyPush).toEqual({ state: 'sent', channel: 'phone', at: '2026-12-26T00:00:00.000Z' })
    expect(next.delivery).toEqual({
      state: 'sent', channel: 'confirm',
      at: new Date(NOW).toISOString(), reason: 'user-confirmed-send'
    })
    expect(next.confirmedAt).toBe(new Date(NOW).toISOString())
    expect(next.sentConfirmedBy).toBe('user')
  })

  it('装配接线：确认成功写回记录、触发一次删群；不写 attempt、不再调发布核心', async () => {
    resetHallStreamForTests()
    const dataDir = mkdtempSync(join(tmpdir(), 'we-media-send-wire-'))
    const db = new DatabaseSync(':memory:')
    const workLog = createWorkLogStoreCore(db)
    const id = `postgen:测试群@${new Date(NOW).toISOString()}`
    workLog.appendWorkLog({
      workKey: id, revision: 1, actorKey: 'zodiac-snake', eventKind: 'work', status: 'succeeded',
      occurredAt: new Date(NOW - 1_000).toISOString(), recordedAt: new Date(NOW - 1_000).toISOString(),
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
      titleParams: {}, detailRef: { groupName: '测试群' },
      payload: {
        kind: 'post-generation', post: { title, body },
        readyPush: { state: 'sent', channel: 'phone', at: new Date(NOW - 500).toISOString() },
        delivery: { state: 'none', channel: 'phone', at: null, reason: 'awaiting-send' }
      }
    })
    const askGoals: string[] = []
    wirePostBoard({
      workLog, dataDir,
      askOtherBot: async ({ goal }) => { askGoals.push(goal); return { ok: true, status: 'ok', text: 'DISSOLVE: ok' } }
    })
    const board = createPublishBoardStore(openSqliteDatabase(join(dataDir, 'publish-board.sqlite')), () => NOW)
    board.openPost({ id, at: NOW - 1_000 })
    board.setGroupName(id, '测试群', NOW - 1_000)
    expect(board.markPostReadyOf({ postId: id, title, body, at: NOW - 500 })).toBe('ready')
    const handler = currentPostSendHandler()
    expect(handler).toBeDefined()
    expect(await handler!({ postId: id })).toEqual({ ok: true, state: 'published', confirmed: true })
    expect(readHallLines().filter((line) => line.text.includes('发送：'))).toHaveLength(1)
    expect(readHallLines().some((line) => line.text.includes('发送：') && line.text.includes('已发'))).toBe(true)
    expect(await handler!({ postId: id })).toEqual({ ok: true, state: 'published', confirmed: true, code: 'already-published' })
    expect(readHallLines().filter((line) => line.text.includes('发送：'))).toHaveLength(1)
    expect(board.getPost(id)?.state).toBe('published')
    expect(board.attemptsOf(id)).toHaveLength(0)
    for (let i = 0; i < 6; i += 1) await Promise.resolve()
    const rows = db.prepare('select payload_json from agent_hall_work_log order by seq').all() as Array<{ payload_json: string }>
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(payload.delivery).toMatchObject({ state: 'sent', channel: 'confirm', reason: 'user-confirmed-send' })
    expect(payload.confirmedAt).toBe((payload.delivery as Record<string, unknown>).at)
    expect(payload.readyPush).toMatchObject({ state: 'sent' })
    expect(askGoals).toHaveLength(1)
    rmSync(dataDir, { recursive: true, force: true })
  })

  it('发送删群：工作记录真实群名优先于发帖行合成群名；全合成不探群不请主 Bot', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'we-media-send-real-group-'))
    const db = new DatabaseSync(':memory:')
    const workLog = createWorkLogStoreCore(db)
    const synthetic = '小道童兜底 · 2026-12-26T05:35:38.211Z'
    const real = '巳蛇 · 生成帖子 · China Stocks Head for Wo… 13:27:21'
    const id = `postgen:${synthetic}@2026-12-26T05:35:38.214Z`
    workLog.appendWorkLog({
      workKey: id, revision: 1, actorKey: 'zodiac-snake', eventKind: 'work', status: 'succeeded',
      occurredAt: new Date(NOW - 1_000).toISOString(), recordedAt: new Date(NOW - 1_000).toISOString(),
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
      titleParams: {}, detailRef: { groupName: real, roomId: 'session-real' },
      payload: {
        kind: 'post-generation', post: { title, body },
        delivery: { state: 'none', channel: 'phone', at: null, reason: 'awaiting-send' }
      }
    })
    const askGoals: string[] = []
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    wirePostBoard({
      workLog, dataDir,
      askOtherBot: async ({ goal }) => { askGoals.push(goal); return { ok: true, status: 'ok', text: `DISSOLVE:${real}` } },
      log: (_level, event, fields) => { logs.push({ event, ...(fields === undefined ? {} : { fields }) }) }
    })
    const board = createPublishBoardStore(openSqliteDatabase(join(dataDir, 'publish-board.sqlite')), () => NOW)
    board.openPost({ id, at: NOW - 1_000 })
    board.setGroupName(id, synthetic, NOW - 1_000)
    expect(board.markPostReadyOf({ postId: id, title, body, at: NOW - 500 })).toBe('ready')
    expect(await currentPostSendHandler()!({ postId: id })).toEqual({ ok: true, state: 'published', confirmed: true })
    for (let i = 0; i < 20; i += 1) await Promise.resolve()
    expect(askGoals).toHaveLength(1)
    expect(askGoals[0]).toContain(real)
    expect(askGoals[0]).not.toContain(synthetic)
    expect(board.getPost(id)?.groupName).toBe(real)
    rmSync(dataDir, { recursive: true, force: true })

    // 工作记录与发帖行都只有合成名：不探群、不请主 Bot，只记 skipped 日志。
    const syntheticDir = mkdtempSync(join(tmpdir(), 'we-media-send-fake-group-'))
    const fakeLog = createWorkLogStoreCore(new DatabaseSync(':memory:'))
    const fakeId = `postgen:${synthetic}@2026-12-26T05:35:38.215Z`
    fakeLog.appendWorkLog({
      workKey: fakeId, revision: 1, actorKey: 'zodiac-snake', eventKind: 'work', status: 'succeeded',
      occurredAt: new Date(NOW - 1_000).toISOString(), recordedAt: new Date(NOW - 1_000).toISOString(),
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
      titleParams: {}, detailRef: { groupName: synthetic },
      payload: {
        kind: 'post-generation', post: { title, body },
        delivery: { state: 'none', channel: 'phone', at: null, reason: 'awaiting-send' }
      }
    })
    const fakeGoals: string[] = []
    const fakeLogs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    wirePostBoard({
      workLog: fakeLog, dataDir: syntheticDir,
      askOtherBot: async ({ goal }) => { fakeGoals.push(goal); return { ok: true, status: 'ok', text: 'DISSOLVE:ok' } },
      log: (_level, event, fields) => { fakeLogs.push({ event, ...(fields === undefined ? {} : { fields }) }) }
    })
    const fakeBoard = createPublishBoardStore(openSqliteDatabase(join(syntheticDir, 'publish-board.sqlite')), () => NOW)
    fakeBoard.openPost({ id: fakeId, at: NOW - 1_000 })
    fakeBoard.setGroupName(fakeId, synthetic, NOW - 1_000)
    expect(fakeBoard.markPostReadyOf({ postId: fakeId, title, body, at: NOW - 500 })).toBe('ready')
    expect(await currentPostSendHandler()!({ postId: fakeId })).toEqual({ ok: true, state: 'published', confirmed: true })
    for (let i = 0; i < 20; i += 1) await Promise.resolve()
    expect(fakeGoals).toHaveLength(0)
    expect(fakeLogs.some((entry) => entry.event === 'post-group-dissolve-skipped'
      && entry.fields?.reason === 'placeholder-group-name')).toBe(true)
    rmSync(syntheticDir, { recursive: true, force: true })
    void logs
  })
})
