import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '../store/workLogStore'
import { workLogPolicy } from '../../../contracts/workLog'
import { appendNextVersion } from './workLogAppendNext'

/**
 * 「写下一版」的兜底（2026-12-15 真机）：同一个 workKey 有三路各自算版本号（运行时计数器／
 * workflow 的 lastRevision／监看回写用「折叠行 revision + 1」），撞上同一 revision 就
 * `UNIQUE constraint failed`，那一路的记录静默丢掉，详情停在旧版本（真机卡在 revision 13）。
 */
function storeOf() {
  const db = new DatabaseSync(':memory:')
  return { db, store: createWorkLogStore(db) }
}

const entry = (revision: number, status: 'running' | 'failed' = 'running') => ({
  workKey: 'postgen:群甲@t',
  revision,
  actorKey: 'zodiac-snake' as const,
  eventKind: 'ai-action' as const,
  status,
  occurredAt: '2026-12-14T16:00:00.000Z',
  recordedAt: '2026-12-14T16:00:00.000Z',
  titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
  titleParams: { object: 'x' },
  detailRef: {},
  payload: { kind: 'post-generation' }
})

describe('appendNextVersion：版本号以库为准，撞了重读重试', () => {
  it('内存计数器过期（要用 1，库里已有 2）→ 按库里现值写成 3，不再撞车', () => {
    const { db, store } = storeOf()
    store.appendWorkLog(entry(1) as never)
    store.appendWorkLog(entry(2) as never)
    const written = appendNextVersion(store, entry(1) as never)
    expect(written).toBe(3)
    const rows = db.prepare(`select revision from ${workLogPolicy.table} order by seq`).all() as Array<{ revision: number }>
    expect(rows.map((row) => row.revision)).toEqual([1, 2, 3])
  })

  it('真撞车（另一路刚写下同一版）→ 重试一次写成下一版，记录不丢', () => {
    const { db, store } = storeOf()
    store.appendWorkLog(entry(1) as never)
    store.appendWorkLog(entry(2) as never)
    let droppedOnce = false
    const racing = {
      detail: store.detail,
      appendWorkLog: (input: { revision: number; workKey: string } & Record<string, unknown>) => {
        // 第一次按库里现值算出的 3 已被人抢先写掉 → 抛 UNIQUE；第二次才写进去。
        if (!droppedOnce) {
          droppedOnce = true
          store.appendWorkLog({ ...(input as Record<string, unknown>), revision: 3 } as never)
        }
        return store.appendWorkLog(input as never)
      }
    }
    const collisions: string[] = []
    const written = appendNextVersion(racing as never, entry(1) as never, {
      log: (event: string) => { collisions.push(event) }
    })
    expect(written).toBe(4)
    expect(collisions).toContain('agent-hall.record-revision-collided')
    const rows = db.prepare(`select revision from ${workLogPolicy.table} order by seq`).all() as Array<{ revision: number }>
    expect(rows.map((row) => row.revision)).toEqual([1, 2, 3, 4])
  })

  it('没有 detail 读口时按传入起点写（老调用方不炸）', () => {
    const { db, store } = storeOf()
    const written = appendNextVersion({ appendWorkLog: store.appendWorkLog }, entry(7) as never)
    expect(written).toBe(7)
    const rows = db.prepare(`select revision from ${workLogPolicy.table}`).all() as Array<{ revision: number }>
    expect(rows).toHaveLength(1)
  })
})
