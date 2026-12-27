import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { setPostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'

import { setPostAnalysisEvidenceReader } from '../contracts/postAnalysisEvidence'
import { normalizeSourcePack, sourcePackOfSteps } from '../contracts/postSourcePack'
import { createPostAnalysisEvidenceReader } from '../evidence/postAnalysisEvidenceReader'
import { sourcePackItemOfAnalysisEvidence } from '../evidence/postAnalysisEvidenceToSourcePack'
import { claimNextPendingGate } from '../store/candidateGate'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { seedCandidatesBlockOf } from '../workflow/postGenerationSeeds'
import { originSetupOf } from '../workflow/postGenerationOriginSteps'
import type { PostGenerationRequestWithFrozenEvidence } from '../workflow/postGenerationFrozenEvidence'
import { postStepHandoffOf } from '../workflow/postStepHandoff'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { createCandidateDirectStart } from './candidateDirectStart'
import { submitInternalCandidate } from './internalCandidateWrite'
import { handleDecidePostCandidate, handleReadPostCandidate } from './toolHandlers'

const NOW = 140_000_000_000
const AT = '2026-12-26T08:00:00.000Z'
const FETCHED = '2026-12-26T08:05:00.000Z'
const SCORE = { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } as const
const TITLE = '辰龙 · 宏观研究所'
const PROVIDER = 'zodiac-dragon'

function summaryOf(runId: string, fact: string): Record<string, unknown> {
  return {
    id: `mi-as-${runId}`, analysisRunId: runId, createdAt: AT,
    conclusion: {
      summary: `${TITLE}：${fact}`,
      change: '较上次有变化', causalChain: '实际利率 → 折现率 → 风险资产',
      conditions: ['读数保持'], macro: '宏观未变', evidenceStrength: '读数一致', dataGaps: ['缺少实时仓位']
    },
    knownFacts: [{ factId: 'f1', statement: `10 年期实际利率 ${fact}`, evidenceRefIds: ['e1'] }],
    invalidation: [{ kind: 'fact', factId: 'f1', relation: 'below', statement: '跌回 2.81% 以下收回判断' }],
    nextCatalysts: [{ statement: '下次 FOMC 加息定价', evidenceRefIds: ['e1'] }],
    dataCaveats: ['口径：估算']
  }
}

function snapshotOf(runId: string, hash: string, fact: string): Record<string, unknown> {
  return {
    id: `mi-es-${runId}`, snapshotHash: hash, asOf: AT, dataCutoff: '2026-12-26T07:55:00.000Z',
    facts: [{
      factId: 'f1', domain: 'market', subject: runId, subjectLabel: '10 年期实际利率', metric: 'realYield',
      value: fact, unit: '%', sourceId: 'treasury', sourceLabel: 'Treasury',
      observedAt: '2026-12-26T07:50:00.000Z', asOf: AT, freshness: 'fresh', comparability: 'comparable',
      evidenceRefId: 'e1'
    }],
    evidenceRefs: [{
      evidenceRefId: 'e1', sourceId: 'treasury', sourceLabel: 'Treasury', itemId: null,
      occurredAt: null, publishedAt: null, detectedAt: null, computedAt: null, visibleAt: AT, excerptHash: 'excerpt-1'
    }],
    missingDomains: ['实时仓位'], caveats: ['部分读数缺失']
  }
}

function claim(database: DatabaseSync, id: string, sessionId: string): void {
  // 走真实领取函数（CAS 占用 + attempts+1），不再用裸 SQL 模拟占用。
  const claimed = claimNextPendingGate(database, sessionId, NOW)
  expect(claimed?.id).toBe(id)
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

afterEach(() => {
  setPostAnalysisEvidenceReader(undefined)
  setCandidateToolPort(undefined)
  setPostGenerationRunner(undefined)
})

describe('§9.45 冻结证据开单注入与素材单 sourcePack（端到端 we-media 链路）', () => {
  it('冻结证据只进第 1 棒交接、seed 不露内部 id；素材单 fields.sourcePack 保留 kind/content/data；失败码如实传递', async () => {
    const database = new DatabaseSync(':memory:')
    const store = createPublishBoardStore(database, () => NOW)
    setCandidateToolPort(createCandidateToolPort(store))
    const runs = new Map<string, Record<string, unknown>>([
      ['mi-ar-order-ok', { id: 'mi-ar-order-ok', status: 'succeeded', snapshotId: 'mi-es-order-ok', snapshotHash: 'hash-ok' }],
      ['mi-ar-order-mismatch', { id: 'mi-ar-order-mismatch', status: 'succeeded', snapshotId: 'mi-es-order-mismatch', snapshotHash: 'hash-mismatch' }]
    ])
    const snapshots = new Map<string, Record<string, unknown>>([
      ['mi-es-order-ok', snapshotOf('mi-ar-order-ok', 'hash-ok', '2.86%')],
      ['mi-es-order-mismatch', snapshotOf('mi-ar-order-mismatch', 'hash-different', '2.86%')]
    ])
    const summaries = new Map<string, Record<string, unknown>>([
      ['mi-ar-order-ok', summaryOf('mi-ar-order-ok', '2.86%')]
    ])
    setPostAnalysisEvidenceReader(createPostAnalysisEvidenceReader({
      analysisRepository: {
        getRun: (id) => runs.get(id),
        getSnapshot: (id) => snapshots.get(id),
        getSummaryForRun: (id) => summaries.get(id)
      },
      workLog: { detail: () => ({ items: [{ workKey: 'trigger:mi-ledger-mi-ar-order-ok', detailRef: { runId: 'mi-ar-order-ok' } }] }) },
      now: () => FETCHED
    }))
    let runnerCount = 0
    const requests: PostGenerationRequestWithFrozenEvidence[] = []
    const startOrder = async (sourceRef: string, workKey: string): Promise<PostGenerationRequestWithFrozenEvidence> => {
      const submitted = submitInternalCandidate({
        pool: 'view', text: '辰龙观点卡：实际利率高位，管到下次 FOMC。', sourceRef, sourceLabel: TITLE,
        providerId: PROVIDER, providerLabel: TITLE, sourcePublishedAt: Date.parse(AT), eventAt: Date.parse(AT)
      })
      if (!submitted.ok) throw new Error('detail' in submitted ? submitted.detail : submitted.reason)
      const id = submitted.candidate.id
      const session = `sess-${runnerCount}`
      claim(database, id, session)
      // 走真实 read/decide：读口成功或失败态都照实返回；accept 后起单再看冻结证据如何带进第 1 棒。
      const read = await handleReadPostCandidate({ candidateId: id, gateSessionId: session }) as Record<string, unknown>
      expect(read.ok).toBe(true)
      const decided = await handleDecidePostCandidate({
        candidateId: id, gateSessionId: session, outcome: 'accept', canWrite: 'writable',
        validityKind: 'none', score: SCORE, reason: '可写'
      })
      expect(decided).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
      setPostGenerationRunner((request) => {
        requests.push(request as PostGenerationRequestWithFrozenEvidence)
        request?.onStart?.(workKey)
        return new Promise(() => {})
      })
      const started = await createCandidateDirectStart({ now: () => NOW })(id)
      expect(started).toEqual({ ok: true, code: 'started' })
      runnerCount += 1
      return requests[requests.length - 1]!
    }

    const okRequest = await startOrder('analysis-run:mi-ar-order-ok', 'postgen:内部分析成功证据@2026-12-26T08:00:00.000Z')
    const okEvidence = okRequest.frozenAnalysisEvidence?.[0]
    expect(okEvidence).toMatchObject({ sourceRef: 'analysis-run:mi-ar-order-ok', status: 'ok', reason: null })
    expect(okEvidence?.content).toContain('实际利率')
    // 读数单位只拼一次：快照值为 2.86%、unit 为 %，全文只能是 2.86% 不能出 2.86%%。
    expect(okEvidence?.content).toContain('读数：')
    expect(okEvidence?.content).toContain('2.86%')
    expect(okEvidence?.content).not.toContain('2.86%%')
    expect(okRequest.seedCandidates).toMatchObject([{
      sourceKind: 'analysis', sourceRef: 'analysis-run:mi-ar-order-ok', sourceLabel: TITLE, providerLabel: TITLE
    }])
    const seedText = seedCandidatesBlockOf(okRequest.seedCandidates).join('\n')
    expect(seedText).toContain(TITLE)
    expect(seedText).toContain('内部证据已冻结在素材单')
    expect(seedText).not.toContain('analysis-run:mi-ar-order-ok')
    expect(seedText).not.toContain('hash-ok')
    expect(seedText).not.toContain('cand-')

    const material = { itemId: '', title: okRequest.title, body: okRequest.body, publishedAt: '' }
    const setup = originSetupOf(okRequest, '/tmp/unused', material)
    const context = {
      material, judgement: setup.judgement, originPool: setup.isViewOrigin ? 'view' as const : 'material' as const,
      seedCandidates: okRequest.seedCandidates,
      ...(okRequest.frozenAnalysisEvidence === undefined ? {} : { frozenAnalysisEvidence: okRequest.frozenAnalysisEvidence })
    }
    const runEmpty = { workKey: 'postgen:order-empty', steps: [] } as never
    const step1 = postStepHandoffOf({ stepIndex: 1, run: runEmpty, context })
    const frozenSection = step1.sections.find((section) => section.key === 'frozenEvidence')
    expect(frozenSection?.text).toContain('analysis-run:mi-ar-order-ok')
    expect(frozenSection?.text).toContain('analysis-evidence')
    expect(frozenSection?.text).toContain('fields.sourcePack')
    expect(frozenSection?.text).toContain('实际利率')
    expect(frozenSection?.text).toContain('口径')
    const step2BeforePack = postStepHandoffOf({ stepIndex: 2, run: runEmpty, context })
    expect(step2BeforePack.sections.some((section) => section.key === 'frozenEvidence')).toBe(false)

    // 苍鳞把冻结证据原样写进素材单 fields.sourcePack；后续棒只读 sourcePack 不再带冻结证据段。
    const item = sourcePackItemOfAnalysisEvidence(okEvidence!)
    expect(item).toMatchObject({ ref: 'analysis-run:mi-ar-order-ok', kind: 'analysis-evidence', status: 'ok', reason: null })
    const pack = normalizeSourcePack({ version: 1, items: [item] })
    expect(pack?.items[0]?.content).toBe(okEvidence!.content)
    expect(pack?.items[0]?.data).toEqual(okEvidence!.data)
    const runWithPack = { workKey: 'postgen:order-pack', steps: [{ name: '素材单', fields: { sourcePack: pack } }] } as never
    expect(sourcePackOfSteps((runWithPack as { steps: never[] }).steps)).toEqual(pack)
    const step2 = postStepHandoffOf({ stepIndex: 2, run: runWithPack, context })
    const packSection = step2.sections.find((section) => section.key === 'sourcePack')
    expect(packSection?.text).toContain('analysis-evidence')
    expect(packSection?.text).not.toContain('%%')
    expect(packSection?.text).toContain('实际利率')
    expect(packSection?.text).toContain('口径')
    expect(step2.sections.some((section) => section.key === 'frozenEvidence')).toBe(false)

    const mismatchRequest = await startOrder('analysis-run:mi-ar-order-mismatch', 'postgen:内部分析指纹不一致@2026-12-26T08:00:00.000Z')
    const mismatchEvidence = mismatchRequest.frozenAnalysisEvidence?.[0]
    expect(mismatchEvidence).toMatchObject({ status: 'failed', reason: 'snapshot-hash-mismatch', content: null, data: null })
    const mismatchStep1 = postStepHandoffOf({
      stepIndex: 1, run: runEmpty, context: { ...context, seedCandidates: mismatchRequest.seedCandidates, frozenAnalysisEvidence: mismatchRequest.frozenAnalysisEvidence }
    })
    const mismatchSection = mismatchStep1.sections.find((section) => section.key === 'frozenEvidence')
    expect(mismatchSection?.text).toContain('status=failed')
    expect(mismatchSection?.text).toContain('reason=snapshot-hash-mismatch')
    expect(mismatchSection?.text).not.toContain('实际利率')
    const mismatchPack = normalizeSourcePack({ version: 1, items: [sourcePackItemOfAnalysisEvidence(mismatchEvidence!)] })
    expect(mismatchPack?.items[0]).toMatchObject({ kind: 'analysis-evidence', status: 'failed', reason: 'snapshot-hash-mismatch' })
    const mismatchStep2 = postStepHandoffOf({
      stepIndex: 2,
      run: { workKey: 'postgen:order-pack-mismatch', steps: [{ name: '素材单', fields: { sourcePack: mismatchPack } }] } as never,
      context: { ...context, seedCandidates: mismatchRequest.seedCandidates, frozenAnalysisEvidence: mismatchRequest.frozenAnalysisEvidence }
    })
    expect(mismatchStep2.sections.find((section) => section.key === 'sourcePack')?.text).toContain('reason=snapshot-hash-mismatch')

    const missingRequest = await startOrder('analysis-run:mi-ar-order-missing', 'postgen:内部分析读不到@2026-12-26T08:00:00.000Z')
    expect(missingRequest.frozenAnalysisEvidence?.[0]).toMatchObject({
      sourceRef: 'analysis-run:mi-ar-order-missing', status: 'unavailable', reason: 'not-found', content: null, data: null
    })
    expect(rowOf(database, idOf(database, 'analysis-run:mi-ar-order-ok')).status).toBe('picked')
  })
})

function idOf(database: DatabaseSync, sourceRef: string): string {
  const row = database.prepare('select id from we_media_candidate where source_ref = ?').get(sourceRef) as { id: string } | undefined
  if (row === undefined) throw new Error(`candidate not found: ${sourceRef}`)
  return row.id
}

describe('§9.56 系列候选开单：冻结证据逐 run 展开、sourcePack 多个 analysis-evidence 项', () => {
  it('analysis-series 候选开单 → frozenAnalysisEvidence 含每个 run（不截断），每项折成 kind=analysis-evidence、ref=analysis-run:<runId>', async () => {
    const { setInternalAnalysisSeriesRepository } = await import('./internalAnalysisFamily')
    const database = new DatabaseSync(':memory:')
    const store = createPublishBoardStore(database, () => NOW)
    setCandidateToolPort(createCandidateToolPort(store))
    const runs = new Map<string, Record<string, unknown>>([
      ['r1', { id: 'r1', status: 'succeeded', moduleId: 'open-interest', snapshotId: 'mi-es-r1', snapshotHash: 'hash-r1' }],
      ['r2', { id: 'r2', status: 'succeeded', moduleId: 'funding-rate', snapshotId: 'mi-es-r2', snapshotHash: 'hash-r2' }]
    ])
    const snapshots = new Map<string, Record<string, unknown>>([
      ['mi-es-r1', snapshotOf('r1', 'hash-r1', '48,801')],
      ['mi-es-r2', snapshotOf('r2', 'hash-r2', '-0.018%')]
    ])
    const summaries = new Map<string, Record<string, unknown>>([
      ['r1', summaryOf('r1', '下方强平带 48,801')],
      ['r2', summaryOf('r2', '资金费率转负')]
    ])
    setInternalAnalysisSeriesRepository({
      getRun: (id) => runs.get(id), listRuns: () => [...runs.values()], getSummaryForRun: (id) => summaries.get(id)
    })
    setPostAnalysisEvidenceReader(createPostAnalysisEvidenceReader({
      analysisRepository: {
        getRun: (id) => runs.get(id), getSnapshot: (id) => snapshots.get(id), getSummaryForRun: (id) => summaries.get(id)
      },
      workLog: { detail: () => ({ items: [] }) },
      now: () => FETCHED
    }))
    try {
      const submitted = submitInternalCandidate({
        pool: 'view', text: '狗卡片历史+最新拼接文本', sourceRef: 'analysis-series:zodiac-dog:all:r1:r2',
        sourceLabel: '戌狗 · 合约赌坊', providerId: 'zodiac-dog', providerLabel: '戌狗 · 合约赌坊',
        sourcePublishedAt: Date.parse(AT), eventAt: Date.parse(AT)
      })
      if (!submitted.ok) throw new Error('submit failed')
      const id = submitted.candidate.id
      claim(database, id, 'sess-series-order')
      const decided = await handleDecidePostCandidate({
        candidateId: id, gateSessionId: 'sess-series-order', outcome: 'accept', canWrite: 'writable',
        validityKind: 'none', score: SCORE, reason: '可写'
      })
      expect(decided).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
      const requests: PostGenerationRequestWithFrozenEvidence[] = []
      setPostGenerationRunner((request) => {
        requests.push(request as PostGenerationRequestWithFrozenEvidence)
        request?.onStart?.('postgen:series-evidence@2026-12-26T08:00:00.000Z')
        return new Promise(() => {})
      })
      const started = await createCandidateDirectStart({ now: () => NOW })(id)
      expect(started).toEqual({ ok: true, code: 'started' })
      const evidence = requests[0]?.frozenAnalysisEvidence ?? []
      expect(evidence.map((item) => item.sourceRef)).toEqual(['analysis-run:r1', 'analysis-run:r2'])
      expect(evidence.map((item) => item.status)).toEqual(['ok', 'ok'])
      expect(evidence.every((item) => (item.content ?? '').length > 0)).toBe(true)
      const packItems = evidence.map((item) => sourcePackItemOfAnalysisEvidence(item))
      expect(packItems.map((item) => item.kind)).toEqual(['analysis-evidence', 'analysis-evidence'])
      expect(packItems.map((item) => item.ref)).toEqual(['analysis-run:r1', 'analysis-run:r2'])
    } finally {
      setInternalAnalysisSeriesRepository(undefined)
    }
  })
})
