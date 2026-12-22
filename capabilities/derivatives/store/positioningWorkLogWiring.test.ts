import { describe, expect, it } from 'vitest'

import {
  mostSevereSkippedEvidence,
  parseSignalEvidence,
  queuedSignalEvidence,
  signalEvidenceJson,
  type SignalEvidence
} from '@capabilities/shared-contracts'
import { createSignalEvidenceAdapter } from '@platform/ai/analysis-run/store/signalEvidenceAdapter'
import { createSignalLedgerWrites, type SignalLedgerEvidenceCodec } from '@platform/ai/analysis-run/store/signalLedgerStore'
import { marketAnalysisStoragePolicy } from '@platform/ai/analysis-run/store/marketAnalysisRepository'
import { migrateAnalysisSchema } from '@platform/ai/analysis-run/store/migration'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'

import { fundingSignFlipRule, fundingSignFlipSignalsFromHistory } from '../analysis/fundingSignFlipSignals'
import { openInterestSignalRule, openInterestSignalsFromHistory } from '../analysis/openInterestSignals'

/**
 * 戌狗信号写侧的殿行内容（Chief 2026-12-11）：两条规则产出的信号自己带
 * `subjectLabel` / `subjectSummary`，账本写下 queued 决策时必须一路带到写点——
 * 对象是「BTC 费率反转 -0.021%」，摘要是「费率由正转负…」，不能落成空 `{}`。
 *
 * B4-4 迁回能力包后只走能力公开入口与平台 `createSignalLedgerWrites`（写点端口用内存替身），
 * 不再 import 产品 repository / `workLogWritePoints`：能力侧守的是信号内容经共享证据形状
 * 传到写点这一截；落库由产品写点与平台账本各自的用例覆盖。
 */
const T0 = '2026-12-11T00:00:00.000Z'
const T1 = '2026-12-11T00:01:00.000Z'
const AS_OF = '2026-12-11T00:10:00.000Z'

type Decided = Readonly<{
  ledgerRowId: string
  triggerKey: string
  decision: 'queued' | 'skipped' | 'recorded'
  reasonCode: string
  object?: string
  summary?: string
}>

function codec(): SignalLedgerEvidenceCodec<SignalEvidence> {
  return {
    adapter: createSignalEvidenceAdapter((decision, raw) => parseSignalEvidence(decision, raw) as never),
    parse: (decision, raw) => parseSignalEvidence(decision, raw),
    json: (decision, evidence) => signalEvidenceJson(decision, evidence),
    mostSevereSkipped: queued => mostSevereSkippedEvidence(queued as never)
  }
}

function seed(): { database: ReturnType<typeof createMarketAnalysisSqlite>['database']; decided: Decided[]; ledger: ReturnType<typeof createSignalLedgerWrites<SignalEvidence>> } {
  const sqlite = createMarketAnalysisSqlite(':memory:')
  const database = sqlite.database
  migrateAnalysisSchema(database, marketAnalysisStoragePolicy.schemaVersion)
  database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T1, '[]', 0, 0, 1, T0, T0)
  const decided: Decided[] = []
  const workLog = {
    triggerDecided: (value: Decided) => {
      decided.push(value)
      return true
    }
  }
  const ledger = createSignalLedgerWrites<SignalEvidence>(database, workLog, codec(), () => new Error('rewrite-refused'))
  return { database, decided, ledger }
}

describe('戌狗信号写侧：对象与摘要，不是空 {}', () => {
  it('费率反转：对象「BTC 永续 · 费率反转 -0.021%」，摘要带前值 → 现值与谁付给谁', () => {
    const { database, decided, ledger } = seed()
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
    ledger.appendTriggerLedger({
      id: 'ledger-dog-funding', eventGroupId: 'g1', triggerKey: 'signal.funding-rate.funding-sign-flip',
      changeHash: 'c1', decision: 'queued', reasonCode: 'funding-sign-flip', snapshotHash: 'h1',
      analysisRunId: null, createdAt: T0, evidence
    })

    expect(decided).toHaveLength(1)
    expect(decided[0]).toMatchObject({
      triggerKey: 'signal.funding-rate.funding-sign-flip',
      decision: 'queued',
      object: 'BTC 永续 · 费率反转 -0.021%'
    })
    expect(decided[0]!.summary).toContain('费率由正转负（+0.012% → -0.021%/8h）：空头付给多头')
    const row = database.prepare('select evidence_json from mi_analysis_trigger_ledger where id = ?').get('ledger-dog-funding') as { evidence_json?: string } | undefined
    expect(row?.evidence_json ?? '').toContain('BTC 永续 · 费率反转 -0.021%')
  })

  it('强平嫌疑：对象「BTC 永续 · 强平嫌疑 -1.8%」，摘要写明推断值、不写买卖建议', () => {
    const { decided, ledger } = seed()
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
    ledger.appendTriggerLedger({
      id: 'ledger-dog-oi', eventGroupId: 'g1', triggerKey: 'signal.open-interest.oi-liquidation-proxy',
      changeHash: 'c2', decision: 'queued', reasonCode: 'oi-liquidation-proxy', snapshotHash: 'h1',
      analysisRunId: null, createdAt: T0, evidence
    })

    expect(decided).toHaveLength(1)
    expect(decided[0]).toMatchObject({
      triggerKey: 'signal.open-interest.oi-liquidation-proxy',
      decision: 'queued',
      object: 'BTC 永续 · 强平嫌疑 -1.8%'
    })
    const summary = decided[0]!.summary ?? ''
    expect(summary).toContain('15 分钟持仓 -1.8%，价格 -1.4%，量能 3.1 倍')
    expect(summary).toContain('推断值，非交易所强平')
    expect(summary).not.toMatch(/建议|减仓|加仓|抄底/)
  })
})
