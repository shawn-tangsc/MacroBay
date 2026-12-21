import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { describe, expect, it } from 'vitest'

import type { AnalysisSummary, EvidenceSnapshot, EventGroup, Prediction, PredictionVerification } from '@capabilities/briefing/browser'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { createAnalysisRunService } from './analysisLines'
import { createPredictionVerificationService } from '@capabilities/market-watch'
import { weeklyRegimePredictionOf } from '@capabilities/market-watch'
import { nextWeeklyRegimeDueAt } from '@capabilities/market-watch'
import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'

/**
 * 判断台账端到端（需求稿 185 / 方案 186 §§1–4）：造周档 → 到期 `verifyDue` → verifications 与 ledger
 * 各一行 → **再跑一次总行数不变、已有行不变**；另补「窗口到了数据缺 → insufficient-data，不是成立」。
 *
 * 真仓库（真 SQLite `:memory:`、真状态流转、真台账/核验表）：不 mock 仓储，只把「这一拍的判读档」
 * 作为观测喂给核验器——那正是生产里 `verifyPredictions` 做的事。
 */
const asOf = '2026-12-14T00:00:00.000Z' // 周一 08:00 北京
const dueAt = nextWeeklyRegimeDueAt(asOf, 'Asia/Shanghai')!

const group: EventGroup = {
  id: 'mi-eg-weekly', schemaVersion: 1, status: 'open', groupType: 'sentiment',
  mergeKey: `cross-asset|weekly|2026-W51|${asOf.slice(0, 13)}`,
  firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: asOf, eventRefs: [],
  triggerCount: 1, reviewCount: 0, currentSummaryId: null, supersededByGroupId: null,
  revision: 1, createdAt: asOf, updatedAt: asOf
}

const facts = [{
  factId: 'cross-asset:btc:24h', domain: 'capital' as const, subject: 'BTC', subjectLabel: 'BTC',
  metric: 'price-return-24h', value: 2.09, unit: 'percent', sourceId: 'binance-futures-positioning',
  sourceLabel: 'binance-futures-positioning', observedAt: asOf, asOf, freshness: 'fresh' as const,
  confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'cross-asset:btc:24h'
}]

const snapshot: EvidenceSnapshot = {
  id: 'mi-es-weekly', schemaVersion: 3, eventGroupId: group.id, asOf, dataCutoff: asOf,
  snapshotHash: buildAnalysisSnapshotHash({ profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts, missingDomains: [], caveats: [], evidenceRefs: [] }),
  profileId: 'crypto-market-analysis-v1', facts, missingDomains: [], caveats: [], evidenceRefs: [], sourceHealth: [],
  createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
}

function summaryOf(runId: string): AnalysisSummary {
  return {
    id: 'mi-as-weekly', schemaVersion: 1, analysisKind: 'market', analysisRunId: runId, eventGroupId: group.id, version: 1,
    knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
    directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: [], createdAt: asOf,
    conclusion: { direction: 'bearish', summary: '币在走弱、美元没跟。', causalChain: null, change: null, conditions: [], dataGaps: [], macro: null, evidenceStrength: 3 }
  } as unknown as AnalysisSummary
}

function seedWeeklyRun(repository: ReturnType<typeof createMarketAnalysisRepository>) {
  repository.appendEventGroup(group)
  repository.appendSnapshot(snapshot)
  const runs = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => 'mi-ar-weekly' })
  const { run } = runs.enqueue({
    analysisKind: 'market', eventGroupId: group.id, snapshotId: snapshot.id, snapshotHash: snapshot.snapshotHash,
    analysisPhase: 'initial', triggerKey: 'market-state.weekly.2026-W51', moduleId: 'market-state'
  })
  repository.claimRun(run.id, asOf)
  const outcome = weeklyRegimePredictionOf({
    summary: summaryOf(run.id), run, regime: 'risk-off', createdAt: asOf, dueAt, idFactory: () => 'mi-pr-weekly'
  })
  if (outcome.kind !== 'created') throw new Error(`weekly prediction not created: ${outcome.kind}`)
  // 腿由写预测那一跳写进 payload（Chief ③），台账写入时从行里取回。
  const prediction = { ...outcome.prediction, legs: ['btc', 'dxy'] } as unknown as Prediction
  repository.commitSuccessfulAnalysis({ runId: run.id, summary: summaryOf(run.id), predictions: [prediction] })
  return { run, prediction }
}

