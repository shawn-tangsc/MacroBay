import { describe, expect, it } from 'vitest'

import type { WorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import {
  REVISION_WAKE_PENDING,
  REVISION_WAKE_SENT,
  resumePendingRevisionWakes,
  revisionWakeKeyOf,
  revisionWakeTextOf,
  setRevisionWakeState
} from '@capabilities/we-media'

/**
 * 叫醒祖师爷这一棒（2026-12-15 真机：`post-revise-wake-post-failed` 后改版无声消失）。
 * 判据：①唤醒文本一份（单号/第几版/改后全文/要调 publish_revision）；②失败在记录里留 pending；
 * ③启动时补叫醒一次，成功写回 sent；④已 sent 的不再叫。
 */
type Row = { workKey: string; revision: number; payload: Record<string, unknown> }

const storeOf = (rows: Row[]) => {
  const appended: Row[] = []
  return {
    appended,
    detail: (workKey: string) => ({ items: rows.filter((row) => row.workKey === workKey).map((row) => ({
      workKey,
      revision: row.revision,
      actorKey: 'zodiac-snake',
      eventKind: 'work',
      status: 'succeeded',
      occurredAt: '2026-12-15T00:00:00.000Z',
      recordedAt: '2026-12-15T00:00:00.000Z',
      titleKey: 'k',
      titleParams: {},
      detailRef: {},
      payload: row.payload
    })) }),
    appendWorkLog: (entry: Row) => { appended.push(entry); rows.push(entry); return entry },
    list: () => ({ items: rows.filter((row) => row.workKey === 'postgen:某群@t').slice(-1) })
  } as unknown as Pick<WorkLogStoreCore, 'appendWorkLog' | 'detail' | 'list'> & { appended: Row[] }
}

const rowOf = (wake: string | undefined): Row => ({
  workKey: 'postgen:某群@t',
  revision: 41,
  payload: {
    post: { title: '改后标题', body: '改后正文一整篇' },
    revise: { version: 41, readerFeedback: '加表情', ...(wake === undefined ? {} : { wake }) },
    delivery: { state: 'unrecorded' }
  }
})

describe('叫醒祖师爷', () => {
  it('唤醒文本带单号、第几版、改后全文与要调的工具', () => {
    const text = revisionWakeTextOf({ workKey: 'postgen:某群@t', version: 41, title: '改后标题', body: '改后正文' })
    expect(text).toContain('第 41 版')
    expect(text).toContain('postgen:某群@t')
    expect(text).toContain('改后标题：改后标题')
    expect(text).toContain('改后正文：\n改后正文')
    expect(text).toContain('publish_revision')
    // 同一个幂等键：同一版重放不重复叫醒。
    expect(revisionWakeKeyOf({ workKey: 'postgen:某群@t', version: 41 })).toBe('revision-wake:postgen:某群@t:v41')
  })

  it('叫醒失败 → 记录里留 pending（带原因），不假装交过', () => {
    const store = storeOf([rowOf(undefined)])
    setRevisionWakeState(store, { workKey: 'postgen:某群@t', version: 41, title: '改后标题', body: '改后正文' },
      REVISION_WAKE_PENDING, 'send-http-400')
    expect(store.appended).toHaveLength(1)
    const revise = store.appended[0]!.payload.revise as Record<string, unknown>
    expect(revise.wake).toBe('pending')
    expect(revise.wakeReason).toBe('send-http-400')
    // 正文与版本号都继承下来，补叫醒时才拼得出同一条唤醒消息。
    expect(store.appended[0]!.payload.post).toEqual({ title: '改后标题', body: '改后正文一整篇' })
  })

  it('启动补叫醒：pending 的按同一个幂等键再叫一次，成功写回 sent', async () => {
    const store = storeOf([rowOf(REVISION_WAKE_PENDING)])
    const called: string[] = []
    const count = await resumePendingRevisionWakes({
      store,
      wake: async (input) => { called.push(input.idempotencyKey); return { ok: true, botId: 'b', attempts: 1 } }
    })
    expect(count).toBe(1)
    expect(called).toEqual(['revision-wake:postgen:某群@t:v41'])
    const revise = store.appended.at(-1)!.payload.revise as Record<string, unknown>
    expect(revise.wake).toBe(REVISION_WAKE_SENT)
  })

  it('叫醒把日志口传下去：生产调用方不另传 log，换段失败仍进工作流日志', async () => {
    const store = storeOf([rowOf(REVISION_WAKE_PENDING)])
    const logs: Array<{ level: string; event: string; fields: Record<string, unknown> }> = []
    await resumePendingRevisionWakes({
      store,
      log: (level, event, fields) => logs.push({ level, event, fields: fields ?? {} }),
      wake: async (_input, deps) => {
        deps?.log?.('MI_DSH_FRESH_PART', { state: 'not-started', code: 'dsh-part-busy' })
        return { ok: true, botId: 'b', attempts: 1 }
      }
    })
    expect(logs).toContainEqual({
      level: 'warn',
      event: 'MI_DSH_FRESH_PART',
      fields: { state: 'not-started', code: 'dsh-part-busy' }
    })
  })

  it('原帖投递是 sent 也不拦补叫醒（改版投递是另一条轴）', async () => {
    const rows: Row[] = [{
      workKey: 'postgen:某群@t',
      revision: 41,
      payload: {
        post: { title: '改后标题', body: '改后正文一整篇' },
        revise: { version: 41, wake: 'pending' },
        // 原帖那一份（41 版起就是 sent）：不能拿来判改版发没发。
        delivery: { state: 'sent', channel: 'phone', at: '2026-12-14T21:02:55.000Z' }
      }
    }]
    const store = storeOf(rows)
    const called: string[] = []
    expect(await resumePendingRevisionWakes({
      store,
      wake: async (input) => { called.push(input.idempotencyKey); return { ok: true, botId: 'b', attempts: 1 } }
    })).toBe(1)
    expect(called).toEqual(['revision-wake:postgen:某群@t:v41'])
  })

  it('已经叫醒过（sent）的不再叫；补叫醒仍失败就留 pending，不谎称已交', async () => {
    const done = storeOf([rowOf(REVISION_WAKE_SENT)])
    let woke = 0
    expect(await resumePendingRevisionWakes({ store: done, wake: async () => { woke += 1; return { ok: true, botId: 'b', attempts: 1 } } })).toBe(0)
    expect(woke).toBe(0)

    const still = storeOf([rowOf(REVISION_WAKE_PENDING)])
    const count = await resumePendingRevisionWakes({
      store: still,
      wake: async () => ({ ok: false, code: 'dsh-unavailable', attempts: 4 })
    })
    expect(count).toBe(0)
    expect(still.appended).toHaveLength(0)
  })
})
