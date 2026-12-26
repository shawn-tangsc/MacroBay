import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { capabilityAgentRoles } from '@capabilities/generated/capabilityAgentRoles'
import {
  configureCalendarInternalCandidateWriter,
  configureEventWatchInternalEvidencePort,
  eventWatchReadPorts,
  submitCalendarInternalCandidate,
  type CalendarInternalCandidateInput,
  type CalendarInternalEvidence
} from '@capabilities/event-watch'

import { setPostAnalysisEvidenceReader } from '../contracts/postAnalysisEvidence'
import { createPostAnalysisEvidenceReader } from '../evidence/postAnalysisEvidenceReader'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { submitInternalCandidate } from './internalCandidateWrite'
import { handleDecidePostCandidate, handleReadPostCandidate } from './toolHandlers'

const NOW = 120_000_000_000
const AT = '2026-12-26T08:00:00.000Z'
const FETCHED = '2026-12-26T08:05:00.000Z'
const SCORE = { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } as const

type Analyst = Readonly<{
  agentId: 'zodiac-dragon' | 'zodiac-dog' | 'zodiac-rooster'
  title: string
  runId: string
  triggerKey: string
  fact: string
  text: string
}>

const ANALYSES: readonly Analyst[] = [
  { agentId: 'zodiac-dragon', title: '辰龙 · 宏观研究所', runId: 'mi-ar-dragon-ust', triggerKey: 'signal.ust-rates.test', fact: '2.86%', text: '实际利率升到 2.86%，管到下次 FOMC。' },
  { agentId: 'zodiac-dog', title: '戌狗 · 合约赌坊', runId: 'mi-ar-dog-open', triggerKey: 'signal.open-interest.liq-band-near', fact: '48,801', text: 'BTC 下方强平带在 48,801，去杠杆还在走。' },
  { agentId: 'zodiac-dog', title: '戌狗 · 合约赌坊', runId: 'mi-ar-dog-funding', triggerKey: 'signal.funding-rate.extreme', fact: '-0.018%', text: '资金费率转负，空头拥挤但还没到反转。' },
  { agentId: 'zodiac-rooster', title: '酉鸡 · 跨资产策略师', runId: 'mi-ar-rooster-daily', triggerKey: 'schedule.asia.open', fact: '1.08', text: '亚盘定调：美元偏强、BTC 在 1.08 附近等确认。' },
  { agentId: 'zodiac-rooster', title: '酉鸡 · 跨资产策略师', runId: 'mi-ar-rooster-intraday', triggerKey: 'signal.intraday-review.test', fact: '4,120', text: '盘中复盘：ETH 4,120 失守才转弱，否则仍看反抽。' }
]

const OX_REF = 'calendar-interpretation:evt-ox-cpi:cpi-data:zh-CN'
const OX_BROADCAST_REF = 'calendar-broadcast:evt-ox-cpi:2026-12-26T13:30:00.000Z'

function summaryOf(analysis: Analyst): Record<string, unknown> {
  return {
    id: `mi-as-${analysis.runId}`,
    analysisRunId: analysis.runId,
    createdAt: AT,
    postCard: { text: analysis.text },
    conclusion: {
      summary: `${analysis.title}：${analysis.text}`,
      change: '较上次有变化',
      causalChain: '读数变化 → 资金行为 → 价格压力',
      conditions: ['读数保持'],
      macro: '宏观条件未变',
      evidenceStrength: '读数一致',
      dataGaps: ['缺少实时仓位']
    },
    knownFacts: [{ factId: 'f1', statement: `关键读数 ${analysis.fact}`, evidenceRefIds: ['e1'] }],
    invalidation: [{ kind: 'fact', factId: 'f1', relation: 'below', statement: `看错条件：${analysis.fact} 反向突破` }],
    nextCatalysts: [{ statement: '接下来看下一根确认', evidenceRefIds: ['e1'] }],
    dataCaveats: ['口径：估算']
  }
}

