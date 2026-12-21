import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { migrateAnalysisSchema } from '@platform/ai/analysis-run/store/migration'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { createWorkLogStore, type WorkLogStore } from '@platform/agent-hall'
import {
  createWorkLogWritePoints, withWorkLogTransaction, workLogActorForTrigger
} from '@platform/agent-hall'
import { recordRunLog } from '@platform/agent-hall/runtime/workLogRunLogTestHelper'

/**
 * 写点 W1–W3、W6 的守卫（设计 §5）。守的是四件能反向变红的事：
 *
 * 1. 账本写下决策 → 殿上同一条链一行，`status` 与 `actor` 都抄对；
 * 2. 账本改写决策 → 追加一行（revision 递增），同一个结论重复写不追加；
 * 3. 运行 queued→running→failed → 两行同 `work_key`、失败码进 `detail_ref_json`；
 * 4. 启动对账的补记：`occurred_at` 用运行开始时刻、`recorded_at` 用现在、`reconciled=true`，重复补不加行；
 * 5. 日志写失败 → 账本那一笔一起回滚（同事务）。
 *
 * 期望值全部从库里读回来，不看写点自己返回的布尔。
 */
const T0 = '2026-12-09T05:00:00.000Z'
const T1 = '2026-12-09T05:01:00.000Z'
const T2 = '2026-12-09T05:05:00.000Z'

type Seeded = Readonly<{ database: DatabaseSync; repository: ReturnType<typeof createMarketAnalysisRepository> }>

function seed(): Seeded {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  const repository = createMarketAnalysisRepository({ storage: sqlite })
  sqlite.database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T1, '[]', 0, 0, 1, T0, T0)
  sqlite.database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('s1', 1, 'g1', T0, T0, 'h1', 'p1', '{}', '[]', '[]', '[]', '{}', T0, '1')
  return { database: sqlite.database, repository }
}

function insertRun(database: DatabaseSync, input: Readonly<{
  id: string
  status: 'queued' | 'running'
  triggerKey: string
  moduleId?: string | null
  startedAt?: string | null
}>): void {
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    input.id, 1, 'market', input.moduleId ?? null, 'g1', 's1', 'h1', 'initial', input.triggerKey,
    `idem:${input.id}`, input.status, 1, '1', '1', '1', 1, T0, input.startedAt ?? null
  )
}

function workLogRows(database: DatabaseSync): readonly Record<string, unknown>[] {
  return database.prepare('select * from agent_hall_work_log order by seq asc').all() as Record<string, unknown>[]
}

describe('W1：账本决策与殿上那一行同生共死', () => {
  it('账本写下 queued → 一行 rule-trigger，actor 与 status 都抄对', () => {
    const { database, repository } = seed()
    repository.appendTriggerLedger({
      id: 'ledger-1', eventGroupId: 'g1', triggerKey: 'signal.market-state.sharp-move', changeHash: 'c1',
      decision: 'queued', reasonCode: 'market-state-sharp-move', snapshotHash: null, analysisRunId: null, createdAt: T0
    })

    const rows = workLogRows(database)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.work_key).toBe('trigger:ledger-1')
    expect(rows[0]!.revision).toBe(1)
    expect(rows[0]!.event_kind).toBe('work')
    expect(rows[0]!.status).toBe('queued')
    expect(rows[0]!.actor_key).toBe('zodiac-rat')
    expect(String(rows[0]!.trigger_rule_id)).toBe('signal.market-state.sharp-move')
    expect(String(rows[0]!.title_key)).toMatch(/\.ruleTrigger$/)
  })

  it('账本改写 queued → skipped：追加第二行，同一个结论重复写不再追加', () => {
    const { database, repository } = seed()
    repository.appendTriggerLedger({
      id: 'ledger-2', eventGroupId: 'g1', triggerKey: 'signal.fear-greed.extreme', changeHash: 'c1',
      decision: 'queued', reasonCode: 'fear-greed-extreme', snapshotHash: null, analysisRunId: null, createdAt: T0
    })
    repository.updateTriggerLedgerDecision('ledger-2', 'skipped', 'day-budget-exhausted')

    const rows = workLogRows(database)
    expect(rows.map((row) => [row.work_key, row.revision, row.status])).toEqual([
      ['trigger:ledger-2', 1, 'queued'],
      ['trigger:ledger-2', 2, 'skipped']
    ])
    expect(rows[0]!.actor_key).toBe('zodiac-tiger')

    // 再写一次同样的结论：不追加（第二次显著度闸门重判同一个跳过，不是新事实）。
    repository.updateTriggerLedgerDecision('ledger-2', 'skipped', 'day-budget-exhausted')
    expect(workLogRows(database)).toHaveLength(2)
  })
})

