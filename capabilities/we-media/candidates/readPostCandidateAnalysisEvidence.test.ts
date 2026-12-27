import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { setPostAnalysisEvidenceReader, type PostAnalysisEvidence } from '../contracts/postAnalysisEvidence'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { submitInternalCandidate } from './internalCandidateWrite'
import { handleReadPostCandidate, handleSubmitPostCandidate } from './toolHandlers'

const NOW = 40_000_000_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store }
}

function claim(database: DatabaseSync, id: string, sessionId: string): void {
  database.prepare('update we_media_candidate set gate_session_id = ?, gate_claimed_at = ?, gate_attempts = gate_attempts + 1 where id = ?')
    .run(sessionId, NOW, id)
}

function okEvidence(sourceRef: string): PostAnalysisEvidence {
  return {
    sourceRef,
    status: 'ok',
    reason: null,
    title: null,
    publishedAt: '2026-12-26T02:26:00.000Z',
    fetchedAt: '2026-12-26T02:30:00.000Z',
    content: '结论：实际利率升到 2.86%',
    data: {
      conclusion: { summary: '实际利率升到 2.86%' },
      facts: [{ factId: 'f1', value: '2.86%', observedAt: '2026-12-26T02:20:00.000Z' }],
      evidenceRefs: [{ evidenceRefId: 'e1' }],
      missingDomains: ['real-time-inflation'],
      caveats: ['部分读数缺失'],
      snapshotHash: 'hash-abc',
      asOf: '2026-12-26T02:25:00.000Z'
    }
  }
}

afterEach(() => {
  setCandidateToolPort(undefined)
  setPostAnalysisEvidenceReader(undefined)
})

describe('§9.45.4 read_post_candidate 只读 analysisEvidence', () => {
  it('内部分析候选追加同一读口的只读证据；不落候选表、不改候选字段', async () => {
    const { database } = seeded()
    const submitted = submitInternalCandidate({
      pool: 'view',
      text: '辰龙观点卡正文',
      sourceRef: 'analysis-run:mi-ar-1',
      sourceLabel: '辰龙 · 宏观研究所',
      providerId: 'zodiac-dragon'
    })
    if (!submitted.ok) throw new Error('submit failed')
    const id = submitted.candidate.id
    claim(database, id, 'sess-ev')
    const before = database.prepare('select * from we_media_candidate where id = ?').get(id)
    setPostAnalysisEvidenceReader((sourceRef) => okEvidence(sourceRef))
    const read = await handleReadPostCandidate({ candidateId: id, gateSessionId: 'sess-ev' }) as Record<string, unknown>
    expect(read).toMatchObject({
      ok: true,
      analysisEvidence: {
        sourceRef: 'analysis-run:mi-ar-1',
        status: 'ok',
        reason: null,
        content: '结论：实际利率升到 2.86%',
        data: {
          snapshotHash: 'hash-abc',
          facts: [{ factId: 'f1', value: '2.86%' }],
          evidenceRefs: [{ evidenceRefId: 'e1' }],
          missingDomains: ['real-time-inflation'],
          caveats: ['部分读数缺失']
        }
      }
    })
    expect(database.prepare('select * from we_media_candidate where id = ?').get(id)).toEqual(before)
  })

  it('读不到/读口抛错：固定 unavailable+reason，不猜不编', async () => {
    const { database } = seeded()
    const submitted = submitInternalCandidate({
      pool: 'material',
      text: '丑牛发布前播报',
      sourceRef: 'calendar-broadcast:evt-1:2026-12-26T13:30:00.000Z',
      sourceLabel: '丑牛 · 事件监听台',
      providerId: 'zodiac-ox'
    })
    if (!submitted.ok) throw new Error('submit failed')
    claim(database, submitted.candidate.id, 'sess-fail')
    setPostAnalysisEvidenceReader(() => {
      throw new Error('boom')
    })
    const read = await handleReadPostCandidate({ candidateId: submitted.candidate.id, gateSessionId: 'sess-fail' }) as Record<string, unknown>
    expect(read).toMatchObject({
      ok: true,
      analysisEvidence: { sourceRef: 'calendar-broadcast:evt-1:2026-12-26T13:30:00.000Z', status: 'unavailable', reason: 'archive-unavailable', content: null, data: null }
    })
    setPostAnalysisEvidenceReader((sourceRef) => ({
      sourceRef, status: 'failed', reason: 'snapshot-hash-mismatch', title: null, publishedAt: null, fetchedAt: '2026-12-26T02:30:00.000Z', content: null, data: null
    }))
    const mismatch = await handleReadPostCandidate({ candidateId: submitted.candidate.id, gateSessionId: 'sess-fail' }) as Record<string, unknown>
    expect(mismatch).toMatchObject({ analysisEvidence: { status: 'failed', reason: 'snapshot-hash-mismatch' } })
  })

  it('未接证据读口：内部分析候选给 unavailable/archive-unavailable', async () => {
    const { database } = seeded()
    const submitted = submitInternalCandidate({
      pool: 'view', text: '观点', sourceRef: 'calendar-interpretation:evt-1:cpi:zh-CN',
      sourceLabel: '丑牛 · 事件监听台', providerId: 'zodiac-ox'
    })
    if (!submitted.ok) throw new Error('submit failed')
    claim(database, submitted.candidate.id, 'sess-unwired')
    const read = await handleReadPostCandidate({ candidateId: submitted.candidate.id, gateSessionId: 'sess-unwired' }) as Record<string, unknown>
    expect(read).toMatchObject({
      analysisEvidence: { sourceRef: 'calendar-interpretation:evt-1:cpi:zh-CN', status: 'unavailable', reason: 'archive-unavailable', content: null, data: null }
    })
  })

  it('热点候选（sourceKind=analysis 但 square-hot-topic:）不误读内部证据，旧读口形状不变', async () => {
    const { database } = seeded()
    const submitted = await handleSubmitPostCandidate({
      pool: 'material', contentKind: 'text', text: '热点素材', sourceKind: 'analysis',
      sourceRef: 'square-hot-topic:topic-a', sourceLabel: '热点 A', submittedBy: 'zodiac-monkey'
    }) as { candidateId: string }
    claim(database, submitted.candidateId, 'sess-hot')
    const reader = vi.fn((sourceRef: string) => okEvidence(sourceRef))
    setPostAnalysisEvidenceReader(reader)
    const read = await handleReadPostCandidate({ candidateId: submitted.candidateId, gateSessionId: 'sess-hot' }) as Record<string, unknown>
    expect(read).toMatchObject({ ok: true, candidate: { sourceKind: 'analysis', sourceRef: 'square-hot-topic:topic-a' } })
    expect('analysisEvidence' in read).toBe(false)
    expect(reader).not.toHaveBeenCalled()
  })
})

