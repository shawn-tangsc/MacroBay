import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
/**
 * 产品真实 store 上的「三路并发」验收（设计 §9.6 验收第 4 条）。
 *
 * 三次写同一 `workKey`、都带着**过期的** revision（模拟三路各自算版本）：版本必须以库为准，
 * 结果是 1/2/3 三行、互不覆盖；任何一次都不许抛错把行丢掉。
 */
import { DatabaseSync } from 'node:sqlite'

import { beforeEach, describe, expect, it } from 'vitest'

import type { WorkLogEntryInput } from '@platform/agent-hall/contracts/workLog'
import { appendVersioned } from '@platform/agent-hall/runtime/versionedAppend'
import { createWorkLogStore } from '@platform/agent-hall'

let database: DatabaseSync

beforeEach(() => {
  database = new DatabaseSync(':memory:')
})

function entry(revision: number): WorkLogEntryInput {
  return {
    workKey: 'chain-concurrency',
    revision,
    actorKey: 'zodiac-rat',
    occurredAt: '2026-12-17T10:00:00.000Z',
    recordedAt: '2026-12-17T10:00:00.000Z',
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction',
    eventKind: 'work',
    status: 'running'
  }
}

describe('同一 workKey 三路并发写', () => {
  it('三路都拿过期版本：写出的 revision 是 1/2/3，不撞车、不丢行', () => {
    const store = createWorkLogStore(database)
    // 三路都以为自己该写第 1 版（路径各自算版本的真实形状）。
    const append = (input: WorkLogEntryInput) =>
      appendVersioned(store, input, () => input.payload, { throwOnFailure: true })
    const first = append(entry(1))
    const second = append(entry(1))
    const third = append(entry(1))

    expect([first, second, third]).toEqual([1, 2, 3])
    const rows = database
      .prepare('select revision from agent_hall_work_log where work_key = ? order by revision')
      .all('chain-concurrency') as Array<{ revision: number }>
    expect(rows.map((row) => row.revision)).toEqual([1, 2, 3])
  })

  it('写失败会抛（throwOnFailure）：调用方留痕，不静默丢行', () => {
    const store = createWorkLogStore(database)
    const first = entry(1)
    appendVersioned(store, first, () => first.payload, { throwOnFailure: true })
    // 同一 revision 直接撞库（绕过版本算法的手写路径）：错误必须冒出来。
    expect(() =>
      store.appendWorkLog({ ...entry(1), payload: { conflict: true } })
    ).toThrow(/UNIQUE/u)
  })
})
