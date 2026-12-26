import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { setPostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'
import type { PostGenerationRequest } from '@platform/ai/agent/capabilities/postGeneration'
import { setPostAnalysisEvidenceReader } from '../contracts/postAnalysisEvidence'
import type { PostAnalysisEvidence } from '../contracts/postAnalysisEvidence'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { submitInternalCandidate } from './internalCandidateWrite'
import { createCandidateDirectStart } from './candidateDirectStart'

const NOW = 90_000_000_000
const WORK_KEY = 'postgen:内部分析@2026-12-26T03:00:00.000Z'

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store }
}

function acceptedInternal(store: ReturnType<typeof createPublishBoardStore>, database: DatabaseSync): string {
  const submitted = submitInternalCandidate({
    pool: 'view',
    text: '实际利率 2.86%，对 BTC 偏空，管到下次 FOMC。',
    title: '辰龙利率观点',
    sourceRef: 'analysis-run:mi-ar-secret-1',
    sourceLabel: '辰龙 · 宏观研究所',
    providerId: 'zodiac-dragon',
    providerLabel: '辰龙 · 宏观研究所',
    sourcePublishedAt: NOW - 60_000,
    eventAt: NOW - 60_000
  })
  if (!submitted.ok) throw new Error('detail' in submitted ? submitted.detail : submitted.reason)
  const id = submitted.candidate.id
  database.prepare('update we_media_candidate set gate_session_id = ?, gate_claimed_at = ?, gate_attempts = 1 where id = ?')
    .run('sess-internal', NOW, id)
  const decided = store.decideCandidate({
    candidateId: id, sessionId: 'sess-internal', outcome: 'accept', canWrite: 'writable',
    validityKind: 'duration', validityHours: 8,
    score: { audience: 4, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 }, reason: '可写'
  })
  if (!decided.ok) throw new Error(JSON.stringify(decided))
  return id
}

function okEvidence(sourceRef: string): PostAnalysisEvidence {
  return {
    sourceRef, status: 'ok', reason: null, title: null, publishedAt: '2026-12-26T02:26:00.000Z',
    fetchedAt: '2026-12-26T03:00:00.000Z',
    content: '结论：实际利率 2.86%，对 BTC 偏空。\n已核事实：10 年期实际利率 2.86%',
    data: {
      kind: 'analysis-run', snapshotHash: 'hash-abc',
      facts: [{ factId: 'f1', value: '2.86%', observedAt: '2026-12-26T02:20:00.000Z', sourceLabel: 'Treasury' }],
      evidenceRefs: [{ evidenceRefId: 'e1' }], missingDomains: ['real-time-inflation'], caveats: ['部分读数缺失'],
      conclusion: { summary: '实际利率 2.86%，对 BTC 偏空' }
    }
  }
}

afterEach(() => {
  setPostGenerationRunner(undefined)
  setCandidateToolPort(undefined)
  setPostAnalysisEvidenceReader(undefined)
})

describe('§9.45.4 开单按 sourceRef 取一次冻结证据并挂到第 1 棒', () => {
  it('内部候选起单：请求带 frozenAnalysisEvidence（一次读取），seed 带来源字段；证据不写进 seedCandidates', async () => {
    const { database } = seeded()
    const id = acceptedInternal(createPublishBoardStore(database, () => NOW), database)
    const reader = vi.fn((sourceRef: string) => okEvidence(sourceRef))
    setPostAnalysisEvidenceReader(reader)
    const requests: Array<PostGenerationRequest & { frozenAnalysisEvidence?: readonly PostAnalysisEvidence[] }> = []
    setPostGenerationRunner((request) => {
      requests.push(request as PostGenerationRequest & { frozenAnalysisEvidence?: readonly PostAnalysisEvidence[] })
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {})
    })
    const result = await createCandidateDirectStart({ now: () => NOW })(id)
    expect(result).toEqual({ ok: true, code: 'started' })
    expect(reader).toHaveBeenCalledTimes(1)
    expect(reader).toHaveBeenCalledWith('analysis-run:mi-ar-secret-1')
    expect(requests).toHaveLength(1)
    expect(requests[0]!.frozenAnalysisEvidence).toEqual([okEvidence('analysis-run:mi-ar-secret-1')])
    expect(requests[0]!.seedCandidates).toMatchObject([{
      candidateId: id,
      role: 'primary',
      sourceKind: 'analysis',
      sourceRef: 'analysis-run:mi-ar-secret-1',
      sourceLabel: '辰龙 · 宏观研究所',
      providerLabel: '辰龙 · 宏观研究所'
    }])
    expect(requests[0]!.seedCandidates![0]).not.toHaveProperty('frozenAnalysisEvidence')
    expect(JSON.stringify(requests[0]!.seedCandidates)).not.toContain('hash-abc')
    expect(JSON.stringify(requests[0]!.seedCandidates)).not.toContain('10 年期实际利率 2.86%')
  })

  it('证据读口未接线：仍起单，冻结证据带 unavailable+固定 reason，不阻断开单', async () => {
    const { database, store } = seeded()
    const id = acceptedInternal(store, database)
    const requests: Array<PostGenerationRequest & { frozenAnalysisEvidence?: readonly PostAnalysisEvidence[] }> = []
    setPostGenerationRunner((request) => {
      requests.push(request as PostGenerationRequest & { frozenAnalysisEvidence?: readonly PostAnalysisEvidence[] })
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {})
    })
    const result = await createCandidateDirectStart({ now: () => NOW })(id)
    expect(result).toEqual({ ok: true, code: 'started' })
    expect(requests[0]!.frozenAnalysisEvidence).toMatchObject([{
      sourceRef: 'analysis-run:mi-ar-secret-1', status: 'unavailable', reason: 'archive-unavailable', content: null, data: null
    }])
  })

  it('证据读口抛错：按 unavailable/archive-unavailable 带进请求，不重试不阻断起单', async () => {
    const { database, store } = seeded()
    const id = acceptedInternal(store, database)
    setPostAnalysisEvidenceReader(() => { throw new Error('boom') })
    const requests: Array<PostGenerationRequest & { frozenAnalysisEvidence?: readonly PostAnalysisEvidence[] }> = []
    setPostGenerationRunner((request) => {
      requests.push(request as PostGenerationRequest & { frozenAnalysisEvidence?: readonly PostAnalysisEvidence[] })
      request?.onStart?.(WORK_KEY)
      return new Promise(() => {})
    })
    expect(await createCandidateDirectStart({ now: () => NOW })(id)).toEqual({ ok: true, code: 'started' })
    expect(requests[0]!.frozenAnalysisEvidence).toMatchObject([{
      sourceRef: 'analysis-run:mi-ar-secret-1', status: 'unavailable', reason: 'archive-unavailable'
    }])
  })
})
