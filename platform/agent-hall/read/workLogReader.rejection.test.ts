import { DatabaseSync } from 'node:sqlite'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ANALYSIS_DECLINED_STATUS_KEY } from '@platform/ai/analysis-run/run/runFailureDisplay'
import { createWorkLogActorPolicy, type RosterAgent } from '../contracts/actorRoster'
import {
  WORK_LOG_UNKNOWN_ACTOR_KEY,
  WORK_LOG_UNKNOWN_ANALYSIS_TITLE_KEY,
  registerWorkLogActorResolver,
  resetWorkLogActorResolverForTests
} from '../contracts/workLogActorResolution'
import { ensureWorkLogSchema, recordWork } from '../store/workLogStore'
import { createWorkLogReader } from './workLogReader'

const text = (value: string) => ({ 'zh-CN': value, 'en-US': value })
const ROSTER: RosterAgent[] = [
  { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead', title: text('甲'), order: 1 },
  { agentId: 'deputy-a', capabilityId: 'cap-a', role: 'deputy', title: text('小弟'), order: 2, ownerAgentId: 'lead-a' }
]
const policy = createWorkLogActorPolicy({ list: () => ROSTER })
const AT = '2026-12-26T02:00:00.000Z'

let database: DatabaseSync

function ensureAnalysisTable(db: DatabaseSync, withAssigned = true): void {
  db.exec(`create table mi_analysis_runs (
    id text primary key, trigger_key text, module_id text, started_at text, queued_at text,
    analysis_kind text${withAssigned ? ', assigned_author_agent_id text' : ''}
  )`)
}

function addRun(input: Readonly<{
  id: string
  kind?: string | null
  assigned?: string | null
  withAssigned?: boolean
}>): void {
  const withAssigned = input.withAssigned !== false
  database.prepare(`insert into mi_analysis_runs (id, trigger_key, module_id, started_at, queued_at, analysis_kind${withAssigned ? ', assigned_author_agent_id' : ''})
    values (?,?,?,?,?,?${withAssigned ? ',?' : ''})`).run(
    input.id, 'news.manual', 'news-sentiment', AT, AT, input.kind ?? 'news',
    ...(withAssigned ? [input.assigned ?? null] : [])
  )
}

function writeRunRow(workKey: string, status: 'failed' | 'stopped' | 'skipped' | 'refused', runId: string, failure?: Readonly<{ code: string; detail?: string }>): void {
  recordWork(database, policy, {
    workKey,
    revision: 1,
    actorKey: 'lead-a',
    event: status === 'failed' ? 'fail' : status === 'refused' ? 'stop' : 'stop',
    ...(status === 'skipped' ? { terminal: 'skipped' as const } : {}),
    ...(status === 'refused' ? { terminal: 'refused' as const } : {}),
    occurredAt: AT,
    recordedAt: AT,
    titleKey: 'lead.title',
    detailRef: {
      runId,
      ...(failure === undefined ? {} : { failureCode: failure.code }),
      ...(failure?.detail === undefined ? {} : { failureDetailCode: failure.detail })
    },
    payload: { summary: '新闻分析' }
  })
}

beforeEach(() => {
  database = new DatabaseSync(':memory:')
  ensureWorkLogSchema(database, policy)
  ensureAnalysisTable(database)
  registerWorkLogActorResolver({
    actorOfRoleKey: () => undefined,
    actorForTrigger: () => 'lead-a',
    actorForAnalysisRun: (facts) => {
      if (facts.analysisKind !== 'news') return undefined
      if (facts.assignedAuthorAgentId === 'deputy-a') return { actorKey: 'deputy-a', titleKey: 'deputy.title' }
      if (facts.assignedAuthorAgentId === 'zodiac-monkey') return { actorKey: 'lead-a', titleKey: 'lead.title' }
      if (facts.assignedAuthorAgentId === undefined) return { actorKey: 'lead-a', titleKey: 'lead.title' }
      return null
    }
  })
})

afterEach(() => {
  database.close()
  resetWorkLogActorResolverForTests()
})

function reader() {
  return createWorkLogReader(database, { leadActorKeys: ['lead-a'] })
}

describe('工作记录读口：规则拒收显示已拒收 + 实际作者读侧覆盖（不改库）', () => {
  it('历史 failed + 事件过时：读成 stopped/已拒收 + 原因 + 实际作者；库行不变', () => {
    addRun({ id: 'run-stale', assigned: 'deputy-a' })
    writeRunRow('trigger:stale', 'failed', 'run-stale', {
      code: 'analysis-event-stale', detail: '不能：事件已过时效（2026-12-15 距今 4 天）'
    })
    const item = reader().list({ reportableOnly: false, includeUnproductive: true }).items.find((entry) => entry.workKey === 'trigger:stale')!
    expect(item.status).toBe('stopped')
    expect(item.statusChip).toEqual({ labelKey: ANALYSIS_DECLINED_STATUS_KEY, tone: 'muted' })
    expect(item.payload?.detail).toBe('事件已过时效，按规则不解读、也不推送（事件已过时效（2026-12-15 距今 4 天））。')
    expect(item.actorKey).toBe('deputy-a')
    expect(item.titleKey).toBe('deputy.title')
    const detail = reader().detail('trigger:stale').items.at(-1)!
    expect(detail.status).toBe('stopped')
    expect(detail.statusChip).toEqual({ labelKey: ANALYSIS_DECLINED_STATUS_KEY, tone: 'muted' })
    expect(detail.actorKey).toBe('deputy-a')
    expect(detail.titleKey).toBe('deputy.title')

    const row = database.prepare('select status, actor_key, title_key from agent_hall_work_log where work_key=?').get('trigger:stale') as Record<string, unknown>
    expect(row).toEqual({ status: 'failed', actor_key: 'lead-a', title_key: 'lead.title' })
  })

  it('历史 failed + 合法低分：读成 skipped/已拒收 + 含得分原因', () => {
    addRun({ id: 'run-low', assigned: 'deputy-a' })
    writeRunRow('trigger:low', 'failed', 'run-low', { code: 'analysis-news-score-below-threshold', detail: 'score=5' })
    const item = reader().list({ reportableOnly: false, includeUnproductive: true }).items.find((entry) => entry.workKey === 'trigger:low')!
    expect(item.status).toBe('skipped')
    expect(item.statusChip).toEqual({ labelKey: ANALYSIS_DECLINED_STATUS_KEY, tone: 'muted' })
    expect(item.payload?.detail).toBe('第一问权重评分有效但低于进列表门槛（得分 5），按规则没有继续解读、也不推送。')
    const row = database.prepare('select status from agent_hall_work_log where work_key=?').get('trigger:low') as Record<string, unknown>
    expect(row.status).toBe('failed')
  })

  it('score-missing 是真失败：仍 failed、不贴已拒收药丸', () => {
    addRun({ id: 'run-missing', assigned: 'deputy-a' })
    writeRunRow('trigger:missing', 'failed', 'run-missing', {
      code: 'analysis-news-score-below-threshold', detail: 'score-missing:s1'
    })
    const item = reader().list({ reportableOnly: false, includeUnproductive: true }).items.find((entry) => entry.workKey === 'trigger:missing')!
    expect(item.status).toBe('failed')
    expect(item.statusChip).toBeUndefined()
    expect(item.payload?.detail).toContain('缺 S1')
  })

  it('refused 原义不动：仍是 refused、不贴已拒收药丸', () => {
    addRun({ id: 'run-refused', assigned: 'deputy-a' })
    writeRunRow('refused:1', 'refused', 'run-refused')
    const item = reader().list({ reportableOnly: false, includeUnproductive: true }).items.find((entry) => entry.workKey === 'refused:1')!
    expect(item.status).toBe('refused')
    expect(item.statusChip).toBeUndefined()
  })

  it('普通 stopped/skipped 不贴已拒收；已拒收新行（stored stopped）同样显示', () => {
    addRun({ id: 'run-plain', assigned: 'deputy-a' })
    writeRunRow('trigger:plain', 'stopped', 'run-plain')
    addRun({ id: 'run-new-stale', assigned: 'deputy-a' })
    writeRunRow('trigger:new-stale', 'stopped', 'run-new-stale', {
      code: 'analysis-event-stale', detail: '不能：事件已过时效（2026-12-15 距今 4 天）'
    })
    const items = reader().list({ reportableOnly: false, includeUnproductive: true }).items
    expect(items.find((entry) => entry.workKey === 'trigger:plain')?.statusChip).toBeUndefined()
    const declined = items.find((entry) => entry.workKey === 'trigger:new-stale')!
    expect(declined.statusChip).toEqual({ labelKey: ANALYSIS_DECLINED_STATUS_KEY, tone: 'muted' })
  })

  it('旧行有 deputy 绑定：读侧覆盖实际作者；库行仍写触发方', () => {
    addRun({ id: 'run-author', assigned: 'deputy-a' })
    writeRunRow('trigger:author', 'stopped', 'run-author')
    const item = reader().list({ reportableOnly: false, includeUnproductive: true }).items.find((entry) => entry.workKey === 'trigger:author')!
    expect(item.actorKey).toBe('deputy-a')
    expect(item.titleKey).toBe('deputy.title')
    const row = database.prepare('select actor_key, title_key from agent_hall_work_log where work_key=?').get('trigger:author') as Record<string, unknown>
    expect(row).toEqual({ actor_key: 'lead-a', title_key: 'lead.title' })
  })

  it('新行作者 null/未知：显示未知角色，不回落触发方申猴', () => {
    addRun({ id: 'run-null', assigned: null })
    writeRunRow('trigger:null', 'stopped', 'run-null')
    const item = reader().list({ reportableOnly: false, includeUnproductive: true }).items.find((entry) => entry.workKey === 'trigger:null')!
    expect(item.actorKey).toBe(WORK_LOG_UNKNOWN_ACTOR_KEY)
    expect(item.titleKey).toBe(WORK_LOG_UNKNOWN_ANALYSIS_TITLE_KEY)
    expect(item.actorKey).not.toBe('lead-a')
  })

  it('旧无绑定/旧 zodiac-monkey 走兼容；非新闻运行不覆盖', () => {
    addRun({ id: 'run-legacy', assigned: 'zodiac-monkey' })
    writeRunRow('trigger:legacy', 'stopped', 'run-legacy')
    addRun({ id: 'run-market', kind: 'market', assigned: 'deputy-a' })
    writeRunRow('trigger:market', 'stopped', 'run-market')
    const items = reader().list({ reportableOnly: false, includeUnproductive: true }).items
    expect(items.find((entry) => entry.workKey === 'trigger:legacy')).toMatchObject({
      actorKey: 'lead-a', titleKey: 'lead.title'
    })
    expect(items.find((entry) => entry.workKey === 'trigger:market')).toMatchObject({
      actorKey: 'lead-a', titleKey: 'lead.title'
    })
  })

  it('旧库缺 assigned_author_agent_id 列：事实不带属性，走旧兼容', () => {
    database.close()
    database = new DatabaseSync(':memory:')
    ensureWorkLogSchema(database, policy)
    ensureAnalysisTable(database, false)
    addRun({ id: 'run-old', withAssigned: false })
    writeRunRow('trigger:old', 'stopped', 'run-old')
    const item = reader().list({ reportableOnly: false, includeUnproductive: true }).items.find((entry) => entry.workKey === 'trigger:old')!
    expect(item.actorKey).toBe('lead-a')
    expect(item.titleKey).toBe('lead.title')
  })
})
