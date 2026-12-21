import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { describe, expect, it } from 'vitest'

import type { EventGroup, EvidenceSnapshot } from '@capabilities/briefing/browser'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { analysisConclusionPushEligible } from '@capabilities/briefing'
import { createAnalysisRunService } from './analysisLines'
import { createAnalysisSignificanceGate } from '../catalogs/analysisSignificanceGate'
import { analysisSignificancePolicy } from '../catalogs/analysisSignificanceGate'
import { dailyMacroTriggerPolicy } from '@capabilities/market-watch/browser'
import { analysisLedgerRowForRun as marketAnalysisLedgerRowForRun } from '@platform/ai/analysis-run/run/analysisLedgerLink'
import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'

/**
 * 2026-12-15 那次「已完成、手机没收到」的完整链条（真 SQLite，不 mock 仓储）：
 *
 * 闸门写一行带原因码的账本 → 冻结那一步把它链到运行上 → `triggerReasonOf(runId)` 读得到那个码 →
 * 推送判定放行。少任何一环都回到现场：结论写了、账本看着正常、判定在 `eligibility` 这一步被跳过，
 * 日志写 `no-reason-code:schedule.macro.daily`。
 */
const group: EventGroup = {
  id: 'mi-eg-daily-test', schemaVersion: 1, status: 'open', groupType: 'macro',
  mergeKey: 'macro|daily|ust-rates', firstObservedAt: '2026-12-14T22:15:00.000Z', lastObservedAt: '2026-12-14T22:15:00.000Z',
  reviewDeadlineAt: '2026-12-14T22:15:00.000Z', eventRefs: [], triggerCount: 0, reviewCount: 0, currentSummaryId: null,
  supersededByGroupId: null, revision: 1, createdAt: '2026-12-14T22:15:00.000Z', updatedAt: '2026-12-14T22:15:00.000Z'
}

function snapshotOf(asOf: string, suffix: string): EvidenceSnapshot {
  return {
    id: `mi-es-daily-${suffix}`, schemaVersion: 3, eventGroupId: group.id, asOf, dataCutoff: asOf,
    snapshotHash: buildAnalysisSnapshotHash({
      profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf,
      facts: [], missingDomains: [], caveats: [], evidenceRefs: []
    }),
    profileId: 'crypto-market-analysis-v1', facts: [], missingDomains: [], caveats: [], evidenceRefs: [],
    sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
}

/**
 * 一天的冻结：闸门 → 快照 → 运行 → 把闸门写的那行链到运行上（顺序与运行时一致）。
 * 每日兜底不判显著性：读日历就是它越界了，直接炸出来，免得「读到了所以放行」蒙对。
 */
async function seedOneDay(asOf: string, suffix: string) {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  repository.appendEventGroup(group)
  const runs = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => `mi-ar-daily-${suffix}` })
  const gate = createAnalysisSignificanceGate({
    now: () => asOf,
    queryMacroRoute: async () => { throw new Error('daily fallback must not read the calendar route') },
    recordDecision: runs.recordDecision,
    updateDecision: () => {}
  })
  const outcome = await gate.evaluate({ eventGroupId: group.id, triggerKey: dailyMacroTriggerPolicy.triggerKey, asOf, previousSnapshot: null })
  const snapshot = snapshotOf(asOf, suffix)
  repository.appendSnapshot(snapshot)
  const { run } = runs.enqueue({
    analysisKind: 'market', moduleId: 'ust-rates', eventGroupId: group.id,
    snapshotId: snapshot.id, snapshotHash: snapshot.snapshotHash,
    analysisPhase: 'initial', triggerKey: dailyMacroTriggerPolicy.triggerKey
  })
  const ledgerRowId = marketAnalysisLedgerRowForRun({ decisionRowId: outcome.decisionRowId })
  if (ledgerRowId !== undefined) {
    repository.linkTriggerLedgerRun({ id: ledgerRowId, analysisRunId: run.id, snapshotHash: snapshot.snapshotHash })
  }
  return { repository, outcome, run, ledgerRowId }
}

describe('每日兜底：闸门写码 → 链到运行 → 推送读得到', () => {
  it('writes the reason code, links it to the run, and the push decision reads it', async () => {
    const { repository, outcome, run, ledgerRowId } = await seedOneDay('2026-12-14T22:15:00.000Z', 'y')

    expect(outcome).toMatchObject({ decision: 'queued', reasonCode: analysisSignificancePolicy.reasonCodes.dailyMacroFallback })
    // 冻结这一步用的是闸门交回来的那一行（运行当时还不存在）。
    expect(ledgerRowId).toBe(outcome.decisionRowId)

    const reasonCode = repository.triggerReasonOf(run.id)
    expect(reasonCode).toBe('macro-daily-fallback')
    expect(analysisConclusionPushEligible({ triggerKey: dailyMacroTriggerPolicy.triggerKey, reasonCode })).toBe(true)
  })

  it('keeps yesterday reachable after today writes its own row', async () => {
    // 同一个常驻组、同一个固定触发键：靠归并键里的 UTC 日分开，不然会共用一行。
    const yesterday = await seedOneDay('2026-12-14T22:15:00.000Z', 'y')
    const today = await seedOneDay('2026-12-15T22:15:00.000Z', 't')
    expect(today.ledgerRowId).toBe(today.outcome.decisionRowId)
    // 两天各自的那行都带着自己的码（常量归并键会让第二天复用第一行，这条就红）。
    expect(yesterday.repository.triggerReasonOf(yesterday.run.id)).toBe('macro-daily-fallback')
    expect(today.repository.triggerReasonOf(today.run.id)).toBe('macro-daily-fallback')
  })
})
