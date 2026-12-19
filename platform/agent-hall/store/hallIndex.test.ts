import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { capabilityRegistryAgentRoster } from '../contracts/capabilityRoster'
import {
  createHallIndex,
  createHallIndexWriter,
  hallIndexPolicy,
  hallIndexWorkIdOf,
  type HallIndexEntry
} from './hallIndex'

/**
 * 通用层殿薄索引：主代理人闭集由能力注册表名册派生，不在平台写死名字。
 * 通过「未知主代理人被库约束拒绝、名册里每位主代理人的短键都在闭集里」证明闭集随名册走。
 */
function shortKeyOf(agentId: string): string {
  const dash = agentId.indexOf('-')
  return dash === -1 ? agentId : agentId.slice(dash + 1)
}

const entry = (overrides: Partial<HallIndexEntry> = {}): HallIndexEntry => ({
  id: hallIndexWorkIdOf({
    actor: 'dragon',
    kind: 'release-interpretation',
    objectKey: 'US.CPI|2026-11',
    occurredAt: '2026-12-10T13:45:00.000Z'
  }),
  actor: 'dragon',
  kind: 'release-interpretation',
  objectKey: 'US.CPI|2026-11',
  occurredAt: '2026-12-10T13:45:00.000Z',
  state: 'done',
  detailTable: 'mi_analysis_summaries',
  detailId: 'mi-sum-1',
  ...overrides
})

describe('通用层殿薄索引', () => {
  it('主代理人闭集等于名册里主代理人的短键（不写死具体名字）', () => {
    const expected = capabilityRegistryAgentRoster.list()
      .filter((agent) => agent.role === 'lead')
      .map((agent) => shortKeyOf(agent.agentId))
      .sort()
    expect([...hallIndexPolicy.actors].sort()).toEqual(expected)
    expect(hallIndexPolicy.actors).toContain('dragon')
    expect(hallIndexPolicy.actors).toContain('ox')
  })

  it('不在名册里的主代理人写不进去；名册里每一位主代理人都能写', () => {
    const database = new DatabaseSync(':memory:')
    const hall = createHallIndex(database)
    hall.record(entry())
    // 库约束本身只认名册里的短键：直接插入闭集外的值必须被 CHECK 拒绝。
    const insert = database.prepare(`insert into ${hallIndexPolicy.table}
      (id, zodiac, kind, object_key, occurred_at, state, reason_code, retry_of, detail_table, detail_id)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    expect(() => insert.run(
      hallIndexWorkIdOf({ actor: 'not-a-roster-lead', kind: 'broadcast', objectKey: 'obj-bad', occurredAt: '2026-12-10T13:45:00.000Z' }),
      'not-a-roster-lead', 'broadcast', 'obj-bad', '2026-12-10T13:45:00.000Z', 'done', null, null, 't', 'd'
    )).toThrow(/CHECK constraint failed/i)
    for (const actor of hallIndexPolicy.actors) {
      const workId = hallIndexWorkIdOf({
        actor,
        kind: 'broadcast',
        objectKey: `obj-${actor}`,
        occurredAt: '2026-12-10T13:45:00.000Z'
      })
      hall.record({
        id: workId,
        actor,
        kind: 'broadcast',
        objectKey: `obj-${actor}`,
        occurredAt: '2026-12-10T13:45:00.000Z',
        state: 'done',
        detailTable: 't',
        detailId: 'd'
      })
    }
    expect(hall.list({ kind: 'broadcast' })).toHaveLength(hallIndexPolicy.actors.length)
  })

  it('没做成必须有原因；重做指向原条；跨库 writer 不外抛', () => {
    const database = new DatabaseSync(':memory:')
    const hall = createHallIndex(database)
    expect(() => hall.record(entry({ state: 'failed' }))).toThrow('zodiac-hall:reason-required')
    hall.record(entry())
    const second = entry({
      id: `${entry().id}#2`,
      retryOf: entry().id,
      occurredAt: '2026-12-10T14:30:00.000Z',
      detailId: 'mi-sum-2'
    })
    hall.record(second)
    expect(hall.attemptsOf('US.CPI|2026-11', 'release-interpretation').map((row) => row.detailId))
      .toEqual(['mi-sum-1', 'mi-sum-2'])

    const writer = createHallIndexWriter(undefined, () => undefined)
    const missing = writer.record(entry())
    expect(missing.ok).toBe(false)
    expect(missing.ok === false && missing.reason).toBe('unavailable')
  })
})