describe('W2/W3：运行生命周期两行，链身份不变', () => {
  it('queued → running → failed：同 work_key 两行，失败码进 detail_ref_json', () => {
    const { database, repository } = seed()
    insertRun(database, { id: 'run-1', status: 'queued', triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })

    expect(repository.claimRun('run-1', T0)).toBe(true)
    expect(repository.updateRunStatus({ id: 'run-1', status: 'failed', completedAt: T1, failureCode: 'analysis-model-timeout' })).toBe(true)

    const rows = workLogRows(database)
    expect(rows.map((row) => [row.work_key, row.revision, row.status])).toEqual([
      ['run:run-1', 1, 'running'],
      ['run:run-1', 2, 'failed']
    ])
    expect(rows[0]!.actor_key).toBe('zodiac-rat')
    expect(rows[0]!.occurred_at).toBe(T0)
    expect(JSON.parse(String(rows[1]!.detail_ref_json)).failureCode).toBe('analysis-model-timeout')
  })

  it('更细的失败原因码也进 detail_ref（2026-12-16：殿失败行只读到粗码，落到「未记录原因」）', () => {
    const { database, repository } = seed()
    insertRun(database, { id: 'run-2', status: 'queued', triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })
    expect(repository.claimRun('run-2', T0)).toBe(true)
    expect(repository.updateRunStatus({
      id: 'run-2', status: 'failed', completedAt: T1,
      failureCode: 'analysis-provider-error', failureDetailCode: 'dsh-run-not-started'
    })).toBe(true)
    const rows = workLogRows(database).filter((row) => row.work_key === 'run:run-2')
    expect(JSON.parse(String(rows[rows.length - 1]!.detail_ref_json))).toMatchObject({
      failureCode: 'analysis-provider-error',
      failureDetailCode: 'dsh-run-not-started'
    })
  })

  /**
   * 用户 2026-12-11 真库查证：盘口那格 `title_params_json` 与 `payload_json` 全是 `{}`，
   * 殿上只显示裸类型。判据：盘口一次运行写进去的那行，必须带着「16:00 开盘 · BTC/ETH」；
   * 摘要只在该跑**成功**时才有（它来自这一跑自己的 `sessionNarrative`）——
   * 运行中那行按产品裁决不写摘要，见 `sessionOpenWorkLogContent.ts` 头注。
   */
  it('盘口运行写进去的那行带对象；成功那行再带这一盘的两句摘要', () => {
    const { database, repository } = seed()
    insertRun(database, { id: 'run-slot', status: 'queued', triggerKey: 'schedule.europe.open', moduleId: null })

    expect(repository.claimRun('run-slot', T0)).toBe(true)

    const running = workLogRows(database)[0]!
    expect(running.actor_key).toBe('zodiac-rooster')
    expect(JSON.parse(String(running.title_params_json))).toEqual({ object: '16:00 开盘 · BTC/ETH' })
    // 运行中：没有摘要，只有「缺摘要」的账簿——不许拿运行状态冒充盘口读数。
    expect(JSON.parse(String(running.payload_json)).summary).toBeUndefined()

    database.prepare(`insert into mi_analysis_summaries
      (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at)
      values (?,?,?,?,?,?,?,?,?)`).run(
      'sum-slot', 1, 'market', 'run-slot', 'g1', 1,
      JSON.stringify({ sessionNarrative: {
        previous: '过去 8 小时 BTC 从 98.2k 回到 97.4k，ETH 跟跌。',
        judgement: '一线偏弱，二线没破，等美洲盘确认。'
      } }),
      '[]', T1
    )
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    expect(recordRunLog(points, 'run-slot', 'succeeded', T1)).toBe(true)

    const succeeded = workLogRows(database).at(-1)!
    expect(succeeded.status).toBe('succeeded')
    expect(JSON.parse(String(succeeded.title_params_json))).toEqual({ object: '16:00 开盘 · BTC/ETH' })
    const summary = String(JSON.parse(String(succeeded.payload_json)).summary)
    expect(summary).toContain('BTC 从 98.2k 回到 97.4k')
    expect(summary).toContain('等美洲盘确认')
  })

  it('规则触发引起的运行与触发行共用 trigger:<账本行 id>', () => {
    const { database, repository } = seed()
    insertRun(database, { id: 'run-2', status: 'queued', triggerKey: 'signal.capital.window-shift', moduleId: 'capital' })
    repository.appendTriggerLedger({
      id: 'ledger-3', eventGroupId: 'g1', triggerKey: 'signal.capital.window-shift', changeHash: 'c3',
      decision: 'queued', reasonCode: 'capital-window-shift', snapshotHash: 'h1', analysisRunId: 'run-2', createdAt: T0
    })

    expect(repository.claimRun('run-2', T1)).toBe(true)
    const rows = workLogRows(database)
    expect(rows.map((row) => [row.work_key, row.revision, row.status])).toEqual([
      ['trigger:ledger-3', 1, 'queued'],
      ['trigger:ledger-3', 2, 'running']
    ])
    expect(rows[1]!.actor_key).toBe('zodiac-goat')
  })

  it('链身份只认「账本行自己写着这个运行号」：同组后来那行没有引用它，就不许被吸附过去', () => {
    // 2026-12-12 真库实测（副本）：`mi_analysis_trigger_ledger` 1243 行里 decision=queued 而
    // `analysis_run_id` 为空的只有 8 行，全部是 11-27..12-01 的 `schedule.*` 会话行，此后一条都没有
    // ——「入队即跑、回填在后」这个假设被否掉了。可变的是**判定口径**：`workKeyFor` 若从
    // 「按 running 号反查」退化成「取同组最新一行」，往后的运行行就会被吸到别的账本行上，
    // 同一次运行在殿上分成两条。这条用例钉住「链接才是判据」。
    const { database, repository } = seed()
    insertRun(database, { id: 'run-4', status: 'queued', triggerKey: 'signal.capital.window-shift', moduleId: 'capital' })
    repository.appendTriggerLedger({
      id: 'ledger-early', eventGroupId: 'g1', triggerKey: 'signal.capital.window-shift', changeHash: 'c-early',
      decision: 'queued', reasonCode: 'capital-window-shift', snapshotHash: 'h1', analysisRunId: 'run-4', createdAt: T0
    })
    // 同组后来又来一条账本行（另一件事，没有运行）。
    repository.appendTriggerLedger({
      id: 'ledger-later', eventGroupId: 'g1', triggerKey: 'signal.capital.window-shift', changeHash: 'c-later',
      decision: 'skipped', reasonCode: 'day-budget-exhausted', snapshotHash: null, analysisRunId: null, createdAt: T1
    })

    expect(repository.claimRun('run-4', T2)).toBe(true)
    expect(workLogRows(database).map((row) => [row.work_key, row.status])).toEqual([
      ['trigger:ledger-early', 'queued'],
      ['trigger:ledger-later', 'skipped'],
      ['trigger:ledger-early', 'running']
    ])
  })

  it('没有运行行的拒绝：落一行 refused，链身份是这次拒绝', () => {
    const { database, repository } = seed()
    repository.appendRequestRefusal({
      id: 'refusal-1', occurredAt: T0, triggerKey: 'signal.open-interest.window-gap', moduleId: 'open-interest',
      reason: 'budget', errorCode: 'day-budget-exhausted', sentenceKey: 'pages.intelligence.workLog.refusal.budget'
    })

    const rows = workLogRows(database)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.work_key).toBe('refused:refusal-1')
    expect(rows[0]!.status).toBe('refused')
    expect(rows[0]!.actor_key).toBe('zodiac-dog')
  })
})

