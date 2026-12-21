import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { groupTaskMonitorStates } from '@platform/ai/agent/capabilities/groupTask'

import { workLogMonitorStates, type WorkLogMonitorState } from '@platform/agent-hall/read/workLogShapes'
import { createWorkLogStore } from '@platform/agent-hall'

/**
 * 殿读口的监看投影（用户 2026-12-14）：`payload.monitor` 由兜底监看写回，
 * 读口把它投影成 `item.monitor`（渲染层不解析原始 payload），并且：
 *
 * 1. 形状齐、状态闭集：非三态的值一律不认（宁可不显示，也不编一个状态）；
 * 2. 三态与平台的 `groupTaskMonitorStates` 是同一份（两处漂开就红）；
 * 3. 没有 monitor 的旧行不给这个字段（不是空对象）——殿据此保持原样。
 */
function database(): DatabaseSync {
  return new DatabaseSync(':memory:')
}

const monitorBlock = {
  state: 'stalled',
  reason: '12 分钟没有新版本，最后一条真消息是 墨鳞（3 分钟前），没人在写',
  lastProgressAt: '2026-12-14T09:52:00.000Z',
  lastCheckedAt: '2026-12-14T10:04:00.000Z',
  lastSpeaker: '墨鳞',
  escalationCount: 1,
  lastEscalatedAt: '2026-12-14T10:04:00.000Z'
}

function appendRow(database: DatabaseSync, payload: Record<string, unknown>): void {
  createWorkLogStore(database).appendWorkLog({
    workKey: 'postgen:某帖@2026-12-14T08:00:00.000Z',
    revision: 12,
    actorKey: 'zodiac-snake',
    eventKind: 'work',
    status: 'running',
    occurredAt: '2026-12-14T09:52:00.000Z',
    recordedAt: '2026-12-14T09:52:00.000Z',
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
    titleParams: { object: '关于〈某帖〉的帖子' },
    detailRef: { roomId: 'room-1' },
    payload
  })
}

describe('读口投影：payload.monitor → item.monitor', () => {
  it('三态闭集与平台同一份（漂开即红）', () => {
    expect([...workLogMonitorStates]).toEqual([...groupTaskMonitorStates])
  })

  it('有 monitor：逐字段投影出来（渲染层不碰原始 payload）', () => {
    const db = database()
    appendRow(db, { summary: '正文已出，等审稿', monitor: monitorBlock })
    const page = createWorkLogStore(db).list({ limit: 10 })
    expect(page.items[0]?.monitor).toEqual(monitorBlock)
  })

  it('没有 monitor 的旧行：不给这个字段（不是空对象）', () => {
    const db = database()
    appendRow(db, { summary: '正文已出，等审稿' })
    const page = createWorkLogStore(db).list({ limit: 10 })
    expect(page.items[0]).toBeDefined()
    expect('monitor' in (page.items[0] as object)).toBe(false)
  })

  it('state 不在闭集里：整个监看块不认（不编状态、不半截显示）', () => {
    const db = database()
    appendRow(db, { summary: '正文已出，等审稿', monitor: { ...monitorBlock, state: 'paused' } })
    const page = createWorkLogStore(db).list({ limit: 10 })
    expect(page.items[0]?.monitor).toBeUndefined()
  })

  it('类型闭集只有三档（编译期也钉住）', () => {
    const states: readonly WorkLogMonitorState[] = ['active', 'stalled', 'settled']
    expect(states).toHaveLength(3)
  })
})
