import type { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { isReportableWorkLogOf } from '@platform/agent-hall/read/workLogListFilter'
import {
  currentWorkLogRunContentProviders,
  registerWorkLogRunContentProviders,
  runContentOf
} from '@platform/agent-hall/contracts/workLogRunContent'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { migrateAnalysisSchema } from '@platform/ai/analysis-run/store/migration'
import { insertWorkLogRow } from '@platform/agent-hall/store/workLogStore'
import { fearGreedWorkLogContentOfRun, fearGreedWorkLogRunContentProvider } from './fearGreedWorkLogContentOfRun'

const T0 = '2026-12-11T05:00:00.000Z'
const T1 = '2026-12-11T05:01:00.000Z'

/**
 * 夹具按真库的形状造：**读数只在 `mi_analysis_snapshots.facts_json`**，摘要
 * （`agent_hall_work_log.payload_json.analysisSummary`）里没有 `facts`——只有结论与
 * `sessionNarrative`。2026-12-25 首页 5 条成功行全被滤掉，就是因为旧实现从摘要里找 `facts`。
 */
function seed(runInput: Readonly<{
  id: string
  moduleId: string | null
  facts?: readonly Record<string, unknown>[]
}>): DatabaseSync {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  // 建表走平台的分析库迁移（当前 schema 版本 8）：表齐了才插得进夹具。
  migrateAnalysisSchema(sqlite.database, 8)
  const database = sqlite.database
  database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T1, '[]', 0, 0, 1, T0, T0)
  database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    's1', 1, 'g1', T0, T0, 'h1', 'fear-greed', JSON.stringify(runInput.facts ?? []), '[]', '[]', '[]', '{}', T0, '1'
  )
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    runInput.id, 1, 'market', runInput.moduleId, 'g1', 's1', 'h1', 'initial', 'signal.fear-greed.fear-greed-index-move',
    `idem:${runInput.id}`, 'succeeded', 1, '1', '1', '1', 1, T0, T0
  )
  return database
}

/** 本次结论（摘要里**没有** facts；真实形状）。 */
function summaryOf(runId: string, expectation?: string): Readonly<Record<string, unknown>> {
  return {
    analysisRunId: runId,
    eventGroupId: 'g1',
    ...(expectation === undefined ? {} : { sessionNarrative: { expectation } })
  }
}

function insertSummary(
  database: DatabaseSync,
  runId: string,
  expectation?: string,
  extra: Readonly<Record<string, unknown>> = {}
): void {
  insertWorkLogRow(database, {
    workKey: `run:${runId}`, revision: 1, actorKey: 'zodiac-rat', occurredAt: T1, recordedAt: T1,
    eventKind: 'work', status: 'succeeded', titleKey: 'title', payloadSchemaVersion: 1,
    detailRef: { runId },
    payload: { analysisSummary: { ...summaryOf(runId, expectation), ...extra } }
  })
}

const FACTS: readonly Record<string, unknown>[] = [
  { metric: 'fear-greed-index', value: 14 },
  { metric: 'fear-greed-band', value: 'extreme-fear' },
  { metric: 'fear-greed-previous-band', value: 'fear' },
  { metric: 'fear-greed-change-points', value: 1 },
  { metric: 'fear-greed-band-streak-days', value: 30 }
]

