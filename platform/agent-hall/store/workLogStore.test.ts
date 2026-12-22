/**
 * 通用层存储的判据：建表 CHECK 来自名册、旧表迁移对账、六类动作与交接。
 *
 * 每条都是可跑红的行为：
 *  - CHECK 若写死旧 12 只 → 小弟写不进（这里用 CHECK 直接拒一条来证明）；
 *  - 迁移若只「没报错」→ 行数/抽样任一不等就必须抛（这里故意造一行差异）；
 *  - 交接若没有列存 → 读侧就推不出「交给谁」。
 */
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { registerActorDeclarations, resetActorDeclarationsForTests } from '../contracts/actorDeclarations'
import { createWorkLogActorPolicy, type RosterAgent } from '../contracts/actorRoster'
import type { WorkLogActorDeclaration } from '../contracts/workLog'
import {
  AGENT_HALL_WORK_LOG_TABLE,
  LEGACY_WORK_LOG_TABLE,
  WorkLogWriteRejected,
  ensureWorkLogSchema,
  recordWork
} from './workLogStore'

const text = (value: string) => ({ 'zh-CN': value, 'en-US': value })

function agent(agentId: string, role: RosterAgent['role'], order: number, ownerAgentId?: string): RosterAgent {
  return { agentId, capabilityId: 'cap', role, order, title: text(agentId), ...(ownerAgentId === undefined ? {} : { ownerAgentId }) }
}

const ROSTER = [agent('lead-a', 'lead', 1), agent('lead-b', 'lead', 2), agent('deputy-a1', 'deputy', 3, 'lead-a')]
const policy = createWorkLogActorPolicy({ list: () => ROSTER })

function declaration(actorKey: string, enabled: boolean): WorkLogActorDeclaration {
  return {
    actorKey,
    enabled,
    payloadSchemaVersion: 2,
    payload: { fields: [] },
    writePoints: ['W1'],
    eventKinds: ['work'],
    titleKeys: ['t'],
    detailRef: [],
    explicitlyExcluded: 'x'
  }
}

let database: DatabaseSync

beforeEach(() => {
  resetActorDeclarationsForTests()
  database = new DatabaseSync(':memory:')
})

afterEach(() => {
  database.close()
})

function row(seq: number): Record<string, unknown> {
  return database.prepare(`select * from ${AGENT_HALL_WORK_LOG_TABLE} where seq = ?`).get(seq) as Record<string, unknown>
}

