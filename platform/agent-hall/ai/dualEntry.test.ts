/**
 * 双入口防重复（设计 §9.7.4）：转发层与主动留痕写同一份记录，谁都不能把对方那行盖掉。
 *
 * 两种形状各一条：
 *  - 转发已写终态 → 同链的跨库事后补（`recordLateWork`）**跳过**并记跳过日志；
 *  - 先有主动留痕的终态 → 转发照常写**新的 revision**，旧行原样保留（不覆盖、不重写历史）。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import { configureAgentTurn, resetAgentTurnForTests } from './agentTurn'
import { configureAgentTaskRecorderForTests, runAgentTask } from './runAgentTask'
import {
  configureWorkRecordRuntime,
  recordLateWork,
  recordWork,
  resetWorkRecordRuntimeForTests,
  type WorkRecordInputWithoutMechanics,
  type WorkRecordStorePort
} from '../runtime/records'

type Row = WorkRecordInputWithoutMechanics & Readonly<{ revision: number }>

function realPort(): { port: WorkRecordStorePort; rows: Row[] } {
  const rows: Row[] = []
  const versions = new Map<string, number>()
  const port: WorkRecordStorePort = {
    latestOf: (workKey) => {
      const list = rows.filter((row) => row.workKey === workKey)
      return list.length === 0 ? undefined : { revision: list[list.length - 1]!.revision }
    },
    append: (input) => {
      const revision = (versions.get(input.workKey) ?? 0) + 1
      versions.set(input.workKey, revision)
      rows.push({
        workKey: input.workKey,
        actorId: input.actorKey,
        event: input.event,
        occurredAt: input.occurredAt,
        titleKey: input.titleKey,
        revision
      })
      return rows.length
    },
    hasRowAt: (workKey, occurredAt) => rows.some((row) => row.workKey === workKey && row.occurredAt === occurredAt),
    hasTerminalRow: (workKey) =>
      rows.some((row) => row.workKey === workKey && ['finish', 'fail', 'stop'].includes(row.event)),
    transaction: (run) => run()
  }
  return { port, rows }
}

beforeEach(() => {
  resetWorkRecordRuntimeForTests()
  resetAgentTurnForTests()
  configureAgentTaskRecorderForTests(null)
})

describe('双入口防重复', () => {
  it('转发已写终态 → 同链 late write 跳过（幂等键命中），不新增行', () => {
    const { port, rows } = realPort()
    const logs: string[] = []
    configureWorkRecordRuntime(port, (event) => logs.push(event))
    configureAgentTurn({
      run: async () => ({ text: 'ok' })
    })
    return runAgentTask({ actorId: 'lead-a', workKey: 'w-1', titleKey: 'k', goal: 'g' }).then(() => {
      const before = rows.length
      const result = recordLateWork({
        workKey: 'w-1',
        actorId: 'lead-a',
        event: 'finish',
        occurredAt: rows[0]!.occurredAt,
        titleKey: 'k'
      })
      expect(result).toEqual({ state: 'skipped', reason: 'duplicate' })
      expect(rows.length).toBe(before)
    })
  })

  it('先有主动留痕的终态 → 转发写新的 revision，旧行原样保留', async () => {
    const { port, rows } = realPort()
    configureWorkRecordRuntime(port)
    configureAgentTurn({ run: async () => ({ text: 'forwarded' }) })

    recordWork({ workKey: 'w-2', actorId: 'lead-b', event: 'finish', occurredAt: '2026-12-17T09:00:00.000Z', titleKey: 'k' })
    const historyBefore = [...rows]

    await runAgentTask({ actorId: 'lead-b', workKey: 'w-2', titleKey: 'k', goal: 'g' })

    // 旧行一行不动；新写的是 start（revision 2）与 finish（revision 3）。
    expect(rows.slice(0, historyBefore.length)).toEqual(historyBefore)
    expect(rows.map((row) => row.event)).toEqual(['finish', 'start', 'finish'])
    expect(rows.map((row) => row.revision)).toEqual([1, 2, 3])
  })
})
