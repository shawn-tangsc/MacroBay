import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { forgetPostDeliveryOnceForTest, setPersistedPostPublishedLookup } from '@platform/channels/channelPostDeliveryOnce'
import { setPublishChannelPostPorts, setPublishChannelPostRecordHook } from '@platform/channels/publishChannelPostCore'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { createPublishChannelPostRecordHook } from './publishChannelPostRecordHook'
import { createPostSendHandler, forgetPostSendInFlightForTest } from './postSendService'

const NOW = 50_000_000_000
const title = '成稿标题：谁做了什么，代价是什么'
const body = '稿'.repeat(220)

function setup() {
  const db = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(db, () => NOW)
  const workRecord = {
    workKey: '', revision: 1, status: 'running', actorKey: 'zodiac-snake',
    titleKey: 'k', titleParams: {}, detailRef: {}, payload: { kind: 'post-generation' }
  }
  const workLog = {
    detail: () => ({ workKey: workRecord.workKey, items: [workRecord], bodyState: 'ok' as const }),
    appendWorkLog: (entry: unknown) => entry as never
  }
  setPublishChannelPostRecordHook(createPublishChannelPostRecordHook({ board: store, workLog: workLog as never }))
  return { db, store, workLog, workRecord }
}

function readyPost(store: ReturnType<typeof createPublishBoardStore>, id: string, workRecord: { workKey: string }): void {
  workRecord.workKey = id
  store.openPost({ id, at: NOW - 60_000 })
  expect(store.markPostReadyOf({ postId: id, title, body, at: NOW - 30_000 })).toBe('ready')
}

afterEach(() => {
  forgetPostSendInFlightForTest()
  forgetPostDeliveryOnceForTest()
  setPublishChannelPostRecordHook(null)
  setPublishChannelPostPorts(null as never)
})