describe('W6：启动补记与 W3 的交接', () => {
  it('被打断的运行：occurred_at 用运行开始时刻、reconciled=true，重复补不加行', () => {
    const { database, repository } = seed()
    insertRun(database, { id: 'run-3', status: 'running', triggerKey: 'signal.market-state.range-break', moduleId: 'market-state', startedAt: T0 })

    expect(repository.updateRunStatus({ id: 'run-3', status: 'failed', completedAt: T2, failureCode: 'analysis-run-interrupted', failureDetailCode: 'run-stalled' })).toBe(true)

    const rows = workLogRows(database)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.occurred_at).toBe(T0)
    // recorded_at 现在是真实写入时刻（旧实现写 endedAt）；occurred_at 仍是运行开始时刻。
    expect(Number.isFinite(Date.parse(String(rows[0]!.recorded_at)))).toBe(true)
    const detail = JSON.parse(String(rows[0]!.detail_ref_json))
    expect(detail.reconciled).toBe(true)
    expect(detail.failureCode).toBe('analysis-run-interrupted')

    // 运行已经终态：对账再跑一次不会再加行。
    expect(repository.updateRunStatus({ id: 'run-3', status: 'failed', completedAt: T2, failureCode: 'analysis-run-interrupted', failureDetailCode: 'run-stalled' })).toBe(false)
    expect(workLogRows(database)).toHaveLength(1)
  })
})

