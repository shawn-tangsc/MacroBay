import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { capabilityAgentRoles } from '@capabilities/generated/capabilityAgentRoles'
import {
  calendarInternalAnalysisProviderId,
  calendarInternalAnalysisSourceLabel,
  configureCalendarInternalCandidateWriter,
  configureEventWatchInternalEvidencePort,
  eventWatchReadPorts,
  submitCalendarInternalCandidate,
  type CalendarInternalCandidateInput,
  type CalendarInternalEvidence
} from '@capabilities/event-watch'

import { setPostAnalysisEvidenceReader } from '../contracts/postAnalysisEvidence'
import { createPostAnalysisEvidenceReader } from '../evidence/postAnalysisEvidenceReader'
import { claimNextPendingGate, claimNextPendingGates } from '../store/candidateGate'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { createCalendarInternalCandidateWriter } from './calendarInternalCandidateWriter'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { submitInternalCandidate } from './internalCandidateWrite'
import { handleDecidePostCandidate, handleReadPostCandidate } from './toolHandlers'

const NOW = 120_000_000_000
const AT = '2026-12-26T08:00:00.000Z'
const FETCHED = '2026-12-26T08:05:00.000Z'
const SCORE = { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 } as const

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

function seeded() {
  const database = new DatabaseSync(':memory:')
  const clock = { now: NOW }
  const store = createPublishBoardStore(database, () => clock.now)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store, clock }
}

type Seeded = ReturnType<typeof seeded>

function submitOrdinary(context: Seeded, key: string): string {
  context.clock.now += 1_000
  const result = context.store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `普通候选 ${key}`,
    providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: `news:${key}`, sourceLabel: '舆情', idempotencyKey: `news:${key}`
  })
  if (!result.ok) throw new Error(result.detail)
  return result.candidate.id
}

function submitInternalView(context: Seeded, key: string, providerId = 'zodiac-dragon'): string {
  context.clock.now += 1_000
  const result = submitInternalCandidate({
    pool: 'view', text: `内部分析 ${key}`, sourceRef: `analysis-run:${key}`,
    sourceLabel: '内部分析', providerId, providerLabel: '内部分析'
  })
  if (!result.ok) throw new Error('detail' in result ? result.detail : result.reason)
  return result.candidate.id
}

afterEach(() => {
  setPostAnalysisEvidenceReader(undefined)
  setCandidateToolPort(undefined)
  configureEventWatchInternalEvidencePort(undefined)
  configureCalendarInternalCandidateWriter(undefined)
})

