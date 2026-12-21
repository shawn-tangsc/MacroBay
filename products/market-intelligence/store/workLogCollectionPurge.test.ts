import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'
import { recordWork } from '@platform/agent-hall'

import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'
import { createWorkLogStore } from '@platform/agent-hall'
import {
  PURGED_COLLECT_WORK_LOG_TABLE,
  purgeMistakenCollectionWorkLogs
} from '@platform/agent-hall/store/workLogCollectionPurge'

/**
 * 误记的定时采集工作记录清理（用户 2026-12-18）：
 * 启动迁移单事务只删 `work_key LIKE 'collect:%'`，其余行一行不动；删前备份、幂等。
 */

let database: DatabaseSync | undefined
afterEach(() => {
  database?.close()
  database = undefined
})

const at = '2026-12-18T04:06:00.000Z'

function writeCollect(workKey: string, actorId: string): void {
  recordWork({
    workKey,
    actorId,
    event: 'start',
    occurredAt: at,
    titleKey: 'workLog.hall.chiefSelfTest',
    payload: { sourceId: 'coindesk-rss' }
  })
  recordWork({
    workKey,
    actorId,
    event: 'finish',
    occurredAt: at,
    titleKey: 'workLog.hall.chiefSelfTest',
    payload: { sourceId: 'coindesk-rss' }
  })
}

function writeNormal(workKey: string): void {
  recordWork({
    workKey,
    actorId: 'zodiac-rat',
    event: 'finish',
    occurredAt: at,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rat.ruleTrigger',
    titleParams: { object: 'BTC 行情' }
  })
}

function countOf(table: string, where = ''): number {
  const row = database!.prepare(`select count(*) as total from ${table} ${where}`).get() as Record<string, unknown> | undefined
  return Number(row?.total ?? 0)
}

describe('启动迁移清理 collect:% 工作记录', () => {
  it('只删 collect:% 行并备份，其余行原样保留；再次启动幂等', () => {
    database = new DatabaseSync(':memory:')
    createWorkLogStore(database)
    writeCollect('collect:coindesk-rss:run-1', 'zodiac-monkey')
    writeCollect('collect:fred:run-2', 'zodiac-dragon')
    writeNormal('normal:rat-1')
    writeNormal('normal:rat-2')
    const beforeNormal = database
      .prepare(`select work_key, status, title_key, payload_json from ${workLogPolicy.table} where work_key not like 'collect:%' order by work_key`)
      .all()
    expect(countOf(workLogPolicy.table, "where work_key like 'collect:%'")).toBe(4)

    // 再过一次启动入口：迁移在 createWorkLogStore 里跑。
    const store = createWorkLogStore(database)

    expect(countOf(workLogPolicy.table, "where work_key like 'collect:%'")).toBe(0)
    expect(countOf(workLogPolicy.table)).toBe(2)
    expect(database
      .prepare(`select work_key, status, title_key, payload_json from ${workLogPolicy.table} where work_key not like 'collect:%' order by work_key`)
      .all()).toEqual(beforeNormal)
    expect(countOf(PURGED_COLLECT_WORK_LOG_TABLE)).toBe(4)
    expect(store.list({ reportableOnly: false, includeUnproductive: true }).items.map((item) => item.workKey))
      .toEqual(['normal:rat-2', 'normal:rat-1'])

    // 幂等：第二次迁移不再删/不再备份。
    expect(purgeMistakenCollectionWorkLogs(database)).toEqual({ removed: 0, backedUp: 0 })
    expect(countOf(PURGED_COLLECT_WORK_LOG_TABLE)).toBe(4)
  })
})