describe('运行八态 → 日志五态的唯一映射', () => {
  function statusOf(input: { id: string; status: 'failed' | 'invalid-output' | 'cancelled' | 'stale' | 'superseded' }): string {
    const { database, repository } = seed()
    insertRun(database, { id: input.id, status: 'running', triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state', startedAt: T0 })
    expect(repository.updateRunStatus({ id: input.id, status: input.status, completedAt: T1, failureCode: 'x' })).toBe(true)
    return String(workLogRows(database)[0]!.status)
  }

  it('failed / invalid-output → failed', () => {
    expect(statusOf({ id: 'run-f', status: 'failed' })).toBe('failed')
    expect(statusOf({ id: 'run-io', status: 'invalid-output' })).toBe('failed')
  })

  it('cancelled / stale / superseded → abandoned（开始过、没产出、不是出错）', () => {
    expect(statusOf({ id: 'run-c', status: 'cancelled' })).toBe('stopped')
    expect(statusOf({ id: 'run-s', status: 'stale' })).toBe('stopped')
    expect(statusOf({ id: 'run-sp', status: 'superseded' })).toBe('stopped')
  })
})

describe('写点失败 → 整笔回滚', () => {
  it('日志写不进去时，账本那一行也不留', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const database = sqlite.database
    migrateAnalysisSchema(database, 7)
    database.prepare(`insert into mi_analysis_event_groups
      (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T1, '[]', 0, 0, 1, T0, T0)

    // 写者当场失败（唯一写入口抛错）：账本那一笔必须跟着回滚。
    // 这个桩只用来「让写入口当场抛错」，读口成员给最小空实现即可（类型随读口扩展要跟上）。
    const failingStore: WorkLogStore = {
      appendWorkLog: () => { throw new Error('work-log-write-failed') },
      statusSummary: () => [],
      list: () => ({ items: [], nextAfterSeq: null, nextBeforeSeq: null, oldestSeq: null, hasMore: false, cursorExpired: false }),
      detail: () => ({ workKey: '', items: [], bodyState: 'ok' }),
      completeness: () => ({ cutoff: T0, historical: 0, byActor: [] })
    }
    const points = createWorkLogWritePoints({ database, workLog: failingStore })

    expect(() => withWorkLogTransaction(database, () => {
      database.prepare(`insert into mi_analysis_trigger_ledger (id,schema_version,event_group_id,trigger_key,change_hash,decision,reason_code,snapshot_hash,analysis_run_id,created_at,delivered_at,evidence_json)
        values (?,?,?,?,?,?,?,?,?,?,?,?)`).run('ledger-9', 1, 'g1', 'signal.market-state.sharp-move', 'c9', 'queued', 'r', null, null, T0, T0, null)
      points.triggerDecided({
        ledgerRowId: 'ledger-9', triggerKey: 'signal.market-state.sharp-move', decision: 'queued',
        reasonCode: 'r', createdAt: T0
      })
    })).toThrow()

    const ledger = database.prepare('select count(*) as count from mi_analysis_trigger_ledger').get() as Record<string, unknown>
    expect(Number(ledger.count)).toBe(0)
    expect(workLogRows(database)).toHaveLength(0)
  })
})

describe('归属推导不回落', () => {
  it('认得出的触发键解到对应生肖，认不出的返回 undefined', () => {
    expect(workLogActorForTrigger('signal.market-state.sharp-move')).toBe('zodiac-rat')
    expect(workLogActorForTrigger('signal.fear-greed.extreme')).toBe('zodiac-tiger')
    expect(workLogActorForTrigger('signal.capital.window-shift')).toBe('zodiac-goat')
    expect(workLogActorForTrigger('signal.open-interest.window-gap')).toBe('zodiac-dog')
    expect(workLogActorForTrigger('schedule.asia.open')).toBe('zodiac-rooster')
    // 日历发布解读的署名已从辰龙移交给丑牛（69564d82a）：映射表是唯一一处，这里跟着它走。
    expect(workLogActorForTrigger('signal.macro-calendar.release-initial')).toBe('zodiac-ox')
    expect(workLogActorForTrigger('news.manual', 'news-sentiment')).toBe('zodiac-monkey')
    expect(workLogActorForTrigger('something.unregistered')).toBeUndefined()
  })
})

describe('W4/W5：跨库事后补记（业务成功即成功，日志失败不回滚业务）', () => {
  it('a. 日志写抛错：业务行在、殿上缺一行；下次启动补上恰好一次', () => {
    const { database } = seed()
    database.exec('create table business_editions (key text primary key, occurred_at text not null)')
    database.prepare('insert into business_editions (key, occurred_at) values (?,?)').run('2026-12-09:day', T0)

    const failing: WorkLogStore = { appendWorkLog: () => { throw new Error('work-log-write-failed') }, statusSummary: () => [], list: () => ({ items: [], nextAfterSeq: null, nextBeforeSeq: null, oldestSeq: null, hasMore: false, cursorExpired: false }), detail: () => ({ workKey: '', items: [], bodyState: 'ok' }), completeness: () => ({ cutoff: T0, historical: 0, byActor: [] }) }
    const brokenPoints = createWorkLogWritePoints({ database, workLog: failing })
    // 日志写失败：返回 false，不抛——业务那一行已经在自己的库里提交完了。
    expect(brokenPoints.briefingSaved({ key: '2026-12-09:day', occurredAt: T0 })).toBe(false)
    const business = database.prepare('select count(*) as count from business_editions').get() as Record<string, unknown>
    expect(Number(business.count)).toBe(1)
    expect(workLogRows(database)).toHaveLength(0)

    // 下一次启动：按业务行补记。
    const good = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    expect(good.backfillBusinessRows('briefing', [{ key: '2026-12-09:day', occurredAt: T0 }])).toBe(1)
    const rows = workLogRows(database)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.work_key).toBe('briefing:2026-12-09:day')
    expect(rows[0]!.status).toBe('succeeded')
  })

  it('d. 日报那一行带内容：标题只存参数、摘要存计数（2026-12-11 之前是空 {}）', () => {
    const { database } = seed()
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    const content = {
      titleParams: { editionDate: '2026-12-11', windowHours: 24, periodId: 'default', newsItems: 4, macroItems: 2 },
      payload: { summary: { newsItems: 4, macroItems: 2, blocksWithContent: 6, readingsUnavailable: 0, readingsDisabled: 0, fundsRowsWithValue: 3 } }
    }
    expect(points.briefingSaved({ key: '2026-12-11:default:zh-CN', occurredAt: T0, content })).toBe(true)
    const row = workLogRows(database)[0]!
    const params = JSON.parse(String(row.title_params_json)) as Record<string, unknown>
    expect(params).toMatchObject({ editionDate: '2026-12-11', windowHours: 24, periodId: 'default' })
    // 标题参数里不许出现句子（句子在殿上的文案表）。
    expect(String(params.editionDate)).not.toMatch(/[\u4e00-\u9fa5]/u)
    expect(JSON.parse(String(row.payload_json)).summary).toMatchObject({ newsItems: 4, macroItems: 2, blocksWithContent: 6 })
  })

  it('e. 旧行只有打卡（`{}`）：补一条 revision，不原地改旧行', () => {
    const { database } = seed()
    const store = createWorkLogStore(database)
    const points = createWorkLogWritePoints({ database, workLog: store })
    const key = 'briefing:2026-12-11:default:zh-CN'
    // 模拟 2026-12-11 之前的写点：有行、内容为空。
    store.appendWorkLog({
      workKey: key, revision: 1, actorKey: 'zodiac-rabbit',
      occurredAt: T0, recordedAt: T0,
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rabbit.aiAction',
      eventKind: 'work', status: 'succeeded', triggerRuleId: null
    })
    expect(workLogRows(database)).toHaveLength(1)

    const written = points.briefingSaved({ key: '2026-12-11:default:zh-CN', occurredAt: T0, content: {
      titleParams: { editionDate: '2026-12-11', windowHours: 24, periodId: 'default', newsItems: 4, macroItems: 2 },
      payload: { summary: { newsItems: 4, macroItems: 2, blocksWithContent: 6, readingsUnavailable: 0, readingsDisabled: 0, fundsRowsWithValue: 3 } }
    } })
    expect(written).toBe(true)
    const rows = workLogRows(database)
    expect(rows).toHaveLength(2)
    // 旧行留着（当时确实只写了打卡）；新行是补上的内容。
    expect(String(rows[0]!.title_params_json)).toBe('{}')
    expect(JSON.parse(String(rows[1]!.title_params_json)).editionDate).toBe('2026-12-11')
    // 已经有内容的行再写一次：幂等，不追加。
    expect(points.briefingSaved({ key: '2026-12-11:default:zh-CN', occurredAt: T0, content: { titleParams: { editionDate: '2026-12-11' } } })).toBe(false)
    expect(workLogRows(database)).toHaveLength(2)
  })

  it('b. 连续两次启动不重复补：第二次补记 0 行', () => {
    const { database } = seed()
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    expect(points.broadcastSaved({ batchId: 'batch-1', occurredAt: T0 })).toBe(true)
    expect(workLogRows(database)).toHaveLength(1)

    expect(points.backfillBusinessRows('broadcast', [{ key: 'batch-1', occurredAt: T0 }])).toBe(0)
    expect(points.backfillBusinessRows('broadcast', [{ key: 'batch-1', occurredAt: T0 }])).toBe(0)
    expect(workLogRows(database)).toHaveLength(1)
  })

  it('c. 正常路径：业务行与殿上行都在，播报失败带失败码', () => {
    const { database } = seed()
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    database.exec('create table business_editions (key text primary key, occurred_at text not null)')
    database.prepare('insert into business_editions (key, occurred_at) values (?,?)').run('2026-12-09:day', T0)

    expect(points.briefingSaved({ key: '2026-12-09:day', occurredAt: T0 })).toBe(true)
    expect(points.broadcastSaved({ batchId: 'batch-2', occurredAt: T1, failureCode: 'channel-unreachable' })).toBe(true)

    const rows = workLogRows(database)
    expect(rows.map((row) => [row.work_key, row.actor_key, row.status])).toEqual([
      ['briefing:2026-12-09:day', 'zodiac-rabbit', 'succeeded'],
      ['broadcast:batch-2', 'zodiac-ox', 'failed']
    ])
    expect(JSON.parse(String(rows[1]!.detail_ref_json)).failureCode).toBe('channel-unreachable')
  })
})

describe('补记窗口边界：必须可查，不许静默', () => {
  it('扫到边界留一条具名日志（带边界时间与已扫条数），没到边界不记', () => {
    const { database } = seed()
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    points.backfillBusinessRows('broadcast', [{ key: 'b1', occurredAt: T0 }], { limit: 1, scanned: 1, oldestAt: T0 })
    expect(warn).toHaveBeenCalledWith('MI_WORK_LOG_BACKFILL_WINDOW_REACHED', {
      kind: 'broadcast', scanned: 1, limit: 1, oldestAt: T0
    })

    warn.mockClear()
    points.backfillBusinessRows('broadcast', [{ key: 'b2', occurredAt: T0 }], { limit: 50, scanned: 1 })
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('状态条聚合：一条查询，折叠后仍 running 的才算进行中', () => {
  it('每只给最近时刻与进行中条数；跑完的那条不再算进行中；没有行的给 null', () => {
    const { database, repository } = seed()
    const store = createWorkLogStore(database)
    insertRun(database, { id: 'run-a', status: 'queued', triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })
    insertRun(database, { id: 'run-b', status: 'queued', triggerKey: 'signal.market-state.range-break', moduleId: 'market-state' })
    repository.claimRun('run-a', T0)
    repository.claimRun('run-b', T1)
    repository.updateRunStatus({ id: 'run-b', status: 'failed', completedAt: T2, failureCode: 'x' })

    const summary = store.statusSummary()
    expect(summary).toHaveLength(12)
    // 状态条现在还要「今天有结论的件数」与「最近一件是什么」（2026-12-11/12-14 加的，
    // 面上一行就是靠这两个字段；断言只钉语义，不钉字段顺序）。
    const rat = summary.find((entry) => entry.actorKey === 'zodiac-rat')!
    expect(rat).toMatchObject({ actorKey: 'zodiac-rat', lastOccurredAt: T2, running: 1 })
    expect(rat.todayCount).toBe(0) // T2 是 2026-12-09，不在「今天」窗口里
    expect(rat.lastReport).toMatchObject({ workKey: 'run:run-b', status: 'failed' })
    const horse = summary.find((entry) => entry.actorKey === 'zodiac-horse')
    expect(horse).toEqual({ actorKey: 'zodiac-horse', lastOccurredAt: null, running: 0, todayCount: 0, lastReport: null })
  })
})

/**
 * W8：解读出稿进殿（用户 2026-12-11）。殿里丑牛今天只有播报行，读者在殿上看不到「解读了哪条发布」。
 * 正文不进日志：只留（表 + 事件键 + dataKey）指针。
 */
describe('W8：解读出稿写进工作日志（殿上能看到）', () => {
  it('出稿一行：丑牛、ai-action、成功、指针指向解读表，日志里没有正文', () => {
    const database = new DatabaseSync(':memory:')
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    expect(write.interpretationRecorded({
      eventKey: 'US.CPI.NSA.YOY.RELEASE.2026-M11', dataKey: 'abc123', occurredAt: '2026-12-10T20:50:15.422Z',
      // 带对象 → 走解读专属的带槽位标题键（2026-12-15：这行是发布解读，不是日程播报）。
      object: 'CPI 年率 · 2026-11 期'
    })).toBe(true)
    const row = database.prepare(
      'select actor_key, event_kind, status, title_key, work_key, detail_ref_json from agent_hall_work_log'
    ).get() as Record<string, string>
    expect(row).toMatchObject({
      actor_key: 'zodiac-ox', event_kind: 'work', status: 'succeeded',
      title_key: 'pages.intelligence.portal.dashboard.workLog.title.ox.interpretation',
      work_key: 'interpretation:US.CPI.NSA.YOY.RELEASE.2026-M11'
    })
    expect(JSON.parse(row.detail_ref_json)).toEqual({
      table: 'mi_macro_calendar_event_interpretation',
      interpretationEventKey: 'US.CPI.NSA.YOY.RELEASE.2026-M11',
      dataKey: 'abc123'
    })
    // 正文一个字都不在日志里（复制过来就是第二份真相）。
    expect(row.detail_ref_json).not.toContain('美国')
    database.close()
  })

  it('同一次出稿补记两次只留一行；重试出新稿才另起一行', () => {
    const database = new DatabaseSync(':memory:')
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    const entry = { eventKey: 'E.RELEASE.2026-M11', dataKey: 'k1', occurredAt: '2026-12-10T20:50:15.422Z' }
    expect(write.interpretationRecorded(entry)).toBe(true)
    expect(write.interpretationRecorded(entry)).toBe(false)
    expect(write.interpretationRecorded({ ...entry, dataKey: 'k2', occurredAt: '2026-12-10T21:10:00.000Z' })).toBe(true)
    const rows = database.prepare('select revision from agent_hall_work_log order by revision').all() as Array<{ revision: number }>
    expect(rows.map((row) => row.revision)).toEqual([1, 2])
    database.close()
  })
})

/**
 * 殿读口的正文（用户 2026-12-11）：日志里只有指针，正文从解读表读回来。
 * 读到空 / 读不到就不给 body 字段——殿不画正文，也不画一段空白冒充「读到了」。
 */
describe('殿读口：解读那一行的正文从明细表读回来', () => {
  function databaseWithInterpretation(): DatabaseSync {
    const database = new DatabaseSync(':memory:')
    createWorkLogStore(database)
    database.exec(`create table if not exists mi_macro_calendar_event_interpretation (
      event_key text not null, data_key text not null, locale text not null, state text not null,
      text text, model_ref text, generated_at text not null, snapshot_hash text not null,
      evidence_scope_json text not null, failure_code text, primary key (event_key, data_key, locale))`)
    return database
  }

  it('出稿那一行展开能读到正文（与日志里存的是同一份，不复制）', () => {
    const database = databaseWithInterpretation()
    database.prepare(`insert into mi_macro_calendar_event_interpretation
      values ('E.RELEASE.2026-M11','k1','zh-CN','ready',?,'deepseek/deepseek-flash','2026-12-10T20:50:15.422Z','h','[]',null)`)
      .run('美国11月CPI季调后环比为-0.1%。')
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    write.interpretationRecorded({ eventKey: 'E.RELEASE.2026-M11', dataKey: 'k1', occurredAt: '2026-12-10T20:50:15.422Z' })
    const detail = createWorkLogStore(database).detail('interpretation:E.RELEASE.2026-M11')
    expect(detail.body).toEqual({ text: '美国11月CPI季调后环比为-0.1%。' })
    database.close()
  })

  it('正文不在（行被清掉）→ 不给 body，不是空串', () => {
    const database = databaseWithInterpretation()
    const write = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    write.interpretationRecorded({ eventKey: 'E.RELEASE.2026-M11', dataKey: 'k1', occurredAt: '2026-12-10T20:50:15.422Z' })
    const detail = createWorkLogStore(database).detail('interpretation:E.RELEASE.2026-M11')
    expect(detail).not.toHaveProperty('body')
    database.close()
  })
})

describe('盘口（酉鸡）成功那行写的是四段正文的前两段，不是「运行状态」（酉鸡 2026-12-11）', () => {
  it('writes the session narrative as the summary, and the slot as the object', () => {
    const { database, repository } = seed()
    // 快照的 JSON 列在 seed 里是占位 `{}`；提交摘要要按真实形状（数组）读。
    database.prepare(`update mi_analysis_snapshots set facts_json='[]', missing_domains_json='[]', caveats_json='[]', evidence_refs_json='[]', source_health_json='{}' where id='s1'`).run()
    insertRun(database, { id: 'run-slot-ok', status: 'queued', triggerKey: 'schedule.europe.open', moduleId: null })
    expect(repository.claimRun('run-slot-ok', T0)).toBe(true)
    repository.commitSuccessfulAnalysis({
      runId: 'run-slot-ok',
      summary: {
        id: 'sum-1', schemaVersion: 1, analysisKind: 'market', analysisRunId: 'run-slot-ok',
        eventGroupId: 'g1', version: 1, createdAt: T1, proseLanguage: 'zh-CN',
        knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [],
        counterEvidence: [], scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [],
        evidenceRefs: [], divergences: [],
        payload: {
          conclusion: { direction: 'bearish', summary: '去杠杆。', change: '持仓在减。', causalChain: '价格跌。', conditions: [], macro: null, evidenceStrength: 'medium', dataGaps: [] },
          sessionNarrative: {
            previous: '过去 8 小时 BTC −1.2%，ETH −0.8%。',
            judgement: '持仓减 1.8%，是去杠杆，不是新空进场。'
          }
        }
      } as never,
      predictions: []
    })

    const row = workLogRows(database).at(-1)!
    const summary = String(JSON.parse(String(row.payload_json)).summary)
    expect(JSON.parse(String(row.title_params_json))).toEqual({ object: '16:00 开盘 · BTC/ETH' })
    expect(summary).toContain('过去 8 小时 BTC −1.2%')
    expect(summary).toContain('去杠杆')
    // 读者读的是「这一盘发生了什么」，不是内部状态词。
    expect(summary).not.toContain('运行状态')
    expect(summary).not.toContain('succeeded')
  })
})

describe('殿上那行要读得出在解读哪条新闻（Chief 2026-12-11）', () => {
  it('writes the signal title as the object and the summary line — never an empty object', () => {
    const { database, repository } = seed()
    repository.appendTriggerLedger({
      id: 'ledger-news', eventGroupId: 'g1', triggerKey: 'signal.news-sentiment.strong-story', changeHash: 'c1',
      decision: 'queued', reasonCode: 'news-sentiment-strong-story', snapshotHash: null, analysisRunId: null,
      createdAt: T0,
      evidence: {
        signalCount: 1,
        signals: [{
          severity: 'high', observedAt: T0,
          window: { unit: 'buckets', amount: 1, bucketMs: 3_600_000, upperBoundMs: 3_600_000 },
          values: { strength: 4 }, moduleId: 'news-sentiment', ruleId: 'strong-story', asset: null,
          subjectLabel: '某交易所把 5 万枚 BTC 转入新钱包',
          subjectSummary: '偏空 · 强度 4/5：这笔转账被读成抛压'
        }]
      } as never
    })
    const row = workLogRows(database)[0]!
    expect(JSON.parse(String(row.title_params_json))).toEqual({ object: '某交易所把 5 万枚 BTC 转入新钱包' })
    expect(String(JSON.parse(String(row.payload_json)).summary)).toContain('偏空 · 强度 4/5')
  })

  it('推不出对象时不写 titleParams（占位词是可见字面量，不冒充对象），摘要照写', () => {
    const { database, repository } = seed()
    repository.appendTriggerLedger({
      id: 'ledger-2', eventGroupId: 'g1', triggerKey: 'signal.market-state.sharp-move', changeHash: 'c2',
      decision: 'queued', reasonCode: 'market-state-sharp-move', snapshotHash: null, analysisRunId: null, createdAt: T0
    })
    const row = workLogRows(database)[0]!
    // 写者删掉占位、只记「缺对象」，不把「对象未提供」当内容写进库（产品裁决 2026-12-11）。
    expect(JSON.parse(String(row.title_params_json))).toEqual({})
    expect(String(JSON.parse(String(row.payload_json)).summary).length).toBeGreaterThan(0)
  })
})
