import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { zstdCompressSync } from 'node:zlib'

import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { setDshProcessAccess } from '@platform/ai/agent/capabilities/runtime'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { forgetPostDeliveryOnceForTest, markPostPublished, setPersistedPostPublishedLookup } from '@platform/channels/channelPostDeliveryOnce'

import { appendRunVersion } from './postGenerationRecordWrite'

function runOf(workKey: string): GroupTaskRun {
  return {
    workKey,
    workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
    roomId: 'room-1', roomName: '巳蛇 · 生成帖子 · 测试', steps: [],
    ok: true, detail: '', seconds: 1, nudges: 0, redos: 0, stuckAt: null
  } as unknown as GroupTaskRun
}

function append(store: ReturnType<typeof createWorkLogStoreCore>, run: GroupTaskRun, revision: number, payload: Readonly<Record<string, unknown>>): void {
  appendRunVersion({
    workLog: store, run, revision, status: 'succeeded', object: '对象', newsItemId: '',
    actorKey: 'zodiac-snake', titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction', payload
  })
}

function latestPayload(store: ReturnType<typeof createWorkLogStoreCore>, workKey: string): Record<string, unknown> {
  const latest = store.detail(workKey).items.at(-1)
  return (latest?.payload ?? {}) as Record<string, unknown>
}

afterEach(() => { forgetPostDeliveryOnceForTest(); setDshProcessAccess(undefined) })

describe('§9.23 终态合并保留已发布 post/delivery，不让空 steps 快照覆盖', () => {
  it('最新版已有 post，终态 payload 的 post 为空 → 保留最新版 post', () => {
    const db = new DatabaseSync(':memory:')
    const store = createWorkLogStoreCore(db)
    const workKey = 'postgen:保留最新版@2026-12-25T00:00:00.000Z'
    const run = runOf(workKey)
    append(store, run, 1, { steps: [], post: { title: '旧标题', body: '旧正文', source: 'structured' } })
    append(store, run, 2, { steps: [], post: { title: '', body: '', source: 'structured' } })
    expect(latestPayload(store, workKey).post).toMatchObject({ title: '旧标题', body: '旧正文' })
  })

  it('§9.23 已发布后 incoming post 即使非空（手交单号）也不覆盖已发布 post', () => {
    const db = new DatabaseSync(':memory:')
    const store = createWorkLogStoreCore(db)
    const workKey = 'postgen:已发布不覆盖@2026-12-25T00:00:00.000Z'
    const run = runOf(workKey)
    markPostPublished(workKey)
    setPersistedPostPublishedLookup(() => ({
      status: 'sent' as const,
      post: { title: '发帖库标题', body: '发帖库正文' }
    }))
    append(store, run, 1, {
      steps: [], post: { title: '发帖库标题', body: '发帖库正文', source: 'structured' },
      delivery: { state: 'sent', channel: 'phone', at: '2026-12-25T02:32:02.534Z' }
    })
    append(store, run, 2, {
      steps: [],
      post: { title: '已交（单号 postgen:已发布不覆盖@2026-12-25T00:00:00.000Z）。', body: '发帖库正文', source: 'legacy' },
      delivery: { state: 'none', channel: 'phone', at: null }
    })
    const payload = latestPayload(store, workKey)
    expect(payload.post).toMatchObject({ title: '发帖库标题', body: '发帖库正文' })
    expect(payload.delivery).toMatchObject({ state: 'sent' })
  })

  it('最新版没有 post、发帖库持久已发布带 post → 补回发帖库成品；最新版已 sent 的 delivery 不被空值覆盖', () => {
    const db = new DatabaseSync(':memory:')
    const store = createWorkLogStoreCore(db)
    const workKey = 'postgen:保留发帖库@2026-12-25T00:00:00.000Z'
    const run = runOf(workKey)
    const delivery = { state: 'sent', channel: 'phone', at: '2026-12-25T01:25:08.944Z' }
    append(store, run, 1, { steps: [], post: { title: '', body: '', source: 'structured' }, delivery })
    setPersistedPostPublishedLookup(() => ({
      status: 'sent' as const, at: Date.parse('2026-12-25T01:25:08.944Z'),
      post: { title: '发帖库标题', body: '发帖库正文' }
    }))
    append(store, run, 2, {
      steps: [], post: { title: '', body: '', source: 'structured' },
      delivery: { state: 'none', channel: 'phone', at: null }
    })
    const payload = latestPayload(store, workKey)
    expect(payload.post).toMatchObject({ title: '发帖库标题', body: '发帖库正文' })
    expect(payload.delivery).toMatchObject({ state: 'sent' })
  })
})