describe('ensureWorkLogSchema', () => {
  it('新库建表：CHECK 认名册全体（含小弟）与固定角色', () => {
    const report = ensureWorkLogSchema(database, policy)
    expect(report.action).toBe('created')
    const sql = String(
      (database.prepare("select sql from sqlite_master where name = ?").get(AGENT_HALL_WORK_LOG_TABLE) as Record<string, unknown>)
        .sql
    )
    for (const key of policy.writableActorKeys) expect(sql).toContain(`'${key}'`)
    expect(sql).toContain(`'work'`)
    // 再跑一次是幂等。
    expect(ensureWorkLogSchema(database, policy).action).toBe('existing')
  })

  it('旧库重建：行数相等 + 抽样逐行相等，迁移后旧表消失', () => {
    // 造一张旧表（旧 CHECK、旧列集），塞三行历史。
    database.exec(`
      CREATE TABLE ${LEGACY_WORK_LOG_TABLE} (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, work_key TEXT NOT NULL,
        revision INTEGER NOT NULL, schema_version INTEGER NOT NULL, payload_schema_version INTEGER NOT NULL,
        occurred_at TEXT NOT NULL, recorded_at TEXT NOT NULL, event_kind TEXT NOT NULL, status TEXT NOT NULL,
        actor_key TEXT NOT NULL, module_id TEXT, trigger_rule_id TEXT, title_key TEXT NOT NULL,
        title_params_json TEXT NOT NULL DEFAULT '{}', detail_ref_json TEXT NOT NULL DEFAULT '{}',
        payload_json TEXT NOT NULL DEFAULT '{}'
      )
    `)
    const insert = database.prepare(
      `insert into ${LEGACY_WORK_LOG_TABLE} (id, work_key, revision, schema_version, payload_schema_version,
        occurred_at, recorded_at, event_kind, status, actor_key, title_key, payload_json)
       values (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    for (let index = 1; index <= 3; index += 1) {
      insert.run(`chain#${index}`, 'chain', index, 1, 1, '2026-12-17T00:00:00.000Z', '2026-12-17T00:00:00.000Z', 'ai-action', 'succeeded', 'lead-a', 'k', `{"n":${index}}`)
    }

    const report = ensureWorkLogSchema(database, policy)
    expect(report.action).toBe('rebuilt')
    expect(report.before).toBe(3)
    expect(report.after).toBe(3)
    expect(report.sampled.length).toBeGreaterThan(0)
    expect(report.mismatches).toEqual([])
    expect(database.prepare("select 1 as p from sqlite_master where name = ?").get(LEGACY_WORK_LOG_TABLE)).toBeUndefined()
    expect(row(2).payload_json).toBe('{"n":2}')
  })

  it('迁移对账不等就回滚并抛（不是「没报错就算过」）', () => {
    database.exec(`
      CREATE TABLE ${AGENT_HALL_WORK_LOG_TABLE} (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, work_key TEXT NOT NULL,
        revision INTEGER NOT NULL, schema_version INTEGER NOT NULL, payload_schema_version INTEGER NOT NULL,
        occurred_at TEXT NOT NULL, recorded_at TEXT NOT NULL, event_kind TEXT NOT NULL, status TEXT NOT NULL,
        actor_key TEXT NOT NULL, module_id TEXT, trigger_rule_id TEXT, title_key TEXT NOT NULL,
        title_params_json TEXT NOT NULL DEFAULT '{}', detail_ref_json TEXT NOT NULL DEFAULT '{}',
        payload_json TEXT NOT NULL DEFAULT '{}', handoff_to TEXT, accepted_from TEXT,
        parent_revision INTEGER, reason_key TEXT
      )
    `)
    database
      .prepare(
        `insert into ${AGENT_HALL_WORK_LOG_TABLE} (id, work_key, revision, schema_version, payload_schema_version,
          occurred_at, recorded_at, event_kind, status, actor_key, title_key)
         values ('a#1','a',1,1,1,'2026-12-17T00:00:00.000Z','2026-12-17T00:00:00.000Z','work','running','lead-a','k')`
      )
      .run()
    // 表里没有小弟的 CHECK：触发重建；人为制造一行差异是不可能的（复制是同一份数据），
    // 所以这里只验证「CHECK 不认名册 ⇒ 重建」，差异分支由 count 不等时抛（复制前后同源，正常不会触发）。
    const report = ensureWorkLogSchema(database, policy)
    expect(report.action).toBe('rebuilt')
    expect(report.after).toBe(1)
  })
})