describe('寅虎那一行的运行级入口', () => {
  it('真实落库形状（摘要不带 facts）也读本次快照的读数，产出对象与两行摘要', () => {
    const database = seed({ id: 'r1', moduleId: 'fear-greed', facts: FACTS })
    insertSummary(database, 'r1', '仍处在钝化阶段。恐惧贪婪指数 14，已在极端恐惧档连续 30 天。')
    const content = fearGreedWorkLogContentOfRun(database, 'r1')
    expect(content?.titleParams.object).toBe('恐惧贪婪 14 · 极端恐惧档')
    const lines = String(content?.payload.summary).split('\n')
    expect(lines[0]).toContain('读数 14')
    expect(lines[0]).toContain('较上次发布 +1 点')
    expect(lines[0]).toContain('跨档：恐惧→极端恐惧')
    expect(lines[1]).toBe('判断：仍处在钝化阶段。')
  })

  it('摘要里残留的 facts 不能覆盖本次快照：读数只认 mi_analysis_snapshots', () => {
    const database = seed({ id: 'r6', moduleId: 'fear-greed', facts: FACTS })
    const provider = fearGreedWorkLogRunContentProvider({
      database,
      runId: 'r6',
      status: 'succeeded',
      triggerKey: 'signal.fear-greed.fear-greed-index-move',
      queuedAt: T0,
      summary: summaryOf('r6', '情绪还在极端恐惧档。')
    })
    expect(provider?.titleParams?.object).toBe('恐惧贪婪 14 · 极端恐惧档')

    // 摘要里塞一份冲突读数：仍以快照为准（不能拿摘要里的旧 facts 顶上）。
    const withStale = seed({ id: 'r7', moduleId: 'fear-greed', facts: FACTS })
    insertSummary(withStale, 'r7', '情绪还在极端恐惧档。', {
      facts: [{ metric: 'fear-greed-index', value: 99 }, { metric: 'fear-greed-band', value: 'greed' }]
    })
    const content = fearGreedWorkLogContentOfRun(withStale, 'r7')
    expect(content?.titleParams.object).toBe('恐惧贪婪 14 · 极端恐惧档')
    expect(String(content?.payload.summary)).not.toContain('99')
  })

  it('成功的 fear-greed 行经 isReportableWorkLogOf 为 true（旧 no-reading 形状为 false）', () => {
    const database = seed({ id: 'r-ok', moduleId: 'fear-greed', facts: FACTS })
    insertSummary(database, 'r-ok', '仍处在钝化阶段。')
    const content = fearGreedWorkLogContentOfRun(database, 'r-ok')!
    expect(isReportableWorkLogOf({
      actorKey: 'zodiac-tiger',
      status: 'succeeded',
      titleParams: content.titleParams,
      summary: String(content.payload.summary),
      detailRef: { runId: 'r-ok' }
    })).toBe(true)
    // 事故时的形状（空对象 + completeness，无摘要）确实不进列表——这就是首页只剩失败的原因。
    expect(isReportableWorkLogOf({
      actorKey: 'zodiac-tiger',
      status: 'succeeded',
      payload: content.payload,
      titleParams: {},
      detailRef: { runId: 'r-ok' }
    })).toBe(false)
    expect(isReportableWorkLogOf({
      actorKey: 'zodiac-tiger',
      status: 'succeeded',
      payload: { completeness: 'no-reading', tokens: { calls: 7 } },
      titleParams: {},
      detailRef: { runId: 'r-ok' }
    })).toBe(false)
  })

  it('还没落摘要（running）返回 undefined：那一刻连读数都还没冻，不编「这次没读到」', () => {
    const database = seed({ id: 'r2', moduleId: 'fear-greed', facts: FACTS })
    expect(fearGreedWorkLogContentOfRun(database, 'r2')).toBeUndefined()
  })

  it('别的模块的运行返回 undefined：不在别人的记录上编内容', () => {
    const database = seed({ id: 'r3', moduleId: 'market-state', facts: FACTS })
    insertSummary(database, 'r3', '情绪还在极端恐惧档。')
    expect(fearGreedWorkLogContentOfRun(database, 'r3')).toBeUndefined()
  })

  it('读库出错只返回 undefined，不抛', () => {
    const database = seed({ id: 'r4', moduleId: 'fear-greed', facts: FACTS })
    database.exec('drop table agent_hall_work_log')
    expect(fearGreedWorkLogContentOfRun(database, 'r4')).toBeUndefined()
  })
})