describe('§9.45 四来源写候选 → 初读 → 入池（端到端 we-media 链路）', () => {
  it('辰龙/戌狗/酉鸡分析运行 + 丑牛解读 zh-CN ready 经真实写口进观点池；丑牛有事实播报进素材池', async () => {
    const { database, clock } = seeded()
    for (const analysis of ANALYSES) {
      const role = capabilityAgentRoles.find((entry) => entry.agentId === analysis.agentId)
      expect(role?.title, `${analysis.agentId} 角色表署名`).toBe(analysis.title)
    }
    const oxRole = capabilityAgentRoles.find((entry) => entry.agentId === calendarInternalAnalysisProviderId)
    expect(oxRole?.title, '丑牛角色表署名').toBe(calendarInternalAnalysisSourceLabel)
    if (oxRole === undefined) throw new Error('missing ox role')
    const oxTitle = oxRole.title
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
    // 丑牛写入入口走生产构造器（与 analysisRuntimeEntry 同一 createCalendarInternalCandidateWriter）＋真实角色表；
    // 不在这里临时注入假 adapter，也不手写「丑牛 · 事件监听台」。
    configureCalendarInternalCandidateWriter(createCalendarInternalCandidateWriter({
      resolveRole: (agentId) => capabilityAgentRoles.find((entry) => entry.agentId === agentId)
    }))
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
      clock.now += 1_000
      const sourceRef = `analysis-run:${analysis.runId}`
      const submitted = submitInternalCandidate({
        pool: 'view', text: analysis.text, sourceRef, sourceLabel: analysis.title,
        providerId: analysis.agentId, providerLabel: analysis.title,
        sourcePublishedAt: Date.parse(AT), eventAt: Date.parse(AT)
      })
      if (!submitted.ok) throw new Error('detail' in submitted ? submitted.detail : submitted.reason)
      viewIds.push({ id: submitted.candidate.id, sourceRef, snapshotHash: `hash-${analysis.runId}` })
    }
    clock.now += 1_000
    const interpretationInput: CalendarInternalCandidateInput = {
      pool: 'view', contentKind: 'text', text: '美国 11 月 CPI 同比 3.2%，高于预期 3.1%。',
      sourceKind: 'analysis', sourceRef: OX_REF, sourceLabel: calendarInternalAnalysisSourceLabel,
      sourcePublishedAt: Date.parse('2026-12-26T07:00:00.000Z'), providerKind: 'agent',
      providerId: calendarInternalAnalysisProviderId, providerLabel: calendarInternalAnalysisSourceLabel,
      eventAt: Date.parse('2026-12-26T13:30:00.000Z'), idempotencyKey: OX_REF
    }
    // 丑牛侧先走 event-watch 的候选回调口（生产装配应注入同一适配器），再由 we-media 内部写口落库。
    await submitCalendarInternalCandidate(interpretationInput, () => undefined)
    const oxViewId = idOfRef(database, OX_REF)
    viewIds.push({ id: oxViewId, sourceRef: OX_REF })
    expect(rowOf(database, oxViewId)).toMatchObject({
      pool: 'view', status: 'pending_gate', content_kind: 'text', text: interpretationInput.text,
      source_kind: 'analysis', source_ref: OX_REF, source_label: oxTitle,
      provider_kind: 'agent', provider_id: 'zodiac-ox', provider_label: oxTitle,
      source_published_at: Date.parse('2026-12-26T07:00:00.000Z'),
      event_at: Date.parse('2026-12-26T13:30:00.000Z'),
      idempotency_key: OX_REF
    })
    clock.now += 1_000
    const broadcastInput: CalendarInternalCandidateInput = {
      pool: 'material', contentKind: 'text', title: 'CPI 年率 · 美国',
      text: 'CPI 年率 · 美国\n期次：2026-11\n发布时刻：12/26 21:30\n机构预期：3.1%\n官网来源：BLS · https://www.bls.gov/cpi',
      sourceKind: 'analysis', sourceRef: OX_BROADCAST_REF, sourceLabel: calendarInternalAnalysisSourceLabel,
      sourcePublishedAt: Date.parse('2026-12-26T13:30:00.000Z'), providerKind: 'agent',
      providerId: calendarInternalAnalysisProviderId, providerLabel: calendarInternalAnalysisSourceLabel,
      eventAt: Date.parse('2026-12-26T13:30:00.000Z'), idempotencyKey: OX_BROADCAST_REF
    }
    await submitCalendarInternalCandidate(broadcastInput, () => undefined)
    const broadcastId = idOfRef(database, OX_BROADCAST_REF)
    expect(rowOf(database, broadcastId)).toMatchObject({
      pool: 'material', status: 'pending_gate', content_kind: 'text', title: broadcastInput.title,
      text: broadcastInput.text, source_kind: 'analysis', source_ref: OX_BROADCAST_REF, source_label: oxTitle,
      provider_kind: 'agent', provider_id: 'zodiac-ox', provider_label: oxTitle,
      source_published_at: Date.parse('2026-12-26T13:30:00.000Z'),
      event_at: Date.parse('2026-12-26T13:30:00.000Z'),
      idempotency_key: OX_BROADCAST_REF
    })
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

    // §9.56：戌狗不同分析类型（open-interest / funding-rate）同属 all family，先过初读的戌狗候选入池时同一事务把旧 pending_gate 戌狗候选作废；
    // 其余三来源照常入池（酉鸡两个运行 trigger 不在本用例的档位识别范围内，family 取不到不猜、不清理；辰龙 ust-rates 单条不互相作废）。
    const dogOpenId = viewIds.find((entry) => entry.sourceRef === 'analysis-run:mi-ar-dog-open')!.id
    const dogFundingId = viewIds.find((entry) => entry.sourceRef === 'analysis-run:mi-ar-dog-funding')!.id
    const viewExpect: Array<{ id: string; sourceRef: string; snapshotHash?: string }> = [
      ...ANALYSES.filter((analysis) => analysis.runId !== 'mi-ar-dog-funding').map((analysis) => ({ id: viewIds.find((entry) => entry.sourceRef === `analysis-run:${analysis.runId}`)!.id, sourceRef: `analysis-run:${analysis.runId}`, snapshotHash: `hash-${analysis.runId}` })),
      { id: oxViewId, sourceRef: OX_REF }
    ]
    for (const [index, target] of viewExpect.entries()) {
      const session = `sess-e2e-${String(index)}`
      const claimed = claimNextPendingGate(database, session, clock.now)
      expect(claimed?.id).toBe(target.id)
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
      expect(decided).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
      const row = rowOf(database, target.id)
      expect(row).toMatchObject({
        pool: 'view', status: 'pooled', content_kind: 'text', source_kind: 'analysis',
        provider_kind: 'agent', idempotency_key: target.sourceRef, provider_label: row.source_label
      })
      const role = capabilityAgentRoles.find((entry) => entry.agentId === (row.provider_id as string))
      expect(role, `${String(row.provider_id)} 角色表存在`).toBeDefined()
      expect(row.source_label).toBe(role?.title)
      expect(row.provider_id).toBe(role?.agentId)
    }
    expect(rowOf(database, dogFundingId)).toMatchObject({
      pool: 'view', status: 'discarded', superseded_by_candidate_id: dogOpenId,
      status_reason: '同类型只保留最新', status_by: 'internal-analysis-family-supersede'
    })
    const dogDiscard = database.prepare(
      `select kind, from_status, to_status, outcome, reason, decided_by, relation, related_candidate_id
         from we_media_candidate_decision where candidate_id = ? and kind = 'discard' order by id desc limit 1`
    ).get(dogFundingId) as Record<string, unknown>
    expect(dogDiscard).toMatchObject({
      kind: 'discard', from_status: 'pending_gate', to_status: 'discarded', outcome: 'superseded',
      reason: '同类型只保留最新', decided_by: 'internal-analysis-family-supersede',
      relation: 'superseded-by', related_candidate_id: dogOpenId
    })
    const broadcastSession = 'sess-e2e-broadcast'
    expect(claimNextPendingGate(database, broadcastSession, clock.now)?.id).toBe(broadcastId)
    const broadcastRead = await handleReadPostCandidate({ candidateId: broadcastId, gateSessionId: broadcastSession }) as Record<string, unknown>
    expect(broadcastRead).toMatchObject({
      ok: true, analysisEvidence: { sourceRef: OX_BROADCAST_REF, status: 'ok' }
    })
    const broadcastDecision = await handleDecidePostCandidate({
      candidateId: broadcastId, gateSessionId: broadcastSession, outcome: 'accept', canWrite: 'writable',
      validityKind: 'none', score: SCORE, reason: '可写'
    })
    expect(broadcastDecision).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, broadcastId)).toMatchObject({
      pool: 'material', status: 'pooled', content_kind: 'text', source_kind: 'analysis',
      source_label: oxTitle, provider_label: oxTitle, provider_id: 'zodiac-ox', idempotency_key: OX_BROADCAST_REF
    })
    const counts = database.prepare("select pool, count(*) as n from we_media_candidate where status='pooled' group by pool order by pool").all() as Array<{ pool: string; n: number }>
    expect(counts).toEqual([{ pool: 'material', n: 1 }, { pool: 'view', n: 5 }])
    const readRunIds = ANALYSES.filter((analysis) => analysis.runId !== 'mi-ar-dog-funding').map((analysis) => analysis.runId).sort()
    expect(getSummaryForRun).toHaveBeenCalledTimes(readRunIds.length)
    expect(getSummaryForRun.mock.calls.map((entry) => String(entry[0])).sort()).toEqual(readRunIds)
  })

  it('§9.46.2 真实 claimNextPendingGates：内部分析先领、普通至少留 1 席；无内部分析按旧 FIFO', () => {
    const context = seeded()
    const ordOldest = submitOrdinary(context, 'oldest')
    submitOrdinary(context, 'second')
    const in1 = submitInternalView(context, 'p-1')
    const in2 = submitInternalView(context, 'p-2', 'zodiac-dog')
    const in3 = submitInternalView(context, 'p-3', 'zodiac-rooster')
    const in4 = submitInternalView(context, 'p-4')
    const in5 = submitInternalView(context, 'p-5')
    const first = claimNextPendingGates(context.database, ['s1', 's2', 's3', 's4', 's5'], context.clock.now)
    expect(first.map((entry) => entry.claim.id)).toEqual([in1, in2, in3, in4, ordOldest])
    // N=1 时剩余仍先领内部分析。
    expect(claimNextPendingGate(context.database, 's-single', context.clock.now)?.id).toBe(in5)

    const plain = seeded()
    const p1 = submitOrdinary(plain, 'plain-1')
    const p2 = submitOrdinary(plain, 'plain-2')
    const p3 = submitOrdinary(plain, 'plain-3')
    const p4 = submitOrdinary(plain, 'plain-4')
    expect(claimNextPendingGates(plain.database, ['a', 'b', 'c'], plain.clock.now).map((entry) => entry.claim.id))
      .toEqual([p1, p2, p3])
    expect(claimNextPendingGate(plain.database, 'a-next', plain.clock.now)?.id).toBe(p4)
  })

  it('生产写口适配器：写失败/抛错只由 event-watch 记日志，不抛不落库', async () => {
    const { database, store } = seeded()
    const oxRole = capabilityAgentRoles.find((entry) => entry.agentId === calendarInternalAnalysisProviderId)
    expect(oxRole, '丑牛角色表存在').toBeDefined()
    configureCalendarInternalCandidateWriter(createCalendarInternalCandidateWriter({
      resolveRole: (agentId) => capabilityAgentRoles.find((entry) => entry.agentId === agentId)
    }))
    const log = vi.fn((_level: 'info' | 'warn', _event: string, _fields?: Readonly<Record<string, unknown>>) => undefined)
    const input: CalendarInternalCandidateInput = {
      pool: 'view', contentKind: 'text', text: '丑牛解读观点卡',
      sourceKind: 'analysis', sourceRef: OX_REF, sourceLabel: calendarInternalAnalysisSourceLabel,
      sourcePublishedAt: Date.parse('2026-12-26T07:00:00.000Z'), providerKind: 'agent',
      providerId: calendarInternalAnalysisProviderId, providerLabel: calendarInternalAnalysisSourceLabel,
      eventAt: Date.parse('2026-12-26T13:30:00.000Z'), idempotencyKey: OX_REF
    }
    const count = (): number => Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)
    // 写口未接线：内部写口回 candidates-not-wired，生产适配器只回结果，event-watch 记日志不抛。
    setCandidateToolPort(undefined)
    await expect(submitCalendarInternalCandidate(input, log)).resolves.toBeUndefined()
    expect(log).toHaveBeenCalledWith('warn', 'MI_CALENDAR_CANDIDATE_WRITE_FAILED',
      expect.objectContaining({ pool: 'view', sourceRef: OX_REF, reason: 'candidates-not-wired' }))
    expect(count()).toBe(0)

    // 落库抛错：适配器捕获成 threw，event-watch 记日志不抛。
    const base = createCandidateToolPort(store)
    setCandidateToolPort({ ...base, submitCandidate: () => { throw new Error('store-down') } })
    log.mockClear()
    await expect(submitCalendarInternalCandidate(input, log)).resolves.toBeUndefined()
    expect(log).toHaveBeenCalledWith('warn', 'MI_CALENDAR_CANDIDATE_WRITE_FAILED',
      expect.objectContaining({ reason: 'threw', detail: 'store-down' }))
    expect(count()).toBe(0)

    // 角色表查不到：不拿输入署名兜底，回 role-not-found 只记日志。
    setCandidateToolPort(createCandidateToolPort(store))
    log.mockClear()
    await expect(submitCalendarInternalCandidate({ ...input, providerId: 'unknown-agent' }, log)).resolves.toBeUndefined()
    expect(log).toHaveBeenCalledWith('warn', 'MI_CALENDAR_CANDIDATE_WRITE_FAILED',
      expect.objectContaining({ reason: 'role-not-found' }))
    expect(count()).toBe(0)
  })
})
