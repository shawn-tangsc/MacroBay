/**
 * 首页流程用到的交接待读字段（§11.1.3）：行里直接带 `handoffTo` / `acceptedFrom`（来自现有列，
 * 不改表、不加读口），首页才能从已加载记录推出交接边。
 */
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createWorkLogActorPolicy, type RosterAgent } from '../contracts/actorRoster'
import { ensureWorkLogSchema, recordWork } from '../store/workLogStore'
import { createWorkLogReader } from './workLogReader'

const text = (value: string) => ({ 'zh-CN': value, 'en-US': value })
const ROSTER: RosterAgent[] = [
  { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead', title: text('a'), order: 1 },
  { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead', title: text('b'), order: 2 }
]
const policy = createWorkLogActorPolicy({ list: () => ROSTER })

let database: DatabaseSync
afterEach(() => database.close())

describe('交接待读字段（首页流程边）', () => {
  it('handoff 行带 handoffTo、接手行带 acceptedFrom；普通行不带', () => {
    database = new DatabaseSync(':memory:')
    ensureWorkLogSchema(database, policy)
    const at = '2026-12-17T10:00:00.000Z'
    recordWork(database, policy, {
      workKey: 'chain-handoff', revision: 1, actorKey: 'lead-a', event: 'handoff', occurredAt: at, recordedAt: at,
      titleKey: 'title.key', handoff: { to: 'lead-b' }
    })
    recordWork(database, policy, {
      workKey: 'chain-accept', revision: 1, actorKey: 'lead-b', event: 'start', occurredAt: at, recordedAt: at,
      titleKey: 'title.key', acceptedFrom: 'lead-a'
    })
    recordWork(database, policy, {
      workKey: 'plain', revision: 1, actorKey: 'lead-a', event: 'start', occurredAt: at, recordedAt: at, titleKey: 'title.key'
    })
    const reader = createWorkLogReader(database, { leadActorKeys: ['lead-a', 'lead-b'] })
    const items = reader.list({ reportableOnly: false, includeUnproductive: true }).items
    const handoff = items.find((item) => item.actorKey === 'lead-a' && item.handoffTo === 'lead-b')
    expect(handoff?.handoffTo).toBe('lead-b')
    expect(items.find((item) => item.actorKey === 'lead-b')?.acceptedFrom).toBe('lead-a')
    const plain = items.find((item) => item.workKey === 'plain')
    expect(plain?.handoffTo).toBeUndefined()
    expect(plain?.acceptedFrom).toBeUndefined()
  })
})
