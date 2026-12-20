import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { queuedSignalEvidence } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import { fundingSignFlipRule, fundingSignFlipSignalsFromHistory } from '../signals/fundingSignFlipSignals'
import { openInterestSignalRule, openInterestSignalsFromHistory } from '../signals/openInterestSignals'
import { createMarketAnalysisRepository } from './marketAnalysisRepository'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'

/**
 * 戌狗那格的写侧（Chief 2026-12-11）：真库 `agent_hall_work_log` 里 zodiac-dog 的
 * `title_params_json` / `payload_json` 全是 `{}`，殿上只剩一个打卡点。
 *
 * 判据：两条规则产出的信号自己带 `subjectLabel` / `subjectSummary`，账本写下 queued 决策时
 * 必须一路带到殿上那一行——对象是「BTC 费率反转 -0.021%」，摘要是「费率由正转负…」。
 *
 * 这里走的是生产链：信号 → `queuedSignalEvidence` → `appendTriggerLedger` →
 * `agent_hall_work_log`，不从中间手工拼字段。
 */
const T0 = '2026-12-11T00:00:00.000Z'
const T1 = '2026-12-11T00:01:00.000Z'
const AS_OF = '2026-12-11T00:10:00.000Z'

function seed(): { database: DatabaseSync; repository: ReturnType<typeof createMarketAnalysisRepository> } {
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

function workLogRow(database: DatabaseSync): Record<string, unknown> {
  const rows = database.prepare('select * from agent_hall_work_log order by seq asc').all() as Record<string, unknown>[]
  expect(rows).toHaveLength(1)
  return rows[0]!
}

describe('戌狗殿行的写侧：对象与摘要，不是空 {}', () => {
  it('费率反转：对象「BTC 费率反转 -0.021%」，摘要带前值 → 现值与谁付给谁', () => {
    const { database, repository } = seed()
    const signals = fundingSignFlipSignalsFromHistory(
      {
        state: 'available',
        asOf: AS_OF,
        btc: [
          { observedAt: '2026-12-10T16:00:00.000Z', ratePercent: 0.012 },
          { observedAt: '2026-12-11T00:00:00.000Z', ratePercent: -0.021 }
        ],
        eth: [
          { observedAt: '2026-12-10T16:00:00.000Z', ratePercent: 0.004 },
          { observedAt: '2026-12-11T00:00:00.000Z', ratePercent: 0.008 }
        ]
      },
      AS_OF
    )
    expect(signals).toHaveLength(1)
    const evidence = queuedSignalEvidence(signals.map(signal => ({
      signal,
      window: { unit: 'buckets' as const, amount: 3, bucketMs: fundingSignFlipRule.bucketMs, upperBoundMs: 3 * fundingSignFlipRule.bucketMs }
    })))
    repository.appendTriggerLedger({
      id: 'ledger-dog-funding', eventGroupId: 'g1', triggerKey: 'signal.funding-rate.funding-sign-flip',
      changeHash: 'c1', decision: 'queued', reasonCode: 'funding-sign-flip', snapshotHash: 'h1',
      analysisRunId: null, createdAt: T0, evidence
    })

    const row = workLogRow(database)
    expect(row.actor_key).toBe('zodiac-dog')
    expect(JSON.parse(String(row.title_params_json))).toEqual({ object: 'BTC 永续 · 费率反转 -0.021%' })
    const summary = String((JSON.parse(String(row.payload_json)) as { summary?: unknown }).summary)
    expect(summary).toContain('费率由正转负（+0.012% → -0.021%/8h）：空头付给多头')
    expect(String(row.title_params_json)).not.toBe('{}')
    expect(String(row.payload_json)).not.toBe('{}')
  })

  it('强平嫌疑：对象「BTC 强平嫌疑 -1.8%」，摘要写明推断值、不写买卖建议', () => {
    const { database, repository } = seed()
    const signals = openInterestSignalsFromHistory(
      {
        state: 'available',
        asOf: AS_OF,
        window: '24h',
        btc: [],
        eth: [],
        liquidationHintsState: 'available',
        liquidationHints: [{
          observedAt: '2026-12-10T23:45:00.000Z', asset: 'btc', direction: 'long',
          dropPct: -1.8, volumeMultiple: 3.1, notionalUsd: 7.4e9, pricePct: -1.4
        }]
      } as never,
      AS_OF
    )
    expect(signals).toHaveLength(1)
    const evidence = queuedSignalEvidence(signals.map(signal => ({
      signal,
      window: { unit: 'buckets' as const, amount: 3, bucketMs: openInterestSignalRule.bucketMs, upperBoundMs: 3 * openInterestSignalRule.bucketMs }
    })))
    repository.appendTriggerLedger({
      id: 'ledger-dog-oi', eventGroupId: 'g1', triggerKey: 'signal.open-interest.oi-liquidation-proxy',
      changeHash: 'c2', decision: 'queued', reasonCode: 'oi-liquidation-proxy', snapshotHash: 'h1',
      analysisRunId: null, createdAt: T0, evidence
    })

    const row = workLogRow(database)
    expect(row.actor_key).toBe('zodiac-dog')
    expect(JSON.parse(String(row.title_params_json))).toEqual({ object: 'BTC 永续 · 强平嫌疑 -1.8%' })
    const summary = String((JSON.parse(String(row.payload_json)) as { summary?: unknown }).summary)
    expect(summary).toContain('15 分钟持仓 -1.8%，价格 -1.4%，量能 3.1 倍')
    expect(summary).toContain('推断值，非交易所强平')
    expect(summary).not.toMatch(/建议|减仓|加仓|抄底/)
  })
})
