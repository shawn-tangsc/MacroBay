import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'

/**
 * 段上规则触发行要能读出「在解读哪条新闻」（用户 2026-12-11）。
 *
 * 链路：新闻信号带 `subjectLabel`/`subjectSummary` → 账本证据（追加键）→ 写点的
 * `title_params_json` / `payload_json`。这里用**真仓库**跑一遍，只断言库里读回来的两列，
 * 不看写点自己的返回值。
 *
 * 标题拿不到时：不写 `titleParams`（回落老标题键），绝不把「对象未提供」当主语印给读者。
 */
const T0 = '2026-12-11T05:00:00.000Z'

function seed(): { database: DatabaseSync; repository: ReturnType<typeof createMarketAnalysisRepository> } {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  const repository = createMarketAnalysisRepository({ storage: sqlite })
  sqlite.database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'sentiment', 'm1', T0, T0, T0, '[]', 0, 0, 1, T0, T0)
  return { database: sqlite.database, repository }
}

const queuedEvidence = (subject?: Readonly<{ label?: string; summary?: string }>) => ({
  signalCount: 1,
  signals: [{
    severity: 'high' as const,
    observedAt: T0,
    window: { unit: 'buckets' as const, amount: 1, bucketMs: 3_600_000, upperBoundMs: 3_600_000 },
    values: { strength: 4 },
    moduleId: 'news-sentiment' as const,
    ruleId: 'strong-story',
    asset: null,
    dedupeKey: 'news-sentiment:strong-story:item-1',
    ...(subject?.label === undefined ? {} : { subjectLabel: subject.label }),
    ...(subject?.summary === undefined ? {} : { subjectSummary: subject.summary })
  }]
})

describe('殿上规则触发行：对象与摘要', () => {
  it('writes the news title as object and the judgement line as summary', () => {
    const { database, repository } = seed()
    repository.appendTriggerLedger({
      id: 'ledger-news', eventGroupId: 'g1', triggerKey: 'signal.news-sentiment.strong-story',
      changeHash: 'item:item-1', decision: 'queued', reasonCode: 'news-sentiment-strong-story',
      snapshotHash: null, analysisRunId: null, createdAt: T0,
      evidence: queuedEvidence({ label: '某交易所把 5 万枚 BTC 转入新钱包', summary: '偏空 · 强度 4/5：这笔转账被读成抛压' }) as never
    })
    const row = database.prepare('select trigger_rule_id, title_key, title_params_json, payload_json from agent_hall_work_log order by seq desc limit 1').get() as Record<string, unknown>
    expect(JSON.parse(String(row.title_params_json))).toEqual({ object: '某交易所把 5 万枚 BTC 转入新钱包' })
    expect(String(JSON.parse(String(row.payload_json)).summary)).toContain('偏空 · 强度 4/5')
    // 触发规则仍是内部 id：殿里由读侧过滤，不在这一层改写。
    expect(String(row.trigger_rule_id)).toBe('signal.news-sentiment.strong-story')
  })

  it('leaves titleParams unwritten when the title is unknown — never 对象未提供 as the subject', () => {
    const { database, repository } = seed()
    repository.appendTriggerLedger({
      id: 'ledger-2', eventGroupId: 'g1', triggerKey: 'signal.news-sentiment.strong-story',
      changeHash: 'item:item-2', decision: 'queued', reasonCode: 'news-sentiment-strong-story',
      snapshotHash: null, analysisRunId: null, createdAt: T0,
      evidence: queuedEvidence() as never
    })
    const row = database.prepare('select title_params_json, payload_json from agent_hall_work_log order by seq desc limit 1').get() as Record<string, unknown>
    expect(JSON.parse(String(row.title_params_json))).toEqual({})
    expect(String(JSON.parse(String(row.payload_json)).summary).length).toBeGreaterThan(0)
  })
})