function snapshotOf(analysis: Analyst): Record<string, unknown> {
  return {
    id: `mi-es-${analysis.runId}`,
    snapshotHash: `hash-${analysis.runId}`,
    asOf: AT,
    dataCutoff: '2026-12-26T07:55:00.000Z',
    facts: [{
      factId: 'f1', domain: 'market', subject: analysis.runId, subjectLabel: analysis.title,
      metric: 'keyReading', value: analysis.fact, unit: '', sourceId: 'source-1', sourceLabel: '来源台账',
      observedAt: '2026-12-26T07:50:00.000Z', asOf: AT, freshness: 'fresh', comparability: 'comparable',
      evidenceRefId: 'e1'
    }],
    evidenceRefs: [{
      evidenceRefId: 'e1', sourceId: 'source-1', sourceLabel: '来源台账', itemId: null,
      occurredAt: null, publishedAt: null, detectedAt: null, computedAt: null, visibleAt: AT, excerptHash: 'excerpt-1'
    }],
    missingDomains: ['实时持仓'],
    caveats: ['部分读数缺失']
  }
}

function offlineEvidence(sourceRef: string): CalendarInternalEvidence {
  return {
    sourceRef, status: 'unavailable', reason: 'not-found', title: null, publishedAt: null,
    fetchedAt: FETCHED, content: null, data: null
  }
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

function idOfRef(database: DatabaseSync, sourceRef: string): string {
  const row = database.prepare('select id from we_media_candidate where source_ref = ?').get(sourceRef) as { id: string } | undefined
  if (row === undefined) throw new Error(`candidate not found: ${sourceRef}`)
  return row.id
}

function claim(database: DatabaseSync, id: string, sessionId: string): void {
  database.prepare('update we_media_candidate set gate_session_id = ?, gate_claimed_at = ?, gate_attempts = gate_attempts + 1 where id = ?')
    .run(sessionId, NOW, id)
}

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store }
}

afterEach(() => {
  setPostAnalysisEvidenceReader(undefined)
  setCandidateToolPort(undefined)
  configureEventWatchInternalEvidencePort(undefined)
  configureCalendarInternalCandidateWriter(undefined)
})

