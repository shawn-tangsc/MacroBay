import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { workLogPolicy, type WorkLogEntryInput, type ZodiacActorKey } from '../../../contracts/workLog'
import { workLogActorOf, workLogActors } from '../../../contracts/workLogActors'
import { createWorkLogStore } from './workLogStore'

/**
 * 十二生肖殿的表与唯一写者。这里守的是**能反向变红**的五件事：
 *
 * 1. 一行 = 一次状态变化：同一次工作从 running 到 succeeded 是两行，不是原地 UPDATE；
 * 2. 非法 `event_kind` / `status` / `actor_key` / `revision` 在**库里**就进不来（SQL CHECK，
 *    用例绕过写者直接插，所以证的是 CHECK 本身，不是写者的 if）；
 * 3. `seq` 只增不重用：删掉最大行之后，新行仍拿更大的编号（AUTOINCREMENT 的全部意义）；
 * 4. 灰着的两只没有写点：写者拒绝，但 CHECK 仍认这两个合法键（灰是启用态，不是不认识）；
 * 5. 身份与版本由写者决定：`id = work_key:revision` 取登记表的 `payload_schema_version`。
 */
type AiActionInput = Extract<WorkLogEntryInput, { eventKind: 'ai-action' }>
type RuleTriggerInput = Extract<WorkLogEntryInput, { eventKind: 'rule-trigger' }>

function database(): DatabaseSync {
  return new DatabaseSync(':memory:')
}

function aiAction(overrides: Partial<AiActionInput> = {}): AiActionInput {
  return {
    workKey: 'run:run-1',
    revision: 1,
    actorKey: 'zodiac-rat',
    eventKind: 'ai-action',
    status: 'running',
    occurredAt: '2026-12-09T05:00:00.000Z',
    recordedAt: '2026-12-09T05:00:00.000Z',
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction',
    titleParams: { slot: 'asia' },
    detailRef: { runId: 'run-1' },
    payload: { band: 'risk-off' },
    moduleId: 'market-state',
    ...overrides
  }
}

function ruleTrigger(overrides: Partial<RuleTriggerInput> = {}): RuleTriggerInput {
  return {
    workKey: 'trigger:ledger-1',
    revision: 1,
    actorKey: 'zodiac-rat',
    eventKind: 'rule-trigger',
    status: 'queued',
    triggerRuleId: 'signal.market-state.sharp-move',
    occurredAt: '2026-12-09T05:00:00.000Z',
    recordedAt: '2026-12-09T05:00:00.000Z',
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rat.ruleTrigger',
    titleParams: {},
    detailRef: { ledgerId: 'ledger-1' },
    payload: {},
    ...overrides
  }
}

let rawCounter = 0

/**
 * **绕过 `appendWorkLog`** 直接插：用例要证的是 SQL CHECK 与唯一索引本身。
 * 写者挡住了非法值，不证明库里挡得住——换一个写点仍然会漏进来。
 */
