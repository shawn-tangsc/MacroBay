import { DatabaseSync } from 'node:sqlite'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { registerActorDeclarations, resetActorDeclarationsForTests } from '../contracts/actorDeclarations'
import { createWorkLogActorPolicy, type RosterAgent } from '../contracts/actorRoster'
import type { WorkLogActorDeclaration } from '../contracts/workLog'
import {
  registerWorkLogActorResolver,
  resetWorkLogActorResolverForTests
} from '../contracts/workLogActorResolution'
import { ensureWorkLogSchema } from './workLogStore'
import { createWorkLogWritePoints } from './workLogWritePoints'

const text = (value: string) => ({ 'zh-CN': value, 'en-US': value })
const ROSTER: RosterAgent[] = [
  { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead', title: text('甲'), order: 1 },
  { agentId: 'deputy-a', capabilityId: 'cap-a', role: 'deputy', title: text('小弟'), order: 2, ownerAgentId: 'lead-a' }
]
const policy = createWorkLogActorPolicy({ list: () => ROSTER })
const AT = '2026-12-26T02:00:00.000Z'

function declaration(actorKey: string, titleKey: string): WorkLogActorDeclaration {
  return {
    actorKey, enabled: true, payloadSchemaVersion: 1, payload: { fields: [] },
    writePoints: ['W1', 'W2', 'W3'], eventKinds: ['work'], titleKeys: [titleKey],
    detailRef: ['run'], explicitlyExcluded: 'x'
  }
}

let database: DatabaseSync

function addRun(id: string, input: Readonly<{ kind?: string; assigned?: string | null }> = {}): void {
  database.prepare(`insert into mi_analysis_runs (id, trigger_key, module_id, started_at, queued_at, analysis_kind, assigned_author_agent_id)
    values (?,?,?,?,?,?,?)`).run(
    id, 'news.manual', 'news-sentiment', AT, AT, input.kind ?? 'news', input.assigned ?? null
  )
}

beforeEach(() => {
  database = new DatabaseSync(':memory:')
  ensureWorkLogSchema(database, policy)
  database.exec(`create table mi_analysis_runs (
    id text primary key, trigger_key text, module_id text, started_at text, queued_at text,
    analysis_kind text, assigned_author_agent_id text
  )`)
  database.exec('create table mi_analysis_trigger_ledger (id text, analysis_run_id text, created_at text)')
  resetActorDeclarationsForTests()
  registerActorDeclarations([
    declaration('lead-a', 'lead.aiAction'),
    declaration('deputy-a', 'deputy.aiAction')
  ])
  registerWorkLogActorResolver({
    actorOfRoleKey: () => undefined,
    actorForTrigger: () => 'lead-a',
    actorForAnalysisRun: (facts) => {
      if (facts.analysisKind !== 'news') return undefined
      if (facts.assignedAuthorAgentId === 'deputy-a') return { actorKey: 'deputy-a', titleKey: 'deputy.aiAction' }
      if (facts.assignedAuthorAgentId === 'zodiac-monkey' || facts.assignedAuthorAgentId === undefined) {
        return { actorKey: 'lead-a', titleKey: 'lead.aiAction' }
      }
      return null
    }
  })
})

afterEach(() => {
  database.close()
  resetWorkLogActorResolverForTests()
  resetActorDeclarationsForTests()
})

function points() {
  return createWorkLogWritePoints({ database, workLog: {} as never })
}

describe('运行行写点：实际作者优先，null 不回落申猴，非新闻不变', () => {
  it('新新闻 run 绑定白尾类作者：运行/失败行写实际作者与对应 aiAction 标题', () => {
    addRun('run-a', { assigned: 'deputy-a' })
    const row = points().runLogRowFor('run-a', 'running')!
    expect(row.actorKey).toBe('deputy-a')
    expect(row.titleKey).toBe('deputy.aiAction')
    expect(row.workKey).toBe('run:run-a')
  })

  it('新 run 作者 null：库内仍写名册可写触发方，展示层由运行事实重算为未知角色', () => {
    addRun('run-null', { assigned: null })
    const row = points().runLogRowFor('run-null', 'running')!
    expect(row.actorKey).toBe('lead-a')
    expect(row.titleKey).toBe('lead.aiAction')
    // 写侧仍能过名册校验；读侧/流线会按 facts 重算成未知角色。
    expect(policy.isWritable(row.actorKey)).toBe(true)
  })

  it('旧绑定 zodiac-monkey 走旧兼容；非新闻运行不接管', () => {
    addRun('run-legacy', { assigned: 'zodiac-monkey' })
    expect(points().runLogRowFor('run-legacy', 'running')).toMatchObject({
      actorKey: 'lead-a', titleKey: 'lead.aiAction'
    })
    addRun('run-market', { kind: 'market', assigned: 'deputy-a' })
    expect(points().runLogRowFor('run-market', 'running')).toMatchObject({
      actorKey: 'lead-a', titleKey: 'lead.aiAction'
    })
  })
})