describe('§9.45 四来源写候选 → 初读 → 入池（端到端 we-media 链路）', () => {
  it('辰龙/戌狗/酉鸡分析运行 + 丑牛解读 zh-CN ready 经真实写口进观点池；丑牛有事实播报进素材池', async () => {
    const { database } = seeded()
    for (const analysis of ANALYSES) {
      const role = capabilityAgentRoles.find((entry) => entry.agentId === analysis.agentId)
      expect(role?.title, `${analysis.agentId} 角色表署名`).toBe(analysis.title)
    }
    const runs = new Map(ANALYSES.map((analysis) => [analysis.runId, {
      id: analysis.runId, status: 'succeeded', triggerKey: analysis.triggerKey,
      snapshotId: `mi-es-${analysis.runId}`, snapshotHash: `hash-${analysis.runId}`
    }]))
    const snapshots = new Map(ANALYSES.map((analysis) => [`mi-es-${analysis.runId}`, snapshotOf(analysis)]))
    const summaries = new Map(ANALYSES.map((analysis) => [analysis.runId, summaryOf(analysis)]))
    const getSummaryForRun = vi.fn((runId: string) => summaries.get(runId))
    // 仿真真库：戌狗/酉鸡分析工作记录键是 trigger:…，不是 run:<runId>；结论仍应读得到。
    const workLog = {
      detail: () => ({
        items: ANALYSES.map((analysis) => ({
          workKey: `trigger:mi-ledger-${analysis.runId}`,
          detailRef: { runId: analysis.runId },
          payload: { summary: '运行摘要，不是结论' }
        }))
      })
    }
    configureEventWatchInternalEvidencePort({
      readCalendarInterpretationEvidence: (input) => input.eventKey === 'evt-ox-cpi' && input.dataKey === 'cpi-data' && input.locale === 'zh-CN'
        ? {
            sourceRef: OX_REF, status: 'ok', reason: null, title: 'CPI 年率', publishedAt: '2026-12-26T07:00:00.000Z',
            fetchedAt: FETCHED, content: '美国 11 月 CPI 同比 3.2%，高于预期 3.1%，实际利率上行压低风险资产。',
            data: {
              kind: 'calendar-interpretation', eventKey: 'evt-ox-cpi', dataKey: 'cpi-data', snapshotHash: 'hash-interp',
              facts: [{ metric: 'CPI 年率', value: '3.2%', consensus: '3.1%', observedAt: '2026-12-26T07:00:00.000Z' }],
              missingDomains: [], caveats: ['口径：官方发布']
            }
          }
        : offlineEvidence(`calendar-interpretation:${input.eventKey}:${input.dataKey}:${input.locale}`),
      readCalendarBroadcastEvidence: (input) => input.eventKey === 'evt-ox-cpi' && input.scheduledAt === '2026-12-26T13:30:00.000Z'
        ? {
            sourceRef: OX_BROADCAST_REF, status: 'ok', reason: null, title: 'CPI 年率', publishedAt: input.scheduledAt,
            fetchedAt: FETCHED, content: 'CPI 年率 · 美国\n机构预期：3.1%\n官网来源：BLS · https://www.bls.gov/cpi',
            data: { kind: 'calendar-broadcast', eventKey: input.eventKey, scheduledAt: input.scheduledAt, consensus: '3.1%' }
          }
        : offlineEvidence(`calendar-broadcast:${input.eventKey}:${input.scheduledAt}`)
    })
    configureCalendarInternalCandidateWriter((input: CalendarInternalCandidateInput) => {
      const result = submitInternalCandidate({
        pool: input.pool,
        text: input.text,
        ...(input.title === undefined ? {} : { title: input.title }),
        sourceRef: input.sourceRef,
        sourceLabel: input.sourceLabel,
        providerId: input.providerId,
        providerLabel: input.providerLabel,
        sourcePublishedAt: input.sourcePublishedAt,
        eventAt: input.eventAt
      })
      return result.ok
        ? { ok: true, candidate: result.candidate, ...(result.idempotent ? { idempotent: true } : {}) }
        : { ok: false, reason: result.reason, ...('detail' in result ? { detail: result.detail } : {}) }
    })
    setPostAnalysisEvidenceReader(createPostAnalysisEvidenceReader({
      analysisRepository: {
        getRun: (id) => runs.get(id),
        getSnapshot: (id) => snapshots.get(id),
        getSummaryForRun
      },
      workLog,
      eventWatch: () => eventWatchReadPorts,
      now: () => FETCHED
    }))

    const viewIds: Array<Readonly<{ id: string; sourceRef: string; snapshotHash?: string }>> = []
    for (const analysis of ANALYSES) {
      const sourceRef = `analysis-run:${analysis.runId}`
      const submitted = submitInternalCandidate({
        pool: 'view', text: analysis.text, sourceRef, sourceLabel: analysis.title,
        providerId: analysis.agentId, providerLabel: analysis.title,
        sourcePublishedAt: Date.parse(AT), eventAt: Date.parse(AT)
      })
      if (!submitted.ok) throw new Error('detail' in submitted ? submitted.detail : submitted.reason)
      viewIds.push({ id: submitted.candidate.id, sourceRef, snapshotHash: `hash-${analysis.runId}` })
    }
    const interpretationInput: CalendarInternalCandidateInput = {
      pool: 'view', contentKind: 'text', text: '美国 11 月 CPI 同比 3.2%，高于预期 3.1%。',
      sourceKind: 'analysis', sourceRef: OX_REF, sourceLabel: '丑牛 · 事件监听台',
      sourcePublishedAt: Date.parse('2026-12-26T07:00:00.000Z'), providerKind: 'agent',
      providerId: 'zodiac-ox', providerLabel: '丑牛 · 事件监听台',
      eventAt: Date.parse('2026-12-26T13:30:00.000Z'), idempotencyKey: OX_REF
    }
    // 丑牛侧先走 event-watch 的候选回调口（生产装配应注入同一适配器），再由 we-media 内部写口落库。
    await submitCalendarInternalCandidate(interpretationInput, () => undefined)
    const oxViewId = idOfRef(database, OX_REF)
    viewIds.push({ id: oxViewId, sourceRef: OX_REF })
    const broadcastInput: CalendarInternalCandidateInput = {
      pool: 'material', contentKind: 'text', title: 'CPI 年率 · 美国',
      text: 'CPI 年率 · 美国\n期次：2026-11\n发布时刻：12/26 21:30\n机构预期：3.1%\n官网来源：BLS · https://www.bls.gov/cpi',
      sourceKind: 'analysis', sourceRef: OX_BROADCAST_REF, sourceLabel: '丑牛 · 事件监听台',
      sourcePublishedAt: Date.parse('2026-12-26T13:30:00.000Z'), providerKind: 'agent',
      providerId: 'zodiac-ox', providerLabel: '丑牛 · 事件监听台',
      eventAt: Date.parse('2026-12-26T13:30:00.000Z'), idempotencyKey: OX_BROADCAST_REF
    }
    await submitCalendarInternalCandidate(broadcastInput, () => undefined)
    const broadcastId = idOfRef(database, OX_BROADCAST_REF)
    // 幂等：同一 sourceRef 再投一次不新增；播报同一场多档同键也只一条。
    await submitCalendarInternalCandidate(interpretationInput, () => undefined)
    await submitCalendarInternalCandidate(broadcastInput, () => undefined)
    const again = submitInternalCandidate({
      pool: 'view', text: ANALYSES[0]!.text, sourceRef: `analysis-run:${ANALYSES[0]!.runId}`,
      sourceLabel: ANALYSES[0]!.title, providerId: ANALYSES[0]!.agentId, providerLabel: ANALYSES[0]!.title
    })
    expect(again).toMatchObject({ ok: true, idempotent: true })
    if (again.ok) expect(again.candidate.id).toBe(viewIds[0]!.id)
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(7)

    const viewExpect: Array<{ id: string; sourceRef: string; snapshotHash?: string }> = [
      ...ANALYSES.map((analysis) => ({ id: viewIds.find((entry) => entry.sourceRef === `analysis-run:${analysis.runId}`)!.id, sourceRef: `analysis-run:${analysis.runId}`, snapshotHash: `hash-${analysis.runId}` })),
      { id: oxViewId, sourceRef: OX_REF }
    ]
    for (const [index, target] of viewExpect.entries()) {
      const session = `sess-e2e-${String(index)}`
      claim(database, target.id, session)
      const read = await handleReadPostCandidate({ candidateId: target.id, gateSessionId: session }) as Record<string, unknown>
      expect(read).toMatchObject({
        ok: true,
        candidate: { status: 'pending_gate', sourceKind: 'analysis', contentKind: 'text', providerKind: 'agent' },
        analysisEvidence: { sourceRef: target.sourceRef, status: 'ok', reason: null }
      })
      const evidence = read.analysisEvidence as { content?: string; data?: Record<string, unknown> }
      expect(evidence.content).toBeTruthy()
      if (target.snapshotHash !== undefined) {
        expect(evidence.data).toMatchObject({ snapshotHash: target.snapshotHash })
      }
      const decided = await handleDecidePostCandidate({
        candidateId: target.id, gateSessionId: session, outcome: 'accept', canWrite: 'writable',
        validityKind: 'none', score: SCORE, reason: '可写'
      })
      expect(decided).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted' })
      const row = rowOf(database, target.id)
      expect(row).toMatchObject({
        pool: 'view', status: 'pooled', content_kind: 'text', source_kind: 'analysis',
        provider_kind: 'agent', idempotency_key: target.sourceRef
      })
      expect(['辰龙 · 宏观研究所', '戌狗 · 合约赌坊', '酉鸡 · 跨资产策略师', '丑牛 · 事件监听台']).toContain(row.source_label)
      expect(['zodiac-dragon', 'zodiac-dog', 'zodiac-rooster', 'zodiac-ox']).toContain(row.provider_id)
    }
    const broadcastSession = 'sess-e2e-broadcast'
    claim(database, broadcastId, broadcastSession)
    const broadcastRead = await handleReadPostCandidate({ candidateId: broadcastId, gateSessionId: broadcastSession }) as Record<string, unknown>
    expect(broadcastRead).toMatchObject({
      ok: true, analysisEvidence: { sourceRef: OX_BROADCAST_REF, status: 'ok' }
    })
    const broadcastDecision = await handleDecidePostCandidate({
      candidateId: broadcastId, gateSessionId: broadcastSession, outcome: 'accept', canWrite: 'writable',
      validityKind: 'none', score: SCORE, reason: '可写'
    })
    expect(broadcastDecision).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted' })
    expect(rowOf(database, broadcastId)).toMatchObject({
      pool: 'material', status: 'pooled', content_kind: 'text', source_kind: 'analysis',
      source_label: '丑牛 · 事件监听台', provider_id: 'zodiac-ox', idempotency_key: OX_BROADCAST_REF
    })
    const counts = database.prepare("select pool, count(*) as n from we_media_candidate where status='pooled' group by pool order by pool").all() as Array<{ pool: string; n: number }>
    expect(counts).toEqual([{ pool: 'material', n: 1 }, { pool: 'view', n: 6 }])
    expect(getSummaryForRun).toHaveBeenCalledTimes(ANALYSES.length)
    expect(getSummaryForRun.mock.calls.map((entry) => entry[0]).sort()).toEqual(ANALYSES.map((analysis) => analysis.runId).sort())
  })
})