const verifierOf = (repository: ReturnType<typeof createMarketAnalysisRepository>, id: string) =>
  createPredictionVerificationService({ repository, now: () => dueAt, idFactory: () => id })

describe('判断台账：周档 → 到期核验 → 再跑一次不变', () => {
  it('到期核验一次：verification 与 ledger 各一行，legs 与 error_class 落库', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    seedWeeklyRun(repository)
    const verifier = verifierOf(repository, 'mi-pv-weekly')

    const result = verifier.verifyDue({
      asOf: dueAt,
      observations: [{ observedAt: dueAt, comparable: true, evidenceRefId: 'ev-regime', regime: 'risk-off' } as never]
    })

    expect(result).toEqual({ verified: 1, skipped: 0 })
    const ledger = repository.listPredictionLedger()
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({
      predictionId: expect.any(String),
      status: 'confirmed',
      legs: ['btc', 'dxy'],
      errorClass: 'unattributed',
      horizonEnd: dueAt
    })
    expect(repository.hasPredictionVerificationAt(String(ledger[0]!.predictionId), dueAt)).toBe(true)
  })

  it('再跑一次：跳过该预测，总行数不变、已有行不变', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    seedWeeklyRun(repository)
    const verifier = verifierOf(repository, 'mi-pv-weekly')
    const observations = [{ observedAt: dueAt, comparable: true, evidenceRefId: 'ev-regime', regime: 'risk-off' } as never]

    verifier.verifyDue({ asOf: dueAt, observations })
    const first = repository.listPredictionLedger()[0]
    const again = verifier.verifyDue({ asOf: dueAt, observations })

    // 第一次核验后状态已不是 pending，再跑**根本不会再排上它**；关键是行数不变、已有行一字不动。
    expect(again.verified).toBe(0)
    expect(repository.listPredictionLedger()).toHaveLength(1)
    expect(repository.listPredictionLedger()[0]).toEqual(first)
  })

  /**
   * 技术方案 186 §6 第 2 条「重复核验**不覆盖**第一行」的反向判据。
   *
   * 上一拍 `verifyDue` 之后再跑一次，第二条结论**根本不会进写路径**（`listDuePredictions` 只排
   * `status='pending'`、`hasPredictionVerificationAt` 也挡一次）。所以「不覆盖」不是靠那两道闸门
   * 的概率，而是靠**原子写入本身**：`update … where id=? and status='pending'` 改不动行就抛
   * `analysis-prediction-status-not-pending`、整笔回滚——把这道条件去掉，第二条结论就会把台账
   * 第一行改写掉，这条用例跟着红。
   */
  it('同一预测收到第二条结论：拒写并回滚，台账第一行一字不动', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    seedWeeklyRun(repository)
    const verifier = verifierOf(repository, 'mi-pv-weekly')
    verifier.verifyDue({ asOf: dueAt, observations: [{ observedAt: dueAt, comparable: true, evidenceRefId: 'ev-regime', regime: 'risk-off' } as never] })
    const first = repository.listPredictionLedger()

    const second: PredictionVerification = {
      id: 'mi-pv-weekly-again', predictionId: String(first[0]!.predictionId), status: 'invalidated',
      evaluatedAt: '2026-12-21T00:00:00.000Z', ruleVersion: 'prediction-verification.v1', evidenceRefs: [],
      reasonCode: 'invalidated', reason: '不满足条件。'
    }

    expect(() => repository.appendPredictionVerificationAndUpdateStatus(second, { predicate: 'regime_persisted(risk-off)', conditionCount: 1 }))
      .toThrow('analysis-prediction-status-not-pending')
    expect(repository.listPredictionLedger()).toEqual(first)
  })

  it('窗口到了但档位观测缺：insufficient-data，绝不是成立', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    seedWeeklyRun(repository)
    const verifier = verifierOf(repository, 'mi-pv-nodata')

    const result = verifier.verifyDue({ asOf: dueAt, observations: [] })

    expect(result).toEqual({ verified: 1, skipped: 0 })
    const ledger = repository.listPredictionLedger()
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({ status: 'insufficient-data', reasonCode: 'no-comparable-observation', errorClass: 'unattributed' })
  })
})