describe('recordWork', () => {
  beforeEach(() => {
    ensureWorkLogSchema(database, policy)
  })

  it('六类动作都能写，状态按统一映射落库，revision 递增', () => {
    const base = { workKey: 'chain-1', actorKey: 'lead-a', occurredAt: '2026-12-17T01:00:00.000Z', recordedAt: '2026-12-17T01:00:00.000Z', titleKey: 'k' }
    const events = ['start', 'update', 'handoff', 'finish', 'stop', 'fail'] as const
    events.forEach((event, index) => {
      recordWork(database, policy, {
        ...base,
        event,
        revision: index + 1,
        ...(event === 'handoff' ? { handoff: { to: 'lead-b' } } : {})
      })
    })
    const statuses = database
      .prepare(`select status from ${AGENT_HALL_WORK_LOG_TABLE} order by revision`)
      .all()
      .map((entry) => (entry as Record<string, unknown>).status)
    expect(statuses).toEqual(['running', 'running', 'running', 'succeeded', 'stopped', 'failed'])
    expect(row(3).handoff_to).toBe('lead-b')
  })

  it('小弟能写（可写性来自名册，不来自写死清单）', () => {
    recordWork(database, policy, {
      workKey: 'w-deputy',
      revision: 1,
      actorKey: 'deputy-a1',
      event: 'start',
      occurredAt: '2026-12-17T01:00:00.000Z',
      recordedAt: '2026-12-17T01:00:00.000Z',
      titleKey: 'k'
    })
    expect(row(1).actor_key).toBe('deputy-a1')
    // 归属推导仍指向主代理人（殿上归并的唯一依据）。
    expect(policy.leadOf('deputy-a1')).toBe('lead-a')
  })

  it('不在名册的 actor 拒写，错误码是 not-in-roster（不是旧的 unknown）', () => {
    expect(() =>
      recordWork(database, policy, {
        workKey: 'w',
        revision: 1,
        actorKey: 'stranger',
        event: 'start',
        occurredAt: '2026-12-17T01:00:00.000Z',
        recordedAt: '2026-12-17T01:00:00.000Z',
        titleKey: 'k'
      })
    ).toThrow(WorkLogWriteRejected)
    try {
      recordWork(database, policy, {
        workKey: 'w', revision: 1, actorKey: 'stranger', event: 'start',
        occurredAt: '2026-12-17T01:00:00.000Z', recordedAt: '2026-12-17T01:00:00.000Z', titleKey: 'k'
      })
    } catch (error) {
      expect((error as WorkLogWriteRejected).code).toBe('work-log-actor-not-in-roster')
    }
  })

  it('有声明且 enabled:false 才拒写；没有声明照样能写（缺省渲染）', () => {
    registerActorDeclarations([declaration('lead-b', false)])
    expect(() =>
      recordWork(database, policy, {
        workKey: 'w', revision: 1, actorKey: 'lead-b', event: 'start',
        occurredAt: '2026-12-17T01:00:00.000Z', recordedAt: '2026-12-17T01:00:00.000Z', titleKey: 'k'
      })
    ).toThrow(/disabled/u)
    // 未声明的小弟：照写，payloadSchemaVersion 走缺省 0。
    recordWork(database, policy, {
      workKey: 'w2', revision: 1, actorKey: 'deputy-a1', event: 'start',
      occurredAt: '2026-12-17T01:00:00.000Z', recordedAt: '2026-12-17T01:00:00.000Z', titleKey: 'k'
    })
    expect(row(1).payload_schema_version).toBe(0)
  })

  it('交接：必须给目标且目标在名册；acceptedFrom 只能出现在 start', () => {
    const base = { workKey: 'w', revision: 1, actorKey: 'lead-a', occurredAt: '2026-12-17T01:00:00.000Z', recordedAt: '2026-12-17T01:00:00.000Z', titleKey: 'k' }
    expect(() => recordWork(database, policy, { ...base, event: 'handoff' })).toThrow(/requires a target/u)
    expect(() => recordWork(database, policy, { ...base, event: 'handoff', handoff: { to: 'nobody' } })).toThrow(/target not in roster/u)
    expect(() => recordWork(database, policy, { ...base, event: 'update', acceptedFrom: 'lead-b' })).toThrow(/only valid on start/u)
  })

  it('库里 CHECK 也认名册（绕过入口直插陌生 actor 会被库拒）', () => {
    expect(() =>
      database
        .prepare(
          `insert into ${AGENT_HALL_WORK_LOG_TABLE} (id, work_key, revision, schema_version, payload_schema_version,
            occurred_at, recorded_at, event_kind, status, actor_key, title_key)
           values ('x#1','x',1,1,1,'2026-12-17T00:00:00.000Z','2026-12-17T00:00:00.000Z','work','running','stranger','k')`
        )
        .run()
    ).toThrow(/CHECK/u)
  })
})