function rawInsert(database: DatabaseSync, overrides: Readonly<{
  id?: string
  workKey?: string
  revision?: number
  eventKind?: string
  status?: string
  actorKey?: string
}> = {}): void {
  rawCounter += 1
  database.prepare(`insert into ${workLogPolicy.table}
    (id, work_key, revision, schema_version, payload_schema_version, occurred_at, recorded_at,
     event_kind, status, actor_key, module_id, trigger_rule_id, title_key,
     title_params_json, detail_ref_json, payload_json)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    overrides.id ?? `raw:${rawCounter}`,
    overrides.workKey ?? `raw:${rawCounter}`,
    overrides.revision ?? 1,
    1, 1,
    '2026-12-09T05:00:00.000Z', '2026-12-09T05:00:00.000Z',
    overrides.eventKind ?? 'ai-action',
    overrides.status ?? 'running',
    overrides.actorKey ?? 'zodiac-rat',
    null, null,
    'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction',
    '{}', '{}', '{}'
  )
}

function rows(database: DatabaseSync): readonly Record<string, unknown>[] {
  return database.prepare(`select * from ${workLogPolicy.table} order by seq asc`).all() as Record<string, unknown>[]
}

describe('mi_work_log：一行 = 一次状态变化', () => {
  it('同一次工作的 running → succeeded 追加两行，链身份不变、revision 递增', () => {
    const db = database()
    const store = createWorkLogStore(db)
    const first = store.appendWorkLog(aiAction())
    const second = store.appendWorkLog(aiAction({ revision: 2, status: 'succeeded', occurredAt: '2026-12-09T05:01:00.000Z', recordedAt: '2026-12-09T05:01:00.000Z' }))

    expect([first.seq, second.seq]).toEqual([1, 2])
    expect([first.id, second.id]).toEqual(['run:run-1:1', 'run:run-1:2'])
    expect(rows(db).map((row) => [row.work_key, row.revision, row.status])).toEqual([
      ['run:run-1', 1, 'running'],
      ['run:run-1', 2, 'succeeded']
    ])
  })

  it('信封列按设计落库：id、版本、参数与指针都不由调用方决定', () => {
    const db = database()
    const store = createWorkLogStore(db)
    const appended = store.appendWorkLog(aiAction())
    const declaration = workLogActorOf('zodiac-rat')

    expect(appended.payloadSchemaVersion).toBe(declaration.payloadSchemaVersion)
    const row = rows(db)[0]!
    expect(row.id).toBe('run:run-1:1')
    expect(row.schema_version).toBe(workLogPolicy.schemaVersion)
    expect(row.payload_schema_version).toBe(declaration.payloadSchemaVersion)
    expect(row.actor_key).toBe('zodiac-rat')
    expect(row.event_kind).toBe('ai-action')
    expect(row.module_id).toBe('market-state')
    expect(row.trigger_rule_id).toBeNull()
    expect(JSON.parse(String(row.title_params_json))).toEqual({ slot: 'asia' })
    expect(JSON.parse(String(row.detail_ref_json))).toEqual({ runId: 'run-1' })
    expect(JSON.parse(String(row.payload_json))).toEqual({ band: 'risk-off' })
  })

  it('规则触发行必须带规则身份，且与动作行是两条人可分的记录', () => {
    const db = database()
    const store = createWorkLogStore(db)
    store.appendWorkLog(ruleTrigger())
    const row = rows(db)[0]!
    expect(row.event_kind).toBe('rule-trigger')
    expect(row.status).toBe('queued')
    expect(row.trigger_rule_id).toBe('signal.market-state.sharp-move')
    expect(row.module_id).toBeNull()
  })

  it('崩溃补记：occurred_at 用运行开始时刻，recorded_at 用真实写入时刻，两个都收', () => {
    const db = database()
    const store = createWorkLogStore(db)
    store.appendWorkLog(aiAction({
      occurredAt: '2026-12-09T05:00:00.000Z',
      recordedAt: '2026-12-09T06:30:00.000Z',
      status: 'failed',
      revision: 2
    }))
    const row = rows(db)[0]!
    expect(row.occurred_at).toBe('2026-12-09T05:00:00.000Z')
    expect(row.recorded_at).toBe('2026-12-09T06:30:00.000Z')
  })
})

describe('mi_work_log：SQL CHECK 是判据（绕过写者直接插）', () => {
  function seeded(): DatabaseSync {
    const db = database()
    createWorkLogStore(db)
    rawInsert(db)
    return db
  }

  it('非法 event_kind 被库拒绝', () => {
    expect(() => rawInsert(seeded(), { eventKind: 'ai_action' })).toThrow(/CHECK constraint failed/)
  })

  it('事件与状态错配被库拒绝：rule-trigger 不许 succeeded、ai-action 不许 queued', () => {
    expect(() => rawInsert(seeded(), { eventKind: 'rule-trigger', status: 'succeeded' }))
      .toThrow(/CHECK constraint failed/)
    expect(() => rawInsert(seeded(), { eventKind: 'ai-action', status: 'queued' }))
      .toThrow(/CHECK constraint failed/)
  })

  it('闭集外的状态词被库拒绝', () => {
    expect(() => rawInsert(seeded(), { status: 'done' })).toThrow(/CHECK constraint failed/)
  })

  it('闭集外的 actor_key 被库拒绝', () => {
    expect(() => rawInsert(seeded(), { actorKey: 'zodiac-cat' })).toThrow(/CHECK constraint failed/)
  })

  it('revision 小于 1 被库拒绝', () => {
    expect(() => rawInsert(seeded(), { revision: 0 })).toThrow(/CHECK constraint failed/)
  })

  it('12 个合法 actor_key 全部被 CHECK 接受（灰的两只也认识）', () => {
    const db = seeded()
    for (const actor of workLogActors) rawInsert(db, { actorKey: actor.actorKey })
    const accepted = new Set(rows(db).map((row) => String(row.actor_key)))
    expect(accepted).toEqual(new Set(workLogActors.map((actor) => actor.actorKey)))
  })

  it('(work_key, revision) 唯一：同一次工作的同一个 revision 不许两行', () => {
    const db = database()
    const store = createWorkLogStore(db)
    store.appendWorkLog(aiAction())
    expect(() => store.appendWorkLog(aiAction({ payload: { band: 'risk-on' } })))
      .toThrow(/UNIQUE constraint failed/)
  })
})

describe('mi_work_log：seq 只增不重用', () => {
  it('删掉最大行之后，新行仍拿更大的编号', () => {
    const db = database()
    const store = createWorkLogStore(db)
    store.appendWorkLog(aiAction({ revision: 1 }))
    store.appendWorkLog(aiAction({ revision: 2 }))
    const third = store.appendWorkLog(aiAction({ revision: 3 }))
    db.prepare(`delete from ${workLogPolicy.table} where seq = ?`).run(third.seq)
    const next = store.appendWorkLog(aiAction({ revision: 4 }))
    expect(next.seq).toBe(third.seq + 1)
  })
})

describe('appendWorkLog：唯一写者的拒绝门', () => {
  it('灰着的两只没有任何写点：写者拒绝替它们写行', () => {
    const store = createWorkLogStore(database())
    for (const actorKey of ['zodiac-horse', 'zodiac-pig'] as const) {
      expect(() => store.appendWorkLog(aiAction({ actorKey }))).toThrow(/work-log-actor-disabled/)
    }
  })

  it('写者拒绝未在登记里声明的事件类型（丑牛只有动作，没有规则触发行）', () => {
    const store = createWorkLogStore(database())
    expect(() => store.appendWorkLog(ruleTrigger({ actorKey: 'zodiac-ox', triggerRuleId: 'signal.calendar.fired' })))
      .toThrow(/work-log-actor-kind-undeclared/)
  })

  it('写者拒绝不认识的角色、非法 revision、非 UTC 时刻、缺规则身份的触发行', () => {
    const store = createWorkLogStore(database())
    // 故意越界：证的是写者运行期的拒绝门，类型层本来就写不出这个键。
    expect(() => store.appendWorkLog(aiAction({ actorKey: 'zodiac-cat' as unknown as ZodiacActorKey })))
      .toThrow(/work-log-actor-unknown/)
    expect(() => store.appendWorkLog(aiAction({ revision: 0 }))).toThrow(/work-log-revision-invalid/)
    expect(() => store.appendWorkLog(aiAction({ occurredAt: '2026-12-09 05:00:00' })))
      .toThrow(/work-log-occurred-at-not-utc/)
    expect(() => store.appendWorkLog(ruleTrigger({ triggerRuleId: '' })))
      .toThrow(/work-log-trigger-rule-missing/)
    expect(() => store.appendWorkLog(aiAction({ titleKey: '' }))).toThrow(/work-log-title-key-missing/)
    expect(() => store.appendWorkLog(aiAction({ workKey: '' }))).toThrow(/work-log-work-key-missing/)
  })
})

describe('mi_work_log：表形状', () => {
  it('四个索引与 AUTOINCREMENT 主键都在', () => {
    const db = database()
    createWorkLogStore(db)
    const indexes = (db.prepare("select name from sqlite_schema where type = 'index' and tbl_name = ?").all(workLogPolicy.table) as Record<string, unknown>[])
      .map((row) => String(row.name))
    expect(indexes).toEqual(expect.arrayContaining([
      'ux_mi_work_log_work_revision',
      'ix_mi_work_log_occurred',
      'ix_mi_work_log_actor',
      'ix_mi_work_log_kind'
    ]))
    const ddl = String((db.prepare("select sql from sqlite_schema where type = 'table' and name = ?").get(workLogPolicy.table) as Record<string, unknown>).sql)
    expect(ddl).toMatch(/seq\s+INTEGER PRIMARY KEY AUTOINCREMENT/)
    // 标题只存键与参数：表里没有「句子」这一列（旧的 `safe_title` 正是要退役的写法）。
    expect(ddl).not.toMatch(/safe_title/)
  })

  it('重复构造存储是幂等的（旧库重开只再确认一次表）', () => {
    const db = database()
    createWorkLogStore(db)
    expect(() => createWorkLogStore(db)).not.toThrow()
  })
})
