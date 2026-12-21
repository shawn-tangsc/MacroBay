import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import type { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { analysisBodyResolverOf } from '@platform/agent-hall/read/workLogBodyResolver'
import { analysisBodyOf } from '@platform/ai/analysis-run/store/bodyRead'
import { createWorkLogStore } from '@platform/agent-hall'
import { createWorkLogWritePoints } from '@platform/agent-hall'
import { recordRunLog } from '@platform/agent-hall/runtime/workLogRunLogTestHelper'

/**
 * 殿详情「你的一大段内容呢 / 触发源是什么」（用户 2026-12-12）。
 *
 * 正文一直在库里的 `sessionNarrative` 四段，读口 `analysisBodyOf` 也已存在——缺的是**调用方**。
 * 这里守四件事：
 * 1. 有运行的殿行 → `detail().analysisBody` 带四段（顺序与读者一致），触发原因是人话；
 * 2. 没摘要 → 字段不出现（不是空数组、不是空块）；
 * 3. 指针不是 runId → 解析器返回 `undefined`，不猜；
 * 4. 触发原因里绝不出现 `signal.` 这种内部 id。
 */
const T0 = '2026-12-12T00:00:00.000Z'
const T1 = '2026-12-12T00:13:00.000Z'

const SECTIONS = Object.freeze({
  previous: '过去这一段：稳定币总量几乎没动。',
  judgement: '因果与论据：7 日净流入而 1 日小幅流出，单日流出只能算一次性。',
  expectation: '判断：短期资金回补，还不是趋势转向。',
  plan: '操作建议：先不动，等长窗口确认。'
})

function seed(withSummary: boolean, payload?: Record<string, unknown>): { database: DatabaseSync; repository: ReturnType<typeof createMarketAnalysisRepository> } {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  const repository = createMarketAnalysisRepository({ storage: sqlite })
  const database = sqlite.database
  database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T1, '[]', 0, 0, 1, T0, T0)
  database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('s1', 1, 'g1', T0, T0, 'h1', 'p1', '[]', '[]', '[]', '[]', '{}', T0, '1')
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'run-goat', 1, 'market', 'capital', 'g1', 's1', 'h1', 'initial', 'signal.capital.stablecoin-daily-arrival',
    'idem:run-goat', 'succeeded', 1, '1', '1', '1', 1, T0, T0
  )
  if (withSummary) {
    database.prepare(`insert into mi_analysis_summaries
      (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at,archive_ref,archive_hash,archive_bytes,archive_schema_version,archive_status)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      'sum:run-goat', 1, 'market', 'run-goat', 'g1', 1,
      JSON.stringify(payload ?? { analysisRunId: 'run-goat', eventGroupId: 'g1', proseLanguage: 'zh-CN', sessionNarrative: SECTIONS, conclusion: { summary: '稳定币总量几乎没动。' } }),
      '[]', T1, null, null, null, null, null
    )
  }
  return { database, repository }
}

function detailOfRows(database: DatabaseSync, repository: ReturnType<typeof createMarketAnalysisRepository>, write: boolean): ReturnType<ReturnType<typeof createWorkLogStore>['detail']> {
  const store = createWorkLogStore(database)
  if (write) {
    expect(recordRunLog(createWorkLogWritePoints({ database, workLog: store }), 'run-goat', 'succeeded', T1)).toBe(true)
  }
  store.setAnalysisBodyReader?.(analysisBodyResolverOf((runId, options) => analysisBodyOf(repository, runId, options)))
  return store.detail('run:run-goat')
}

describe('殿详情的分析正文与触发来源：数据侧接上了没有', () => {
  it('有摘要 → 四段按读者顺序给，触发原因是人话', () => {
    const { database, repository } = seed(true)
    const detail = detailOfRows(database, repository, true)
    expect(detail.analysisBody?.paragraphs).toEqual([SECTIONS.previous, SECTIONS.judgement, SECTIONS.expectation, SECTIONS.plan])
    expect(detail.analysisBody?.triggerReason).toBe('稳定币日频数据到货')
    for (const paragraph of detail.analysisBody?.paragraphs ?? []) expect(paragraph).not.toContain('signal.')
  })

  it('没有摘要 → 字段不出现（不是空数组、不是空块）', () => {
    const { database, repository } = seed(false)
    const detail = detailOfRows(database, repository, true)
    expect(detail.analysisBody).toBeUndefined()
  })

  it('正文一段都没有时给空数组，不编一句兜底', () => {
    const { database, repository } = seed(true, { analysisRunId: 'run-goat', proseLanguage: 'zh-CN', sessionNarrative: {}, conclusion: {} })
    const detail = detailOfRows(database, repository, true)
    expect(detail.analysisBody?.paragraphs).toEqual([])
    expect(detail.analysisBody?.triggerReason).toBe('稳定币日频数据到货')
  })

  it('没有运行行（指针不是 runId）→ 解析器不猜，返回 undefined', () => {
    const { repository } = seed(true)
    const resolve = analysisBodyResolverOf((runId: string, options: Readonly<{ reasonCode?: string }>) => analysisBodyOf(repository, runId, options))
    expect(resolve({})).toBeUndefined()
    expect(resolve({ runId: '' })).toBeUndefined()
    expect(resolve({ runId: 'run-not-exists' })).toBeUndefined()
  })
})
