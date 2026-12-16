import { describe, expect, it } from 'vitest'

import { createAgentPlatformDatabase } from '../ai/agent-platform/db/createAgentPlatformDatabase'
import { ChannelDispatchRunRepository } from './ChannelDispatchRunRepository'

/**
 * 值班条读口（用户 2026-12-11）：今日按**读者时区**的自然日，
 * lastAt 是库里 UTC ISO，failed 只数今天失败的。
 */
function insertRun(database: ReturnType<typeof createAgentPlatformDatabase>, id: string, startedAt: string, status: 'started' | 'completed' | 'failed'): void {
  database.connection.prepare(
    `insert into channel_dispatch_runs(dispatch_id, channel_id, work_item_id, conversation_id, status, started_at, finished_at, updated_at)
     values (?, 'ch', ?, 'c-' || ?, ?, ?, null, ?)`
  ).run(id, id, id, status, startedAt, startedAt)
}

describe('ChannelDispatchRunRepository.summaryForDay', () => {
  it('Asia/Shanghai：按本地自然日切，凌晨那条算到今天，前一日 23:00 不算', () => {
    const database = createAgentPlatformDatabase(':memory:')
    const runs = new ChannelDispatchRunRepository(database)
    insertRun(database, 'yesterday-late', '2026-12-10T15:00:00.000Z', 'completed') // 上海 23:00，12-10
    insertRun(database, 'today-early', '2026-12-10T17:00:00.000Z', 'completed') // 上海 01:00，12-11
    insertRun(database, 'today-failed', '2026-12-10T18:00:00.000Z', 'failed') // 上海 02:00，12-11
    const summary = runs.summaryForDay({ timeZone: 'Asia/Shanghai', now: new Date('2026-12-11T00:30:00+08:00') })
    expect(summary.today).toBe(2)
    expect(summary.failed).toBe(1)
    expect(summary.lastAt).toBe('2026-12-10T18:00:00.000Z')
  })

  it('UTC：同一个「现在」下 12-10 23:00Z 不算今天，12-11 00:10Z 才算', () => {
    const database = createAgentPlatformDatabase(':memory:')
    const runs = new ChannelDispatchRunRepository(database)
    insertRun(database, 'u-yesterday', '2026-12-10T23:00:00.000Z', 'completed')
    insertRun(database, 'u-today', '2026-12-11T00:10:00.000Z', 'failed')
    const summary = runs.summaryForDay({ timeZone: 'UTC', now: new Date('2026-12-11T01:00:00.000Z') })
    expect(summary.today).toBe(1)
    expect(summary.failed).toBe(1)
    expect(summary.lastAt).toBe('2026-12-11T00:10:00.000Z')
  })

  it('一条都没有：三个数是 0 / null，不抛错（渲染层据此整条不显示）', () => {
    const database = createAgentPlatformDatabase(':memory:')
    const runs = new ChannelDispatchRunRepository(database)
    expect(runs.summaryForDay({ timeZone: 'Asia/Shanghai', now: new Date('2026-12-11T00:30:00+08:00') }))
      .toEqual({ today: 0, failed: 0, lastAt: null })
  })
})