describe('§9.56 系列候选 read_post_candidate 证据：逐 run 展开 + analysisEvidenceSeries additive', () => {
  it('analysis-series 候选按 runId 逐个读证据；analysisEvidence 为最新 run，analysisEvidenceSeries 为全部 run（顺序同 ref）', async () => {
    const { database } = seeded()
    const submitted = submitInternalCandidate({
      pool: 'view', text: '打包后的观点全文', sourceRef: 'analysis-series:zodiac-dog:all:r1:r2',
      sourceLabel: '戌狗 · 合约赌坊', providerId: 'zodiac-dog'
    })
    if (!submitted.ok) throw new Error('submit failed')
    const id = submitted.candidate.id
    // submitInternalCandidate 只收 analysis-run 来源做打包；series ref 原样存、不经 analysis-run 改装。
    const row = database.prepare('select source_ref from we_media_candidate where id = ?').get(id) as { source_ref: string }
    expect(row.source_ref).toBe('analysis-series:zodiac-dog:all:r1:r2')
    claim(database, id, 'sess-series')
    const seen: string[] = []
    setPostAnalysisEvidenceReader((sourceRef) => {
      seen.push(sourceRef)
      return { ...okEvidence(sourceRef), content: `证据 ${sourceRef}` }
    })
    const read = await handleReadPostCandidate({ candidateId: id, gateSessionId: 'sess-series' }) as Record<string, unknown>
    expect(seen).toEqual(['analysis-run:r1', 'analysis-run:r2'])
    expect(read).toMatchObject({
      ok: true,
      analysisEvidence: { sourceRef: 'analysis-run:r2', status: 'ok', content: '证据 analysis-run:r2' }
    })
    const series = read.analysisEvidenceSeries as Array<{ sourceRef: string; content: string }>
    expect(series.map((item) => item.sourceRef)).toEqual(['analysis-run:r1', 'analysis-run:r2'])
    expect(series.map((item) => item.content)).toEqual(['证据 analysis-run:r1', '证据 analysis-run:r2'])
  })
})