describe('§9.34 发送动作 sendPostToChannels', () => {
  it('成功：同一发布核心发送 → published + attempt sent；重复点击/已发再点 already-published 不重发不增 attempt', async () => {
    const { store, workRecord } = setup()
    const id = 'postgen:send-ok@2026-12-26T00:00:00.000Z'
    readyPost(store, id, workRecord)
    const delivered: string[] = []
    setPublishChannelPostPorts({ deliver: async ({ text }) => { delivered.push(text); return { status: 'sent' as const, at: NOW } } })
    const sentCallbacks: string[] = []
    const send = createPostSendHandler({ board: store, onSent: ({ postId }) => { sentCallbacks.push(postId) } })
    expect(await send({ postId: id })).toMatchObject({ ok: true, state: 'published', status: 'sent' })
    expect(store.getPost(id)?.state).toBe('published')
    expect(store.attemptsOf(id)).toMatchObject([{ result: 'sent', attemptNo: 1 }])
    expect(delivered).toHaveLength(1)
    expect(delivered[0]).toBe(`${title}\n\n${body}`)
    expect(await send({ postId: id })).toMatchObject({ ok: true, state: 'published', code: 'already-published' })
    expect(delivered).toHaveLength(1)
    expect(store.attemptsOf(id)).toHaveLength(1)
    expect(sentCallbacks).toEqual([id])
  })

  it('失败/无通道：保持 ready、追加 failed attempt，可重试成功且不新增行', async () => {
    const { store, workRecord } = setup()
    const id = 'postgen:send-retry@2026-12-26T00:00:00.000Z'
    readyPost(store, id, workRecord)
    const statuses: Array<'failed' | 'no-channel' | 'sent'> = ['failed', 'no-channel', 'sent']
    setPublishChannelPostPorts({ deliver: async () => {
      const status = statuses.shift()!
      return { status, at: NOW }
    } })
    const send = createPostSendHandler({ board: store })
    expect(await send({ postId: id })).toMatchObject({ ok: false, code: 'failed', state: 'ready' })
    expect(store.getPost(id)?.state).toBe('ready')
    expect(store.attemptsOf(id).map((attempt) => attempt.result)).toEqual(['failed'])
    expect(await send({ postId: id })).toMatchObject({ ok: false, code: 'no-channel', state: 'ready' })
    expect(store.attemptsOf(id).map((attempt) => [attempt.result, attempt.failureCode])).toEqual([['failed', 'failed'], ['failed', 'no-channel']])
    expect(await send({ postId: id })).toMatchObject({ ok: true, state: 'published', status: 'sent' })
    expect(store.getPost(id)?.state).toBe('published')
    expect(store.attemptsOf(id).map((attempt) => attempt.result)).toEqual(['failed', 'failed', 'sent'])
    expect(store.listBoardPosts().counts).toEqual({ drafting: 0, ready: 0, published: 1 })
  })

  it('单飞锁：同一 postId 并发第二击 already-sending，只投递一次；unconfirmed 按已发', async () => {
    const { store, workRecord } = setup()
    const id = 'postgen:send-lock@2026-12-26T00:00:00.000Z'
    readyPost(store, id, workRecord)
    let release!: (value: { status: 'unconfirmed'; at: number }) => void
    let calls = 0
    setPublishChannelPostPorts({ deliver: async () => { calls += 1; return await new Promise((resolve) => { release = resolve }) } })
    const send = createPostSendHandler({ board: store })
    const first = send({ postId: id })
    expect(await send({ postId: id })).toMatchObject({ ok: false, code: 'already-sending' })
    release({ status: 'unconfirmed', at: NOW })
    expect(await first).toMatchObject({ ok: true, state: 'published', status: 'unconfirmed' })
    expect(calls).toBe(1)
    expect(store.getPost(id)?.state).toBe('published')
    // 已发（unconfirmed）再点：不重发、不增 attempt，并原样带回 unconfirmed 不冒充 sent。
    expect(await send({ postId: id })).toMatchObject({ ok: true, state: 'published', status: 'unconfirmed', code: 'already-published' })
    expect(calls).toBe(1)
    expect(store.attemptsOf(id)).toHaveLength(1)
  })

  it('发帖库 ready 但持久已发布命中：already-published、0 投递，发帖库补成 published 且 attempt 只补一条', async () => {
    for (const persistedStatus of ['sent', 'unconfirmed'] as const) {
      const { store, workRecord } = setup()
      const id = `postgen:persisted-${persistedStatus}@2026-12-26T00:00:00.000Z`
      readyPost(store, id, workRecord)
      setPersistedPostPublishedLookup(() => ({ status: persistedStatus, at: NOW }))
      let delivered = 0
      setPublishChannelPostPorts({ deliver: async () => { delivered += 1; return { status: 'sent' as const, at: NOW } } })
      const send = createPostSendHandler({ board: store })
      expect(await send({ postId: id })).toMatchObject({ ok: true, state: 'published', status: persistedStatus, code: 'already-published' })
      expect(delivered).toBe(0)
      expect(store.getPost(id)?.state).toBe('published')
      expect(store.attemptsOf(id).map((attempt) => [attempt.result, attempt.attemptNo])).toEqual([[persistedStatus, 1]])
      // 已补成 published 后再点：仍 already-published，不重发、不新增 attempt。
      expect(await send({ postId: id })).toMatchObject({ ok: true, state: 'published', status: persistedStatus, code: 'already-published' })
      expect(delivered).toBe(0)
      expect(store.attemptsOf(id)).toHaveLength(1)
      setPersistedPostPublishedLookup(undefined)
      forgetPostDeliveryOnceForTest()
    }
  })

  it('发布成功但记账抛错（recordFailed）：发帖库补成 published + sent attempt，不重复投递', async () => {
    const { store, workRecord } = setup()
    const id = 'postgen:record-failed@2026-12-26T00:00:00.000Z'
    readyPost(store, id, workRecord)
    let delivered = 0
    setPublishChannelPostPorts({ deliver: async () => { delivered += 1; return { status: 'sent' as const, at: NOW } } })
    setPublishChannelPostRecordHook(() => { throw new Error('write-failed') })
    const send = createPostSendHandler({ board: store })
    expect(await send({ postId: id })).toMatchObject({ ok: true, state: 'published', status: 'sent' })
    expect(delivered).toBe(1)
    expect(store.getPost(id)?.state).toBe('published')
    expect(store.attemptsOf(id).map((attempt) => attempt.result)).toEqual(['sent'])
  })

  it('非 ready/无此单具名拒绝；发布核心未配置也不假成功', async () => {
    const { store } = setup()
    const id = 'postgen:not-ready@2026-12-26T00:00:00.000Z'
    store.openPost({ id, at: NOW })
    const send = createPostSendHandler({ board: store })
    expect(await send({ postId: id })).toMatchObject({ ok: false, code: 'not-ready' })
    expect(await send({ postId: 'postgen:missing' })).toMatchObject({ ok: false, code: 'not-found' })
  })
})
