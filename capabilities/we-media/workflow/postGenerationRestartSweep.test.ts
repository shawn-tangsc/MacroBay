import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { postGenerationFinishStateOf } from '@capabilities/we-media'
import { RESTART_INTERRUPTED_DETAIL, closeRestartOrphanedPostOrders } from '@capabilities/we-media'
import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

/**
 * 重启丢单（2026-12-14 真机）：进程重启后运行时的在跑表是空的，那一单既查不到、也没人收口。
 * 至少要做到：启动时按记录把上一进程的 running postgen 单**明白地**收口成失败并说清原因，
 * 不让它静静躺在「进行中」。
 */
const room = '巳蛇 · 生成帖子 · Cayman 法院 20:21:23'

function storeOf() {
  const db = new DatabaseSync(':memory:')
  const store = createWorkLogStoreCore(db)
  return { db, store }
}

function seedRunning(store: ReturnType<typeof storeOf>['store'], workKey: string, extra: Record<string, unknown> = {}) {
  store.appendWorkLog({
    workKey,
    revision: 1,
    actorKey: 'zodiac-snake',
    eventKind: 'work',
    status: 'running',
    occurredAt: '2026-12-14T12:21:23.000Z',
    recordedAt: '2026-12-14T12:21:23.000Z',
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
    titleParams: { object: '关于〈Cayman〉的帖子' },
    detailRef: { groupName: room },
    payload: { kind: 'post-generation', roomName: room, schema: 2, steps: [{ index: 7, name: '正文', data: '【正文】\n稿子' }] }
  } as never)
}

describe('启动清扫：重启没走完的单不许静静躺着', () => {
  it('running postgen 单 → 收口成 failed，写明「应用重启，单没走完」，payload 全部继承', () => {
    const { db, store } = storeOf()
    seedRunning(store, `postgen:${room}@2026-12-14T12:21:23.000Z`)
    const result = closeRestartOrphanedPostOrders({ workLog: store, now: () => Date.parse('2026-12-14T12:30:00.000Z') })
    expect(result.closed).toHaveLength(1)
    const rows = db.prepare(`select status, payload_json, detail_ref_json from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows).toHaveLength(2)
    expect(rows[1]!.status).toBe('failed')
    const payload = JSON.parse(String(rows[1]!.payload_json)) as Record<string, unknown>
    expect(String(payload.detail)).toContain(RESTART_INTERRUPTED_DETAIL)
    expect(payload.restartInterrupted).toBeDefined()
    // 稿子还在：不清 steps，之后兜底仍能按群里已交的几棒收口。
    expect((payload.steps as unknown[]).length).toBe(1)
    expect(payload.schema).toBe(2)
  })

  it('收口后状态查询认得它是「重启丢单」，兜底仍可接手（不是业务下的结论）', () => {
    const { store } = storeOf()
    seedRunning(store, `postgen:${room}@2026-12-14T12:21:23.000Z`)
    closeRestartOrphanedPostOrders({ workLog: store, now: () => 1 })
    expect(postGenerationFinishStateOf(store)({ roomName: room })).toBe('restart-orphaned')
  })

  it('别的线、已收口的单、非 postgen 前缀一律不碰', () => {
    const { db, store } = storeOf()
    seedRunning(store, `askbot:post-xxx-20261214`)
    seedRunning(store, `selftest:${room}@x`)
    const result = closeRestartOrphanedPostOrders({ workLog: store, now: () => 1 })
    expect(result.closed).toHaveLength(0)
    const rows = db.prepare(`select status from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.status === 'running')).toBe(true)
  })
})
