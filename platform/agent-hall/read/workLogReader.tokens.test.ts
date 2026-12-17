/**
 * 旧行仍可读（§9.11 验收⑤）：`payload.tokens` 缺项/只有部分字段时不报错、不补 0；
 * 没有 `tokens` 的行读到 `undefined`。
 */
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createWorkLogActorPolicy, type RosterAgent } from '../contracts/actorRoster'
import { ensureWorkLogSchema, recordWork } from '../store/workLogStore'
import { createWorkLogReader } from './workLogReader'

const policy = createWorkLogActorPolicy({
  list: () => [{ agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead', title: { 'zh-CN': '甲', 'en-US': 'A' }, order: 1 }] satisfies RosterAgent[]
})

let database: DatabaseSync
afterEach(() => database.close())

describe('读口对旧 tokens 行的兼容', () => {
  it('部分字段照读、缺的不补 0；没有 tokens 的行是 undefined', () => {
    database = new DatabaseSync(':memory:')
    ensureWorkLogSchema(database, policy)
    const at = '2026-12-17T10:00:00.000Z'
    const write = (workKey: string, payload?: Readonly<Record<string, unknown>>) =>
      recordWork(database, policy, {
        workKey,
        revision: 1,
        actorKey: 'lead-a',
        event: 'finish',
        occurredAt: at,
        recordedAt: at,
        titleKey: 'title.key',
        ...(payload === undefined ? {} : { payload })
      })
    write('old-partial', { tokens: { input: 100 } })
    write('old-full', { tokens: { input: 100, output: 20, cached: 30, calls: 2 } })
    write('old-none', { summary: '没有用量' })
    const items = createWorkLogReader(database, { leadActorKeys: ['lead-a'] }).list({ reportableOnly: false, includeUnproductive: true }).items
    expect(items.find((item) => item.workKey === 'old-partial')?.tokens).toEqual({ input: 100 })
    expect(items.find((item) => item.workKey === 'old-full')?.tokens).toEqual({ input: 100, output: 20, cached: 30, calls: 2 })
    expect(items.find((item) => item.workKey === 'old-none')?.tokens).toBeUndefined()
  })
})