describe('一句判断从本次结论取首句', () => {
  it('第二行是结论首句原样，后面那半句不搬进来', () => {
    const database = seed({ id: 'r5', moduleId: 'fear-greed', facts: FACTS })
    insertSummary(database, 'r5', '情绪仍在极端恐惧档，但资金面没有跟上。若费率转正，这条判断作废。')
    const content = fearGreedWorkLogContentOfRun(database, 'r5')
    expect(String(content?.payload.summary)).toContain('判断：情绪仍在极端恐惧档，但资金面没有跟上。')
    expect(String(content?.payload.summary)).not.toContain('若费率转正')
  })

  it('结论里没有 expectation 就只报事实、不拿规则拼判断句', () => {
    const database = seed({ id: 'r8', moduleId: 'fear-greed', facts: FACTS })
    insertSummary(database, 'r8')
    const content = fearGreedWorkLogContentOfRun(database, 'r8')
    expect(String(content?.payload.summary)).toContain('走向：')
    expect(String(content?.payload.summary)).not.toContain('判断：')
  })
})

describe('平台运行内容 provider：跑级内容与空值边界', () => {
  const input = (database: DatabaseSync, runId: string, status: 'running' | 'succeeded' = 'succeeded') => ({
    database,
    runId,
    status,
    triggerKey: 'signal.fear-greed.fear-greed-index-move',
    queuedAt: T0
  }) as const

  it('成功那一行给出对象与两行摘要（含跨档、走向与本次结论）', () => {
    const database = seed({ id: 'p1', moduleId: 'fear-greed', facts: FACTS })
    const content = fearGreedWorkLogRunContentProvider({
      ...input(database, 'p1'),
      summary: summaryOf('p1', '情绪还在极端恐惧档。')
    })
    expect(content?.titleParams).toEqual({ object: '恐惧贪婪 14 · 极端恐惧档' })
    const lines = String(content?.payload?.summary).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('较上次发布 +1 点')
    expect(lines[0]).toContain('跨档：恐惧→极端恐惧')
    expect(lines[1]).toBe('判断：情绪还在极端恐惧档。')
  })

  it('没有摘要时返回 undefined，由写点层通用推导兜底', () => {
    const database = seed({ id: 'p2', moduleId: 'fear-greed', facts: FACTS })
    expect(fearGreedWorkLogRunContentProvider(input(database, 'p2', 'running'))).toBeUndefined()
  })

  it('有摘要但本次快照没有指数读数：只留 completeness，不写对象与占位串', () => {
    const database = seed({
      id: 'p3', moduleId: 'fear-greed', facts: [{ metric: 'fear-greed-band', value: 'greed' }]
    })
    const content = fearGreedWorkLogRunContentProvider({
      ...input(database, 'p3'),
      summary: summaryOf('p3')
    })
    expect(content?.titleParams).toEqual({})
    expect(content?.payload?.completeness).toBe('no-reading')
    expect(content?.payload?.summary).toBeUndefined()
    expect(JSON.stringify(content)).not.toContain('没读到')
    expect(JSON.stringify(content)).not.toContain('对象未提供')
  })
})

describe('注册到平台后，写点经 runContentOf 拿到的就是可汇报内容', () => {
  const previous = currentWorkLogRunContentProviders()
  afterEach(() => registerWorkLogRunContentProviders(previous))

  it('成功那一行写点拿到对象与摘要，经列表判据仍为 true', () => {
    const database = seed({ id: 'reg-1', moduleId: 'fear-greed', facts: FACTS })
    registerWorkLogRunContentProviders([fearGreedWorkLogRunContentProvider])
    const content = runContentOf({
      database,
      runId: 'reg-1',
      status: 'succeeded',
      triggerKey: 'signal.fear-greed.fear-greed-index-move',
      queuedAt: T0,
      summary: summaryOf('reg-1', '情绪还在极端恐惧档。')
    })
    expect(content?.titleParams).toEqual({ object: '恐惧贪婪 14 · 极端恐惧档' })
    expect(isReportableWorkLogOf({
      actorKey: 'zodiac-tiger',
      status: 'succeeded',
      titleParams: content?.titleParams ?? {},
      summary: String(content?.payload?.summary ?? ''),
      detailRef: { runId: 'reg-1' }
    })).toBe(true)
  })
})