describe('终态写 payload.tokens（成功/失败两态都写；房间日志无 usage，取参与 bot 群会话）', () => {
  const writeSession = (home: string, sessionId: string, usages: ReadonlyArray<Record<string, unknown>>, withUsage = true): void => {
    const dir = join(home, 'sessions', 'ws', sessionId)
    mkdirSync(dir, { recursive: true })
    const events = usages.flatMap((usage, index) => [
      { type: 'turn/start', data: { turn: index + 1 } },
      withUsage
        ? { type: 'assistant/message', data: { turn: index + 1, step: 1, usage } }
        : { type: 'assistant/message', data: { turn: index + 1, step: 1, message: { role: 'assistant', content: [] }, stream: 'end' } }
    ])
    const frames = events.map((event) => zstdCompressSync(Buffer.from(`${JSON.stringify(event)}\n`)))
    writeFileSync(join(dir, 'session.v4.jsonl.zstd'), Buffer.concat(frames))
  }
  const writeState = (home: string, roomId: string, sessions: Record<string, string>): void => {
    mkdirSync(join(home, 'bot'), { recursive: true })
    writeFileSync(join(home, 'bot', 'state.json'), JSON.stringify({
      rooms: { [roomId]: { id: roomId, members: Object.keys(sessions), sessions } }
    }))
  }
  const appendTerminal = (
    store: ReturnType<typeof createWorkLogStoreCore>,
    workKey: string,
    revision: number,
    status: 'succeeded' | 'failed' | 'refused'
  ): void => {
    appendRunVersion({
      workLog: store, run: runOf(workKey), revision, status, object: '对象', newsItemId: '',
      actorKey: 'zodiac-snake', titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction', payload: { ok: status === 'succeeded' }
    })
  }

  it('succeeded 与 failed 都写入整单 tokens；房间日志无 usage 也能从 bot 群会话汇总', () => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-home-'))
    writeSession(home, 'room-1', [{}], false)
    writeState(home, 'room-1', { 'bot-a': 'session-a' })
    writeSession(home, 'session-a', [{ inputTokens: 10, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 0 }])
    setDshProcessAccess({ start: async () => ({ state: 'ready', url: 'http://127.0.0.1:1/?token=x' }) as never, dshHome: home, fetchImpl: fetch })

    const db = new DatabaseSync(':memory:')
    const store = createWorkLogStoreCore(db)
    const successKey = 'postgen:成功态@2026-12-25T00:00:00.000Z'
    const failedKey = 'postgen:失败态@2026-12-25T00:00:00.000Z'
    appendTerminal(store, successKey, 1, 'succeeded')
    appendTerminal(store, failedKey, 1, 'failed')

    for (const workKey of [successKey, failedKey]) {
      const payload = latestPayload(store, workKey)
      expect(payload.tokens).toEqual({ input: 13, output: 2, cached: 3, calls: 1 })
      expect(payload.tokensUnavailable).toBeUndefined()
    }
  })

  it('读不到房间映射 → tokensUnavailable: true，不写假 0（成功态同样写）', () => {
    setDshProcessAccess({ start: async () => ({ state: 'ready', url: 'http://127.0.0.1:1/?token=x' }) as never, dshHome: mkdtempSync(join(tmpdir(), 'dsh-home-empty-')), fetchImpl: fetch })
    const db = new DatabaseSync(':memory:')
    const store = createWorkLogStoreCore(db)
    const workKey = 'postgen:读不到@2026-12-25T00:00:00.000Z'
    appendTerminal(store, workKey, 1, 'succeeded')
    const payload = latestPayload(store, workKey)
    expect(payload.tokens).toBeUndefined()
    expect(payload.tokensUnavailable).toBe(true)
  })

  it('并发写者刚写入真 tokens → 版本冲突重试合并时保留，不被旧的 unavailable 盖掉', () => {
    setDshProcessAccess({ start: async () => ({ state: 'ready', url: 'http://127.0.0.1:1/?token=x' }) as never, dshHome: mkdtempSync(join(tmpdir(), 'dsh-home-empty-')), fetchImpl: fetch })
    const concurrentTokens = { input: 99, output: 9, cached: 3, calls: 2 }
    const rows: Array<{ revision: number; payload?: Record<string, unknown> }> = [{ revision: 1, payload: { schema: 2 } }]
    let attempts = 0
    const store = {
      detail: () => ({ items: rows.map((row) => ({ ...row })) }),
      appendWorkLog: (entry: { revision: number; payload?: Record<string, unknown> }) => {
        attempts += 1
        if (attempts === 1) {
          // 写前读到的还是旧版；另一个写者在这期间写入带真 tokens 的新版。
          rows.push({ revision: 2, payload: { schema: 2, tokens: concurrentTokens } })
          throw new Error('UNIQUE constraint failed: agent_hall_work_log.work_key, agent_hall_work_log.revision')
        }
        rows.push({ revision: entry.revision, ...(entry.payload === undefined ? {} : { payload: entry.payload }) })
        return entry
      }
    }
    appendRunVersion({
      workLog: store as never, run: runOf('postgen:并发@2026-12-25T00:00:00.000Z') as never,
      revision: 2, status: 'succeeded', object: '对象', newsItemId: '', actorKey: 'zodiac-snake',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction', payload: { schema: 2, ok: true }
    })
    const latest = rows.at(-1)!.payload as Record<string, unknown>
    expect(latest.tokens).toEqual(concurrentTokens)
    expect(latest.tokensUnavailable).toBeUndefined()
  })
})
