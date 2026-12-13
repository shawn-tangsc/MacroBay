import { DatabaseSync } from 'node:sqlite'

import { beforeEach, describe, expect, it } from 'vitest'

import { deliverGroupTaskEvent, forgetGroupTaskSinkForTest } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskSink'
import type { GroupTaskRun } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'

import { workLogPolicy } from '../../../contracts/workLog'
import { createWorkLogStore } from '../store/workLogStore'
import { registerSelfTestWorkLogSink } from './registerSelfTestWorkLogSink'

/**
 * 「测试群能力」的产品侧落点（2026-12-13 改成运行时的 sink）：
 *
 * 1. 一条主记录、revision 递增：开跑 running、收口终态，折叠后只显示最新一版；
 * 2. payload 里每步是各角色自己交的原文 + 各自的时刻与用时（不许占位、不许共用一刻）；
 * 3. 推手机只由 `notify` 事件触发，推失败不作废记录。
 */
function seeded() {
  const db = new DatabaseSync(':memory:')
  const store = createWorkLogStore(db)
  const logs: Array<Record<string, unknown>> = []
  return { db, store, logs }
}

const runOf = (overrides: Partial<GroupTaskRun> = {}): GroupTaskRun => {
  const lead = { id: 'bot-a', name: '卯兔 · 日报社' }
  const second = { id: 'bot-b', name: '酉鸡 · 开盘钟楼' }
  const workflow = {
    workKeyPrefix: 'selftest',
    name: '测试 · 二人接龙',
    lead,
    members: [lead, second],
    goal: '请交一个数据',
    each: { [lead.name]: '一个数据', [second.name]: '一个数据' }
  }
  return Object.freeze({
    workKey: 'selftest:测试 · 二人接龙 · 12:00',
    workflow,
    roomId: 'room-1',
    roomName: '测试 · 二人接龙 · 12:00',
    steps: Object.freeze([]),
    ok: false,
    detail: '进行中',
    seconds: 0,
    nudges: 0,
    redos: 0,
    stuckAt: null,
    ...overrides
  })
}

const rowsOf = (db: DatabaseSync): Record<string, unknown>[] =>
  db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]

beforeEach(() => { forgetGroupTaskSinkForTest() })

describe('测试群能力：产品侧写记录', () => {
  it('开跑写 running、收口写终态；每步原文与用时原样落库', async () => {
    const { db, store, logs } = seeded()
    registerSelfTestWorkLogSink({ workLog: store, log: (level, event, fields) => logs.push({ level, event, ...fields }) })

    const running = runOf()
    await deliverGroupTaskEvent({ kind: 'record', run: running, revision: { revision: 1, status: 'running', actorKey: 'chief', object: running.roomName, summary: '进行中' } })

    const finished = runOf({
      ok: true,
      detail: '通过',
      seconds: 6,
      steps: [
        { at: '2026-12-13T04:00:01.000Z', actor: '卯兔 · 日报社', name: '数据', data: '3.14（随机数）', ms: 1_200, index: 0 },
        { at: '2026-12-13T04:00:04.000Z', actor: '酉鸡 · 开盘钟楼', name: '数据', data: '2.72（随机数）', ms: 3_000, index: 1 }
      ]
    })
    await deliverGroupTaskEvent({ kind: 'record', run: finished, revision: { revision: 2, status: 'succeeded', actorKey: 'chief', object: finished.roomName, summary: '通过 · 6 秒' } })
    await deliverGroupTaskEvent({ kind: 'notify', run: finished })

    const rows = rowsOf(db)
    expect(rows.map((row) => row.revision)).toEqual([1, 2])
    expect(rows.map((row) => row.status)).toEqual(['running', 'succeeded'])
    expect(rows.every((row) => row.actor_key === 'chief')).toBe(true)

    const payload = JSON.parse(String(rows[1]!.payload_json)) as Record<string, unknown>
    expect(payload.steps).toEqual([
      { at: '2026-12-13T04:00:01.000Z', actor: '卯兔 · 日报社', name: '数据', data: '3.14（随机数）', ms: 1_200, index: 0 },
      { at: '2026-12-13T04:00:04.000Z', actor: '酉鸡 · 开盘钟楼', name: '数据', data: '2.72（随机数）', ms: 3_000, index: 1 }
    ])
    expect(payload.calledFirst).toBe('卯兔 · 日报社')
    expect(payload.handoff).toBe('酉鸡 · 开盘钟楼')
    expect(JSON.stringify(payload)).not.toContain('已交')
    // 记录里带 roomId（阶段 1 口径：有就写，没有不编）。
    expect(JSON.parse(String(rows[1]!.detail_ref_json))).toMatchObject({ roomId: 'room-1' })
    // 没给推送入口：notify 事件什么都不做，也不报错。
    expect(logs.filter((entry) => entry.event === 'bypass-embed.self-test-push-failed')).toHaveLength(0)
  })

  it('推失败只记日志，记录照样在（结论不被推送拖垮）', async () => {
    const { db, store, logs } = seeded()
    const sent: unknown[] = []
    registerSelfTestWorkLogSink({
      workLog: store,
      log: (level, event, fields) => logs.push({ level, event, ...fields }),
      submitNotification: async (request) => { sent.push(request); throw new Error('channel-down') }
    })

    const finished = runOf({ ok: false, detail: '卡在点名：卯兔 · 日报社 一直没开口', seconds: 60, stuckAt: { who: '卯兔 · 日报社', step: '第 1 棒' } })
    await deliverGroupTaskEvent({ kind: 'record', run: finished, revision: { revision: 1, status: 'failed', actorKey: 'chief', object: finished.roomName, summary: '卡在 卯兔 · 日报社' } })
    await deliverGroupTaskEvent({ kind: 'notify', run: finished })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(rowsOf(db)).toHaveLength(1)
    expect(sent).toHaveLength(1)
    expect(logs.map((entry) => entry.event)).toContain('bypass-embed.self-test-push-failed')
  })

  it('写记录失败只记日志，不把异常抛回运行时', async () => {
    const { logs } = seeded()
    const failing = { appendWorkLog: () => { throw new Error('CHECK constraint failed') } } as never
    registerSelfTestWorkLogSink({ workLog: failing, log: (level, event, fields) => logs.push({ level, event, ...fields }) })
    const finished = runOf({ ok: true, detail: '通过', seconds: 3 })
    await expect(deliverGroupTaskEvent({ kind: 'record', run: finished, revision: { revision: 2, status: 'succeeded', actorKey: 'chief', object: finished.roomName, summary: '通过' } })).resolves.toBe(true)
    expect(logs.map((entry) => entry.event)).toContain('bypass-embed.self-test-record-failed')
  })
})
