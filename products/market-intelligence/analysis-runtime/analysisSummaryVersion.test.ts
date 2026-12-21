import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { describe, expect, it } from 'vitest'

import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { nextSummaryVersionOf } from '@platform/ai/analysis-run/run/summaryVersion'

/**
 * 版本号是「这一组第几份记录」，不是「首屏那一份的第几版」（用户 2026-12-09 补回归）。
 *
 * 两条：① 连续两次重跑（correction，不推进组指针）版本号 2、3 递增；
 * ② 后写的摘要不碰前一份的 payload（一字不动、仍读得出来）。
 */
const summaryOf = (id: string, runId: string, groupId: string, version: number, statement: string) => ({
  id, schemaVersion: 1 as const, analysisKind: 'market' as const, analysisRunId: runId, eventGroupId: groupId, version,
  eventAssessment: statement,
  knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
  scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: [],
  conclusion: { direction: 'range' as const, summary: statement, change: '', causalChain: '', conditions: [], macro: null, evidenceStrength: null, dataGaps: [] },
  createdAt: '2026-12-09T00:00:00.000Z'
})

describe('摘要版本号：同组 max + 1，不读当前指针', () => {
  it('increments across two corrections even though the pointer stays on the first summary', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({ storage: sqlite })
    try {
      const now = () => '2026-12-09T00:00:00.000Z'
      let id = 0
      const idFactory = () => `mi-ar-v-${++id}`
      const group = { id: 'mi-eg-v', schemaVersion: 1 as const, status: 'open' as const, groupType: 'macro' as const, mergeKey: 'm', firstObservedAt: now(), lastObservedAt: now(), reviewDeadlineAt: now(), eventRefs: [], triggerCount: 0, reviewCount: 0, currentSummaryId: null, supersededByGroupId: null, revision: 1, createdAt: now(), updatedAt: now() }
      repository.appendEventGroup(group)
      const snapshotBase = { id: 'mi-es-v', schemaVersion: 1 as const, eventGroupId: 'mi-eg-v', asOf: now(), dataCutoff: now(), profileId: 'crypto-market-analysis-v1' as const, facts: [], missingDomains: [], caveats: [], evidenceRefs: [], sourceHealth: [], createdAt: now(), policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1' as const }
      const snapshotHash = buildAnalysisSnapshotHash(snapshotBase as never)
      repository.appendSnapshot({ ...snapshotBase, snapshotHash } as never)
      const commit = (version: number, statement: string, phase: 'initial' | 'correction') => {
        const runId = idFactory()
        repository.enqueueRun({ id: runId, schemaVersion: 1, analysisKind: 'market', eventGroupId: 'mi-eg-v', snapshotId: 'mi-es-v', snapshotHash, analysisPhase: phase, triggerKey: 'manual.refresh', idempotencyKey: runId, status: 'queued', attempt: phase === 'correction' ? 2 : 1, retryOfRunId: null, modelProviderId: null, modelId: null, policyVersion: 'p', promptVersion: 'p', skillVersion: 's', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null, queuedAt: now(), startedAt: null, completedAt: null } as never)
        repository.claimRun(runId, now())
        repository.commitSuccessfulAnalysis({ runId, summary: summaryOf(`mi-as-v-${version}`, runId, 'mi-eg-v', version, statement), predictions: [] } as never)
      }
      commit(1, '首份', 'initial')
      const firstPayload = JSON.stringify(repository.getSummary('mi-as-v-1'))
      commit(2, '第一次重跑', 'correction')
      expect(nextSummaryVersionOf(repository, 'mi-eg-v', repository.getEventGroup('mi-eg-v')?.currentSummaryId)).toBe(3)
      commit(3, '第二次重跑', 'correction')
      expect(repository.getSummary('mi-as-v-2')?.version).toBe(2)
      expect(repository.getSummary('mi-as-v-3')?.version).toBe(3)
      // 指针仍停在首份（首屏不被重跑顶掉），但版本号照样递增。
      expect(repository.getEventGroup('mi-eg-v')?.currentSummaryId).toBe('mi-as-v-1')
      // 旧版 payload 一字不动。
      expect(JSON.stringify(repository.getSummary('mi-as-v-1'))).toBe(firstPayload)
    } finally { repository.close() }
  })
})
