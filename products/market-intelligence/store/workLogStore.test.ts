import {
  WORK_LOG_BODY_RETENTION_DAYS
} from '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { workLogPolicy, type WorkLogEntryInput } from '@platform/agent-hall/contracts/workLog'
import type { ZodiacActorKey } from '@products/market-intelligence/catalogs/zodiacActorKeys'
import { capabilityWorkLogActorDeclarations, capabilityWorkLogActorOf } from '@platform/agent-hall/contracts/capabilityWorkLogActors'
import { migrateAnalysisSchema } from '@platform/ai/analysis-run/store/migration'
import { createWorkLogStore } from '@platform/agent-hall'
import { isReportableWorkLogOf } from '@platform/agent-hall/read/workLogListFilter'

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
type AiActionInput = Extract<WorkLogEntryInput, { eventKind: 'work' }>
type RuleTriggerInput = Extract<WorkLogEntryInput, { eventKind: 'work' }>

function database(): DatabaseSync {
  return new DatabaseSync(':memory:')
}

function aiAction(overrides: Partial<AiActionInput> = {}): AiActionInput {
  return {
    workKey: 'run:run-1',
    revision: 1,
    actorKey: 'zodiac-rat',
    eventKind: 'work',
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
    eventKind: 'work',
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
  handoffTo?: string
  acceptedFrom?: string
  titleParams?: Readonly<Record<string, unknown>>
  payload?: Readonly<Record<string, unknown>>
}> = {}): void {
  rawCounter += 1
  database.prepare(`insert into ${workLogPolicy.table}
    (id, work_key, revision, schema_version, payload_schema_version, occurred_at, recorded_at,
     event_kind, status, actor_key, module_id, trigger_rule_id, title_key,
     title_params_json, detail_ref_json, payload_json, handoff_to, accepted_from)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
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
    JSON.stringify(overrides.titleParams ?? {}), '{}', JSON.stringify(overrides.payload ?? {}),
    overrides.handoffTo ?? null,
    overrides.acceptedFrom ?? null
  )
}

function rows(database: DatabaseSync): readonly Record<string, unknown>[] {
  return database.prepare(`select * from ${workLogPolicy.table} order by seq asc`).all() as Record<string, unknown>[]
}

describe('启动收口', () => {
  it('把上一个进程留在 running 的行收成 stopped（真库）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-hall-reconcile-'))
    try {
      const file = join(dir, 'work.sqlite')
      const first = new DatabaseSync(file)
      migrateAnalysisSchema(first, 7)
      const store = createWorkLogStore(first)
      store.appendWorkLog(aiAction({
        workKey: 'run:stale',
        status: 'running',
        occurredAt: '2026-12-01T00:00:00.000Z',
        recordedAt: '2026-12-01T00:00:00.000Z'
      }))
      first.close()

      const second = new DatabaseSync(file)
      createWorkLogStore(second)
      const after = rows(second).filter((row) => row.work_key === 'run:stale')
      expect(after.map((row) => [row.revision, row.status])).toEqual([[1, 'running'], [2, 'stopped']])
      second.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('链最新一版已经是终态：重启不再补 reconcile 行', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-hall-reconcile-'))
    try {
      const file = join(dir, 'work.sqlite')
      const first = new DatabaseSync(file)
      migrateAnalysisSchema(first, 7)
      const store = createWorkLogStore(first)
      store.appendWorkLog(aiAction({
        workKey: 'postgen:already-done',
        revision: 1,
        status: 'running',
        recordedAt: '2026-12-01T00:00:00.000Z'
      }))
      store.appendWorkLog(aiAction({
        workKey: 'postgen:already-done',
        revision: 2,
        status: 'succeeded',
        occurredAt: '2026-12-01T00:05:00.000Z',
        recordedAt: '2026-12-01T00:05:00.000Z'
      }))
      first.close()

      const second = new DatabaseSync(file)
      createWorkLogStore(second)
      const after = rows(second).filter((row) => row.work_key === 'postgen:already-done')
      expect(after.map((row) => [row.revision, row.status])).toEqual([[1, 'running'], [2, 'succeeded']])
      second.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('链最新一版仍是 running：一条链只补一行，保留对象与详情指针并进入可汇报列表；再重启幂等', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-hall-reconcile-'))
    try {
      const file = join(dir, 'work.sqlite')
      const first = new DatabaseSync(file)
      migrateAnalysisSchema(first, 7)
      const store = createWorkLogStore(first)
      store.appendWorkLog(aiAction({
        workKey: 'postgen:live-chain',
        revision: 1,
        status: 'running',
        occurredAt: '2026-12-01T00:00:00.000Z',
        recordedAt: '2026-12-01T00:00:00.000Z',
        titleParams: { object: '旧对象' },
        detailRef: { roomId: 'old-room' }
      }))
      store.appendWorkLog(aiAction({
        workKey: 'postgen:live-chain',
        revision: 2,
        status: 'running',
        occurredAt: '2026-12-01T00:01:00.000Z',
        recordedAt: '2026-12-01T00:01:00.000Z',
        titleParams: { object: '关于〈未羊 · 资金面〉的帖子' },
        detailRef: { groupName: '巳蛇 · 生成帖子', roomId: 'room-1' }
      }))
      first.close()

      const second = new DatabaseSync(file)
      const reopened = createWorkLogStore(second)
      const chain = rows(second).filter((row) => row.work_key === 'postgen:live-chain')
      expect(chain.map((row) => [row.revision, row.status])).toEqual([[1, 'running'], [2, 'running'], [3, 'stopped']])
      const appended = chain[2]!
      expect(JSON.parse(String(appended.title_params_json))).toEqual({ object: '关于〈未羊 · 资金面〉的帖子' })
      expect(JSON.parse(String(appended.detail_ref_json))).toEqual({ groupName: '巳蛇 · 生成帖子', roomId: 'room-1' })
      expect(JSON.parse(String(appended.payload_json))).toEqual({ reason: 'startup-reconciled-unknown' })
      expect(reopened.list({ reportableOnly: true, actorKeys: ['zodiac-rat'] }).items.map((item) => item.workKey))
        .toContain('postgen:live-chain')
      second.close()

      const third = new DatabaseSync(file)
      createWorkLogStore(third)
      expect(rows(third).filter((row) => row.work_key === 'postgen:live-chain')).toHaveLength(3)
      third.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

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
    const declaration = capabilityWorkLogActorOf('zodiac-rat')

    expect(appended.payloadSchemaVersion).toBe(declaration.payloadSchemaVersion)
    const row = rows(db)[0]!
    expect(row.id).toBe('run:run-1:1')
    expect(row.schema_version).toBe(workLogPolicy.schemaVersion)
    expect(row.payload_schema_version).toBe(declaration.payloadSchemaVersion)
    expect(row.actor_key).toBe('zodiac-rat')
    expect(row.event_kind).toBe('work')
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
    expect(row.event_kind).toBe('work')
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

  it('事件与状态错配被库拒绝：统一 work 只收生命周期状态（abandoned 等旧词不收）；旧类型仍各守各的闭集', () => {
    expect(() => rawInsert(seeded(), { eventKind: 'work', status: 'abandoned' }))
      .toThrow(/CHECK constraint failed/)
    expect(() => rawInsert(seeded(), { eventKind: 'rule-trigger', status: 'succeeded' }))
      .toThrow(/CHECK constraint failed/)
    expect(() => rawInsert(seeded(), { eventKind: 'ai-action', status: 'queued' }))
      .toThrow(/CHECK constraint failed/)
    // 统一类型接受生命周期状态本身。
    rawInsert(seeded(), { eventKind: 'work', status: 'stopped' })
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
    for (const actor of capabilityWorkLogActorDeclarations) rawInsert(db, { actorKey: actor.actorKey })
    const accepted = new Set(rows(db).map((row) => String(row.actor_key)))
    expect(accepted).toEqual(new Set(capabilityWorkLogActorDeclarations.map((actor) => actor.actorKey)))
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

  it('写者拒绝未在登记里声明的事件类型（新写一律 work；旧类型不再算它声明过的）', () => {
    const store = createWorkLogStore(database())
    expect(() => store.appendWorkLog({ ...aiAction({ actorKey: 'zodiac-ox' }), eventKind: 'ai-action' } as never))
      .toThrow(/work-log-actor-kind-undeclared/)
  })

  it('写者拒绝不认识的角色、非法 revision、非 UTC 时刻、缺规则身份的触发行', () => {
    const store = createWorkLogStore(database())
    // 故意越界：证的是写者运行期的拒绝门，类型层本来就写不出这个键。
    expect(() => store.appendWorkLog(aiAction({ actorKey: 'zodiac-cat' as unknown as ZodiacActorKey })))
      .toThrow(/work-log-actor-not-in-roster/)
    expect(() => store.appendWorkLog(aiAction({ revision: 0 }))).toThrow(/work-log-revision-invalid/)
    expect(() => store.appendWorkLog(aiAction({ occurredAt: '2026-12-09 05:00:00' })))
      .toThrow(/work-log-occurred-at-not-utc/)
    // 规则身份门仍留给旧 rule-trigger 类型（新写统一 work 类型不再走它）；这里只确认它按类型生效。
    expect(() => store.appendWorkLog({ ...ruleTrigger({ triggerRuleId: '' }), eventKind: 'rule-trigger' } as never))
      .toThrow(/work-log-actor-kind-undeclared/)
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
      'ux_agent_hall_work_log_work_revision',
      'ix_agent_hall_work_log_occurred',
      'ix_agent_hall_work_log_actor',
      'ix_agent_hall_work_log_kind'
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

describe('workLog.appended：叫醒只带 maxSeq', () => {
  it('提交后发一次 { maxSeq }，不带任何行内容', () => {
    const db = database()
    const events: Array<Record<string, unknown>> = []
    const store = createWorkLogStore(db, { emitAppended: (payload) => { events.push({ ...payload }) } })
    store.appendWorkLog(aiAction())

    expect(events).toEqual([{ maxSeq: 1 }])
    expect(Object.keys(events[0]!)).toEqual(['maxSeq'])
  })
})

describe('workLog.list：游标、折叠与非法请求', () => {
  function seeded(count: number) {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    for (let index = 1; index <= count; index += 1) {
      store.appendWorkLog(aiAction({
        workKey: `run:${index}`, revision: 1,
        occurredAt: `2026-12-09T05:${String(index % 60).padStart(2, '0')}:00.000Z`
      }))
    }
    return { db, store }
  }

  it('两个游标都给＝非法请求，抛错不猜', () => {
    const { store } = seeded(1)
    expect(() => store.list({ afterSeq: 0, beforeSeq: 5 })).toThrow(/work-log-cursor-conflict/)
  })

  it('同一天里最新在最上：三条同日不同时刻，顺序必须是 19:46 → 19:16', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    const at = (hhmm: string): string => `2026-12-11T${hhmm}:00.000Z`
    store.appendWorkLog(aiAction({ workKey: 'run:a', occurredAt: at('19:16'), recordedAt: at('19:16') }))
    store.appendWorkLog(aiAction({ workKey: 'run:b', occurredAt: at('19:32'), recordedAt: at('19:32') }))
    store.appendWorkLog(aiAction({ workKey: 'run:c', occurredAt: at('19:46'), recordedAt: at('19:46') }))
    const items = store.list().items
    expect(items.map((item) => item.workKey)).toEqual(['run:c', 'run:b', 'run:a'])
    // 向后翻（加载更早）的方向同样是新→旧，游标取本页最旧那条。
    const older = store.list({ beforeSeq: items[items.length - 1]!.seq })
    expect(older.items).toEqual([])
    expect(older.nextBeforeSeq).toBe(items[items.length - 1]!.seq)
  })

  it('增量（afterSeq）仍是旧→新：游标从下往上追', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    store.appendWorkLog(aiAction({ workKey: 'run:a' }))
    store.appendWorkLog(aiAction({ workKey: 'run:b' }))
    const first = store.list({ afterSeq: 0 })
    expect(first.items.map((item) => item.workKey)).toEqual(['run:a', 'run:b'])
    store.appendWorkLog(aiAction({ workKey: 'run:c' }))
    const next = store.list({ afterSeq: first.nextAfterSeq ?? 0 })
    expect(next.items.map((item) => item.workKey)).toEqual(['run:c'])
  })

  it('默认页按最近在前，limit 默认 10、上限 100（用户 2026-12-14：首屏就是 10 条）', () => {
    const { store } = seeded(120)
    expect(store.list().items).toHaveLength(10)
    expect(store.list({ limit: 500 }).items).toHaveLength(100)
    expect(store.list({ limit: 500 }).hasMore).toBe(true)
  })

  /**
   * 用户 2026-12-14 第三次催「还是没有默认 10 条数据」的真因：
   * 过滤在渲染层（殿只画可汇报的行）、分页在过滤之前（先取最近 50 行）——当天的行把 50 行占满，
   * 筛完只剩两三条。修法是把「可汇报」下推到读口：先判、再取 10 条。
   */
  it('① 首屏 10 条跨日期：当天 200 条不可汇报 + 7 条可汇报、前一天 5 条可汇报 → 10 条跨两天', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    const at = (day: string): string => `2026-12-${day}T10:00:00.000Z`
    for (let index = 0; index < 200; index += 1) {
      // 没对象、没摘要、没记录数、没对账 → 殿不汇报（只有「谁 · 动作」那一行）。
      store.appendWorkLog(aiAction({ workKey: `noise:${index}`, occurredAt: at('13'), recordedAt: at('13') }))
    }
    for (let index = 0; index < 7; index += 1) {
      store.appendWorkLog(aiAction({ workKey: `today:${index}`, titleParams: { object: `今天的第 ${index} 条` }, occurredAt: at('13'), recordedAt: at('13') }))
    }
    for (let index = 0; index < 5; index += 1) {
      store.appendWorkLog(aiAction({ workKey: `yesterday:${index}`, titleParams: { object: `昨天的第 ${index} 条` }, occurredAt: at('12'), recordedAt: at('12') }))
    }
    const page = store.list({ reportableOnly: true, limit: 10 })
    expect(page.items).toHaveLength(10)
    expect(page.items.filter((item) => item.workKey.startsWith('yesterday:'))).toHaveLength(5)
    expect(page.items.filter((item) => item.workKey.startsWith('today:'))).toHaveLength(5)
    expect(page.items.some((item) => item.workKey.startsWith('noise:'))).toBe(false)
    // ③ 读口给的每条都过得了殿那套判据：渲染层零条被再筛掉。
    for (const item of page.items) expect(isReportableWorkLogOf(item)).toBe(true)
  })

  it('② 可汇报不足 10 条：有几条给几条，hasMore=false（到底）', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    // 不可汇报＝四样都没有的**已结束**行。不能用 `running`：2026-12-15 起「进行中与失败」按
    // 「状态即内容」一律留在殿里（`b6a7fb8c4`，用户当天报的缺陷），拿它当噪音行这条用例就再也测不到分页。
    for (let index = 0; index < 30; index += 1) store.appendWorkLog(aiAction({ workKey: `noise:${index}`, status: 'succeeded' }))
    for (let index = 0; index < 4; index += 1) {
      store.appendWorkLog(aiAction({ workKey: `real:${index}`, status: 'succeeded', titleParams: { object: `第 ${index} 条` } }))
    }
    const page = store.list({ reportableOnly: true, limit: 10 })
    expect(page.items).toHaveLength(4)
    expect(page.hasMore).toBe(false)
  })

  it('④ 恰好 10 条：hasMore 按「给满一页」算，再取一页是空、到底', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    for (let index = 0; index < 10; index += 1) {
      store.appendWorkLog(aiAction({ workKey: `real:${index}`, titleParams: { object: `第 ${index} 条` } }))
    }
    const first = store.list({ reportableOnly: true, limit: 10 })
    expect(first.items).toHaveLength(10)
    expect(first.hasMore).toBe(true)
    const next = store.list({ reportableOnly: true, limit: 10, beforeSeq: first.nextBeforeSeq })
    expect(next.items).toEqual([])
    expect(next.hasMore).toBe(false)
  })

  it('⑤ 折叠先于过滤：同一条链最新一行才是候选（旧版本不会顶上来）', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    store.appendWorkLog(aiAction({ workKey: 'run:chain', revision: 1, status: 'running', titleParams: { object: '旧版本' } }))
    store.appendWorkLog(aiAction({ workKey: 'run:chain', revision: 2, status: 'succeeded', titleParams: {} }))
    const page = store.list({ reportableOnly: true, limit: 10 })
    // 最新那一版没有可汇报内容 → 这条链整条不汇报（不是回落到旧版本）。
    expect(page.items).toEqual([])
  })

  it('可汇报列表隐藏固定角色行并单独报数；全量读口仍能读到它们', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    rawInsert(db, {
      workKey: 'chief:add-members:群:1', actorKey: 'chief', status: 'failed',
      payload: { tokens: { input: 120, output: 30 } }, handoffTo: 'zodiac-snake'
    })
    rawInsert(db, {
      workKey: 'channel:dispatch-1', actorKey: 'channel-bot', status: 'running',
      payload: { tokens: { input: 40, output: 10 } }, acceptedFrom: 'zodiac-snake'
    })
    rawInsert(db, { workKey: 'snake:post-1', actorKey: 'zodiac-snake', status: 'running' })

    const page = store.list({ reportableOnly: true, limit: 10 })
    expect(page.items.map((item) => item.workKey)).toEqual(['snake:post-1'])
    expect(page.hiddenFixedRoleCount).toBe(2)
    // 读口单独返回被隐藏的固定角色行（含 token 与 handoff），首页据此把用量/连线算全；它们不进 items。
    expect(page.hiddenFixedRoleItems?.map((item) => item.workKey).sort()).toEqual(['channel:dispatch-1', 'chief:add-members:群:1'])
    expect(page.hiddenFixedRoleItems?.find((item) => item.actorKey === 'chief')).toMatchObject({
      tokens: { input: 120, output: 30 },
      handoffTo: 'zodiac-snake'
    })
    expect(page.hiddenFixedRoleItems?.find((item) => item.actorKey === 'channel-bot')).toMatchObject({
      tokens: { input: 40, output: 10 },
      acceptedFrom: 'zodiac-snake'
    })

    const all = store.list({ reportableOnly: false, includeUnproductive: true, limit: 10 })
    expect(all.items.map((item) => item.workKey)).toEqual(
      expect.arrayContaining(['chief:add-members:群:1', 'channel:dispatch-1', 'snake:post-1'])
    )
    expect(all.hiddenFixedRoleCount).toBe(0)
    expect(all.hiddenFixedRoleItems).toBeUndefined()
  })

  it('走读口①：succeeded 的 chief 派活只有 target、无 object/summary，也计入隐藏固定角色并出现在 hidden items', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    rawInsert(db, {
      workKey: 'chief:dispatch:ask-1', actorKey: 'chief', status: 'succeeded',
      titleParams: { target: '申猴 · 情报黑市' }, payload: { target: '申猴 · 情报黑市' }
    })
    const page = store.list({ reportableOnly: true, limit: 10 })
    expect(page.items).toEqual([])
    expect(page.hiddenFixedRoleCount).toBe(1)
    expect(page.hiddenFixedRoleItems?.map((item) => item.workKey)).toEqual(['chief:dispatch:ask-1'])
    expect(page.hiddenFixedRoleItems?.[0]).toMatchObject({
      actorKey: 'chief',
      status: 'succeeded',
      titleParams: { target: '申猴 · 情报黑市' }
    })
    expect(page.hiddenFixedRoleItems?.[0]?.summary).toBeUndefined()
    expect(page.hiddenFixedRoleItems?.[0]?.titleParams).not.toHaveProperty('object')
  })

  it('走读口②：skipped 的固定角色行被 SQL 状态过滤排除，不计数也不进 hidden items', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    rawInsert(db, { workKey: 'chief:skipped', actorKey: 'chief', status: 'skipped', eventKind: 'work' })
    const page = store.list({ reportableOnly: true, limit: 10 })
    expect(page.items).toEqual([])
    expect(page.hiddenFixedRoleCount).toBe(0)
    expect(page.hiddenFixedRoleItems).toBeUndefined()
  })

  it('游标失效：afterSeq 落在 oldestSeq-1 之前才算过期', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    for (let index = 1; index <= 3; index += 1) store.appendWorkLog(aiAction({ workKey: `run:${index}` }))
    db.prepare(`delete from ${workLogPolicy.table} where seq = 1`).run()
    // oldest 现在是 2：afterSeq=0 早于 oldest-1=1，中间那行被删过。
    expect(store.list({ afterSeq: 0 }).cursorExpired).toBe(true)
    expect(store.list({ afterSeq: 1 }).cursorExpired).toBe(false)
  })

  it('状态条第 1 段：今天几件（折叠后 succeeded 计）+ 最近一件的键与参数', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    // 同一条链 running → succeeded：折叠后只算一件产出，running 必须归零。
    store.appendWorkLog(aiAction({ workKey: 'run:a', status: 'running', revision: 1, occurredAt: '2026-12-11T01:00:00.000Z' }))
    store.appendWorkLog(aiAction({ workKey: 'run:a', status: 'succeeded', revision: 2, occurredAt: '2026-12-11T01:05:00.000Z' }))
    // 昨天那件不进今天的数。
    store.appendWorkLog(aiAction({ workKey: 'run:b', status: 'succeeded', revision: 1, occurredAt: '2026-12-10T10:00:00.000Z' }))
    const since = '2026-12-11T00:00:00.000Z'
    const rat = store.statusSummary({ since }).find((entry) => entry.actorKey === 'zodiac-rat')!
    expect(rat.todayCount).toBe(1)
    expect(rat.running).toBe(0)
    expect(rat.lastReport).toMatchObject({ workKey: 'run:a', occurredAt: '2026-12-11T01:05:00.000Z' })
    // 「今天」是调用方给的：窗口往前挪，昨天那件也算进来。
    const wide = store.statusSummary({ since: '2026-12-01T00:00:00.000Z' }).find((entry) => entry.actorKey === 'zodiac-rat')!
    expect(wide.todayCount).toBe(2)
    // 没有行的角色：件数 0、最近一件 null（不编一句）。
    const ox = store.statusSummary({ since }).find((entry) => entry.actorKey === 'zodiac-ox')!
    expect(ox).toMatchObject({ todayCount: 0, lastReport: null, running: 0, lastOccurredAt: null })
  })

  it('同一条链只出现一次（按 work_key 折叠取最大 seq）', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    store.appendWorkLog(aiAction({ status: 'running', revision: 1 }))
    store.appendWorkLog(aiAction({ status: 'succeeded', revision: 2 }))
    const page = store.list()
    expect(page.items).toHaveLength(1)
    expect(page.items[0]!.revision).toBe(2)
    expect(page.items[0]!.status).toBe('succeeded')
  })

  /**
   * 殿上第二行摘要（Chief 2026-12-11）：写侧写在 `payload_json.summary`，读口要原样带出来；
   * 旧行 `{}` 就是没有，不给 `summary: ''` 这种假字段。
   */
  it('摘要从 payload_json.summary 带出来；旧行没有就不给这个字段', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    store.appendWorkLog(aiAction({
      workKey: 'run:run-slot',
      actorKey: 'zodiac-rooster',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rooster.aiAction',
      payload: { summary: '过去 8 小时 BTC −1.2%。\n持仓减 1.8%，是去杠杆不是新空。' }
    }))
    store.appendWorkLog(aiAction({ workKey: 'run:run-old', payload: {} }))

    const items = store.list().items
    const withSummary = items.find((item) => item.workKey === 'run:run-slot')
    const without = items.find((item) => item.workKey === 'run:run-old')
    expect(withSummary?.summary).toBe('过去 8 小时 BTC −1.2%。\n持仓减 1.8%，是去杠杆不是新空。')
    expect(without?.summary).toBeUndefined()
  })

  it('afterSeq 只回比游标新的行，nextAfterSeq 是本批最大 seq', () => {
    const { store } = seeded(3)
    const page = store.list({ afterSeq: 1 })
    expect(page.items.map((item) => item.seq)).toEqual([2, 3])
    expect(page.nextAfterSeq).toBe(3)
    expect(page.hasMore).toBe(false)
  })
})

describe('workLog.detail：整条 revision 链与正文过期', () => {
  it('一条链的全部 revision 都回来，顺序按 revision 升序', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    db.prepare(`insert into mi_analysis_event_groups (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run('g1', 1, 'open', 'market', 'm1', '2026-12-09T05:00:00.000Z', '2026-12-09T05:00:00.000Z', '2026-12-09T06:00:00.000Z', '[]', 0, 0, 1, '2026-12-09T05:00:00.000Z', '2026-12-09T05:00:00.000Z')
    db.prepare(`insert into mi_analysis_snapshots (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run('s1', 1, 'g1', '2026-12-09T05:00:00.000Z', '2026-12-09T05:00:00.000Z', 'h1', 'p1', '{}', '[]', '[]', '[]', '{}', '2026-12-09T05:00:00.000Z', '1')
    db.prepare(`insert into mi_analysis_runs (id,schema_version,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run('run-1', 1, 'g1', 's1', 'h1', 'initial', 'signal.market-state.sharp-move', 'idem:run-1', 'succeeded', 1, '1', '1', '1', 1, '2026-12-09T05:00:00.000Z')
    const store = createWorkLogStore(db)
    store.appendWorkLog(aiAction({ status: 'running', revision: 1 }))
    store.appendWorkLog(aiAction({ status: 'succeeded', revision: 2 }))

    const result = store.detail('run:run-1')
    expect(result.items.map((item) => [item.revision, item.status])).toEqual([[1, 'running'], [2, 'succeeded']])
    expect(result.bodyState).toBe('ok')
  })

  it('指针指向别的库（日报期号/播报批）时答 unknown：证不了「在」，也不冒充「已清理」', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    store.appendWorkLog(aiAction({ detailRef: { edition: '2026-12-09:day' } }))

    const result = store.detail('run:run-1')
    expect(result.bodyState).toBe('unknown')
    expect(result.reasonCode).toBe('body-in-other-store')
    expect(result.bodyRetentionDays).toBeUndefined()
  })

  it('指针指向的运行被保留期删掉后：bodyState=expired，带原因码与 14 天，不返回空', () => {
    const db = database()
    migrateAnalysisSchema(db, 7)
    const store = createWorkLogStore(db)
    store.appendWorkLog(aiAction({ detailRef: { runId: 'deleted-run' }, payload: { band: 'x' } }))

    const result = store.detail('run:run-1')
    expect(result.items).toHaveLength(1)
    expect(result.bodyState).toBe('expired')
    expect(result.reasonCode).toBe('body-retention-elapsed')
    expect(result.bodyRetentionDays).toBe(WORK_LOG_BODY_RETENTION_DAYS)
    expect(result.bodyRetentionDays).toBe(14)
  })
})
describe('旧库迁移：mi_work_log → mi_work_log（行数与 seq 一条不少）', () => {
  const OLD_DDL = `CREATE TABLE mi_work_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE, work_key TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    schema_version INTEGER NOT NULL, payload_schema_version INTEGER NOT NULL,
    occurred_at TEXT NOT NULL, recorded_at TEXT NOT NULL,
    event_kind TEXT NOT NULL CHECK (event_kind IN ('rule-trigger','ai-action')),
    status TEXT NOT NULL CHECK (
      (event_kind = 'rule-trigger' AND status IN ('queued','skipped','recorded'))
      OR (event_kind = 'ai-action' AND status IN ('running','succeeded','failed','refused'))),
    actor_key TEXT NOT NULL, module_id TEXT, trigger_rule_id TEXT,
    title_key TEXT NOT NULL,
    title_params_json TEXT NOT NULL DEFAULT '{}',
    detail_ref_json TEXT NOT NULL DEFAULT '{}',
    payload_json TEXT NOT NULL DEFAULT '{}')`

  function oldDatabase() {
    const db = database()
    db.exec(OLD_DDL)
    for (const [index, status] of ['running', 'succeeded'].entries()) {
      db.prepare(`insert into mi_work_log (id,work_key,revision,schema_version,payload_schema_version,occurred_at,recorded_at,event_kind,status,actor_key,title_key)
        values (?,?,?,?,?,?,?,?,?,?,?)`).run(`run:${index}:1`, `run:${index}`, 1, 1, 1, '2026-12-09T05:00:00.000Z', '2026-12-09T05:00:00.000Z', 'ai-action', status, 'zodiac-rat', 'k')
      // 旧库的 CHECK 不认小弟：迁移前它只能写主人名下，这里也照旧。
    }
    return db
  }

  it('打开即迁移：新表行数与旧表相等、seq 保留、旧表消失、新库能收 six-action 的行', () => {
    const db = oldDatabase()
    const before = db.prepare('select seq, id from mi_work_log order by seq').all()
    const store = createWorkLogStore(db)

    // 旧表没了，新表在。
    expect(db.prepare("select 1 as p from sqlite_master where name='mi_work_log'").get()).toBeUndefined()
    const migrated = db.prepare(`select seq, id from ${workLogPolicy.table} order by seq`).all()
    // 迁移保住旧行（seq 不重排）；启动收口会再给旧库里仍在 running 的 run:0 补一条终态。
    expect(migrated.slice(0, before.length)).toEqual(before)
    expect(migrated.slice(before.length).map((row) => row.id)).toEqual(['run:0:2'])

    const ddl = String(
      (db.prepare('select sql from sqlite_master where type=\'table\' and name=?').get(workLogPolicy.table) as Record<string, unknown>).sql
    )
    expect(ddl).toContain("'abandoned'")
    expect(ddl).toContain("'work'")

    store.appendWorkLog(aiAction({ workKey: 'run:new', status: 'stopped' }))
    expect(rows(db)).toHaveLength(4)
    // 迁移后 seq 续着走，不从 1 重来。
    expect(Number(rows(db)[3]!.seq)).toBe(4)
  })
})
