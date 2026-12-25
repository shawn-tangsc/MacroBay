/**
 * 发布写回的守卫（真机 1984：稿发出去了、`payload.post` 还是空的 → 结论写「成稿未成」）。
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'

import { afterEach, describe, expect, it } from 'vitest'

import { deliveryStateOfPublish, writeBackPublishedPost } from '@capabilities/we-media'
import { setDshProcessAccess } from '@platform/ai/agent/capabilities/runtime'

type Row = Readonly<{ payload?: Readonly<Record<string, unknown>>; status: string; revision: number }>

const logOf = (rows: Row[]) => {
  const appended: Array<Record<string, unknown>> = []
  return {
    appended,
    log: {
      detail: () => ({ workKey: 'postgen:群@2026-12-14T08:00:00.000Z', items: rows as never, bodyState: 'ok' as const }),
      appendWorkLog: (entry: unknown) => { appended.push(entry as Record<string, unknown>); return entry as never }
    }
  }
}

describe('发布成功后把成品写回这一单', () => {
  it('最新一版 post 为空、投递 sent → 补写 post 与 delivery，并继承 steps／schema', () => {
    const { log, appended } = logOf([{ revision: 7, status: 'running', payload: { schema: 2, steps: [{ name: '初判' }], plan: { form: 'opinion-comment' } } }])
    const validBody = '正文'.repeat(110)
    const wrote = writeBackPublishedPost(log as never, {
      requestKey: 'postgen:群@2026-12-14T08:00:00.000Z', title: '标题一句', body: validBody, status: 'sent', at: Date.parse('2026-12-14T08:10:00.000Z')
    })
    expect(wrote).toBe(true)
    const payload = appended[0]!.payload as Record<string, unknown>
    expect(payload.post).toEqual({ title: '标题一句', body: validBody })
    expect(payload.schema).toBe(2)                                 // 继承
    expect((payload.steps as unknown[]).length).toBe(1)            // 继承
    expect((payload.delivery as Record<string, unknown>).state).toBe('sent')
    expect(appended[0]!.status).toBe('succeeded')                   // 稿已发＝成了
    expect(appended[0]!.revision).toBe(8)
  })

  it('已经写过同样的内容 → 不重复写版本', () => {
    const { log, appended } = logOf([{ revision: 1, status: 'succeeded', payload: { post: { title: 'T', body: 'B' }, delivery: { state: 'sent' } } }])
    expect(writeBackPublishedPost(log as never, { requestKey: 'postgen:群@2026-12-14T08:00:00.000Z', title: 'T', body: 'B', status: 'sent', at: 1 })).toBe(false)
    expect(appended).toHaveLength(0)
  })

  it('不是 postgen 的链 → 一个字都不写', () => {
    const { log, appended } = logOf([{ revision: 1, status: 'running', payload: {} }])
    expect(writeBackPublishedPost(log as never, { requestKey: 'askbot:别的', title: 'T', body: 'B', status: 'sent', at: 1 })).toBe(false)
    expect(appended).toHaveLength(0)
  })

  it('投递状态映射：sent／failed／unconfirmed／no-channel 四值', () => {
    expect(deliveryStateOfPublish('sent')).toBe('sent')
    expect(deliveryStateOfPublish('failed')).toBe('failed')
    expect(deliveryStateOfPublish('unconfirmed')).toBe('unconfirmed')
    expect(deliveryStateOfPublish('no-channel')).toBe('no-channel')
  })
})

afterEach(() => setDshProcessAccess(undefined))

describe('发布写回（成功态）也写 token，不让成功行两个字段都空着', () => {
  it('base 停在 running 版没有 tokens → 写回时按 detailRef.roomId 汇总参与 bot 群会话', () => {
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

    const { log, appended } = logOf([{
      revision: 7, status: 'running',
      payload: { schema: 2, steps: [{ name: '初判' }], detailRef: { groupName: '群', roomId: 'room-1' } }
    }])
    const validBody = '正文'.repeat(110)
    const wrote = writeBackPublishedPost(log as never, {
      requestKey: 'postgen:群@2026-12-14T08:00:00.000Z', title: '标题一句', body: validBody, status: 'sent', at: Date.parse('2026-12-14T08:10:00.000Z')
    })
    expect(wrote).toBe(true)
    const payload = appended[0]!.payload as Record<string, unknown>
    expect(payload.tokens).toMatchObject({ input: 13, output: 2, cached: 3, calls: 1 })
    expect(payload.tokensUnavailable).toBeUndefined()
  })
})
