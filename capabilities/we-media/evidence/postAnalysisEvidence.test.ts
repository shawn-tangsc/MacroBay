import { describe, expect, it, vi } from 'vitest'

import type { PostAnalysisEvidenceEventWatchPort } from '../contracts/postAnalysisEvidence'
import { createPostAnalysisEvidenceReader, type PostAnalysisEvidenceReaderDeps } from './postAnalysisEvidenceReader'

function summaryOf(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'mi-as-1',
    createdAt: '2026-12-26T02:26:00.000Z',
    conclusion: {
      summary: '实际利率升到 2.86%，对 BTC 偏空',
      change: '较上次上行 5bp',
      causalChain: '实际利率上行 → 折现率抬升 → 风险资产承压',
      conditions: ['加息定价维持'],
      macro: '下次 FOMC 前偏紧',
      evidenceStrength: '读数与利率期货一致',
      dataGaps: ['缺少实时通胀预期']
    },
    knownFacts: [{ factId: 'f1', statement: '10 年期实际利率 2.86%', evidenceRefs: ['e1'] }],
    invalidation: [{ kind: 'fact', factId: 'f1', relation: 'below', statement: '10 年期实际利率跌回 2.81% 以下' }],
    nextCatalysts: [{ statement: '下次 FOMC 加息定价', evidenceRefIds: ['e1'] }],
    dataCaveats: ['利率为日内快照'],
    ...overrides
  }
}

function snapshotOf(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'mi-es-1',
    snapshotHash: 'hash-abc',
    asOf: '2026-12-26T02:25:00.000Z',
    dataCutoff: '2026-12-26T02:20:00.000Z',
    facts: [{ factId: 'f1', value: '2.86%', observedAt: '2026-12-26T02:20:00.000Z' }],
    evidenceRefs: [{ evidenceRefId: 'e1', sourceLabel: 'Treasury' }],
    missingDomains: ['real-time-inflation'],
    caveats: ['部分读数缺失'],
    ...overrides
  }
}

function depsWith(overrides: PostAnalysisEvidenceReaderDeps = {}): PostAnalysisEvidenceReaderDeps {
  const run = { id: 'mi-ar-1', status: 'succeeded', snapshotId: 'mi-es-1', snapshotHash: 'hash-abc' }
  const snapshot = snapshotOf()
  const workLog = {
    detail: (workKey: string) => workKey === 'run:mi-ar-1'
      ? { items: [{ status: 'succeeded', payload: { analysisSummary: summaryOf() } }] }
      : { items: [] }
  }
  return {
    analysisRepository: {
      getRun: (id) => id === 'mi-ar-1' ? run : undefined,
      getSnapshot: (id) => id === 'mi-es-1' ? snapshot : undefined
    },
    workLog,
    ...overrides
  }
}

describe('§9.45.4 统一证据读口', () => {
  it('analysis-run：run→snapshot 校验 hash，取 analysisSummary 出全文与冻结数据（不截断）', async () => {
    const reader = createPostAnalysisEvidenceReader(depsWith())
    const evidence = await reader('analysis-run:mi-ar-1')
    expect(evidence).toMatchObject({
      sourceRef: 'analysis-run:mi-ar-1',
      status: 'ok',
      reason: null,
      publishedAt: '2026-12-26T02:26:00.000Z'
    })
    expect(evidence.content).toContain('实际利率升到 2.86%')
    expect(evidence.content).toContain('10 年期实际利率 2.86%')
    expect(evidence.content).toContain('10 年期实际利率跌回 2.81% 以下')
    expect(evidence.data).toMatchObject({
      kind: 'analysis-run',
      snapshotHash: 'hash-abc',
      asOf: '2026-12-26T02:25:00.000Z',
      dataCutoff: '2026-12-26T02:20:00.000Z',
      missingDomains: ['real-time-inflation'],
      caveats: ['部分读数缺失']
    })
    expect((evidence.data?.evidenceRefs as unknown[])[0]).toMatchObject({ evidenceRefId: 'e1', sourceLabel: 'Treasury' })
    expect((evidence.data?.facts as unknown[])[0]).toMatchObject({ factId: 'f1', value: '2.86%' })
    expect(evidence.data?.conclusion).toMatchObject({ summary: '实际利率升到 2.86%，对 BTC 偏空' })
    expect(evidence.data?.nextCatalysts).toBeTruthy()
    expect(evidence.data?.invalidation).toBeTruthy()
  })

  it('analysis-run 读数单位只拼一次：值自带单位不再追加，值不带单位才补上', async () => {
    const facts = [
      { factId: 'f1', subjectLabel: '10 年期实际利率', metric: 'realYield', value: '2.86%', unit: '%', observedAt: '2026-12-26T02:20:00.000Z' },
      { factId: 'f2', subjectLabel: '新增非农', metric: 'payrolls', value: '12.3', unit: '万', observedAt: '2026-12-26T02:20:00.000Z' },
      { factId: 'f3', subjectLabel: '无单位读数', metric: 'count', value: '48,801', observedAt: '2026-12-26T02:20:00.000Z' }
    ]
    const reader = createPostAnalysisEvidenceReader({
      ...depsWith(),
      analysisRepository: {
        getRun: () => ({ id: 'mi-ar-1', status: 'succeeded', snapshotId: 'mi-es-1', snapshotHash: 'hash-abc' }),
        getSnapshot: () => snapshotOf({ facts })
      }
    })
    const evidence = await reader('analysis-run:mi-ar-1')
    expect(evidence.content).toContain('2.86%')
    expect(evidence.content).not.toContain('2.86%%')
    expect(evidence.content).toContain('12.3万')
    expect(evidence.content).toContain('48,801')
    expect(evidence.content).not.toContain('48,801undefined')
  })

  it('analysis-run 真形状：戌狗/酉鸡工作记录键 trigger:…，结论走 analysisRepository.getSummaryForRun(runId)', async () => {
    const getSummaryForRun = vi.fn((runId: string) => runId === 'mi-ar-1' ? summaryOf() : undefined)
    const reader = createPostAnalysisEvidenceReader({
      analysisRepository: {
        getRun: () => ({ id: 'mi-ar-1', status: 'succeeded', snapshotId: 'mi-es-1', snapshotHash: 'hash-abc' }),
        getSnapshot: () => snapshotOf(),
        getSummaryForRun
      },
      workLog: {
        detail: (workKey) => ({
          items: workKey === 'trigger:mi-ledger-mi-ar-1'
            ? [{ workKey, detailRef: { runId: 'mi-ar-1' }, payload: { summary: '运行摘要，不是结论' } }]
            : []
        })
      }
    })
    const evidence = await reader('analysis-run:mi-ar-1')
    expect(getSummaryForRun).toHaveBeenCalledWith('mi-ar-1')
    expect(evidence).toMatchObject({ status: 'ok', reason: null })
    expect(evidence.content).toContain('实际利率升到 2.86%')
    expect(evidence.data?.conclusion).toMatchObject({ summary: '实际利率升到 2.86%，对 BTC 偏空' })
  })

  it('analysis-run 结论读不到：getSummaryForRun 无结果且 run: 工作记录也没有 → unavailable/archive-unavailable', async () => {
    const getSummaryForRun = vi.fn(() => undefined)
    const reader = createPostAnalysisEvidenceReader({
      analysisRepository: {
        getRun: () => ({ id: 'mi-ar-1', status: 'succeeded', snapshotId: 'mi-es-1', snapshotHash: 'hash-abc' }),
        getSnapshot: () => snapshotOf(),
        getSummaryForRun
      },
      workLog: { detail: () => ({ items: [] }) }
    })
    const evidence = await reader('analysis-run:mi-ar-1')
    expect(getSummaryForRun).toHaveBeenCalledTimes(1)
    expect(evidence).toMatchObject({ status: 'unavailable', reason: 'archive-unavailable', content: null, data: null })
  })

  it('analysis-run 失败态：run 缺失/未成功、snapshot 缺失、指纹不一致、结论归档读不到', async () => {
    const cases: Array<[string, PostAnalysisEvidenceReaderDeps, string, string]> = [
      ['missing', { ...depsWith(), analysisRepository: { getRun: () => undefined, getSnapshot: () => undefined } }, 'unavailable', 'not-found'],
      ['not-succeeded', { ...depsWith(), analysisRepository: { getRun: () => ({ id: 'mi-ar-1', status: 'failed', snapshotId: 'mi-es-1', snapshotHash: 'hash-abc' }), getSnapshot: () => snapshotOf() } }, 'unavailable', 'not-found'],
      ['snapshot-missing', { ...depsWith(), analysisRepository: { getRun: () => ({ id: 'mi-ar-1', status: 'succeeded', snapshotId: 'mi-es-1', snapshotHash: 'hash-abc' }), getSnapshot: () => undefined } }, 'unavailable', 'snapshot-missing'],
      ['hash-mismatch', { ...depsWith(), analysisRepository: { getRun: () => ({ id: 'mi-ar-1', status: 'succeeded', snapshotId: 'mi-es-1', snapshotHash: 'hash-abc' }), getSnapshot: () => snapshotOf({ snapshotHash: 'hash-other' }) } }, 'failed', 'snapshot-hash-mismatch'],
      ['summary-missing', { ...depsWith(), workLog: { detail: () => ({ items: [] }) } }, 'unavailable', 'archive-unavailable']
    ]
    for (const [name, deps, status, reason] of cases) {
      const evidence = await createPostAnalysisEvidenceReader(deps)('analysis-run:mi-ar-1')
      expect(evidence, name).toMatchObject({ status, reason, content: null, data: null })
    }
  })

  it('calendar-interpretation / calendar-broadcast 走 event-watch 公开读口；未接线给 archive-unavailable；形状坏 invalid-shape', async () => {
    const eventWatch = vi.fn<() => PostAnalysisEvidenceEventWatchPort>(() => ({
      readCalendarInterpretationEvidence: async ({ eventKey, dataKey, locale }) => eventKey === 'missing'
        ? { sourceRef: 'ignored', status: 'unavailable', reason: 'not-found', title: null, publishedAt: null, fetchedAt: 'ignored', content: null, data: null }
        : {
            sourceRef: 'ignored', status: 'ok', reason: null, title: null, fetchedAt: 'ignored', content: '解读正文', publishedAt: '2026-12-18T15:29:00.000Z',
            data: { eventKey, dataKey, locale, snapshotHash: 'h' }
          },
      readCalendarBroadcastEvidence: async ({ eventKey, scheduledAt }) => ({
        sourceRef: 'ignored', status: 'ok', reason: null, title: null, fetchedAt: 'ignored', content: '播报素材', publishedAt: scheduledAt,
        data: { eventKey, scheduledAt }
      })
    }))
    const reader = createPostAnalysisEvidenceReader({ eventWatch })
    await expect(reader('calendar-interpretation:evt-1:cpi:zh-CN')).resolves.toMatchObject({
      sourceRef: 'calendar-interpretation:evt-1:cpi:zh-CN', status: 'ok', content: '解读正文',
      data: { eventKey: 'evt-1', dataKey: 'cpi', locale: 'zh-CN' }
    })
    await expect(reader('calendar-broadcast:evt-1:2026-12-26T13:30:00.000Z')).resolves.toMatchObject({
      status: 'ok', content: '播报素材', data: { eventKey: 'evt-1', scheduledAt: '2026-12-26T13:30:00.000Z' }
    })
    await expect(reader('calendar-interpretation:evt-1:cpi:en-US')).resolves.toMatchObject({ status: 'failed', reason: 'invalid-shape' })
    await expect(reader('calendar-interpretation:missing:cpi:zh-CN')).resolves.toMatchObject({ status: 'unavailable', reason: 'not-found', content: null })
    await expect(createPostAnalysisEvidenceReader({})('calendar-broadcast:evt-1:2026-12-26T13:30:00.000Z'))
      .resolves.toMatchObject({ status: 'unavailable', reason: 'archive-unavailable' })
  })

  it('event-watch 返回 failed/snapshot-hash-mismatch 原样保留固定 reason', async () => {
    const reader = createPostAnalysisEvidenceReader({
      eventWatch: () => ({
        readCalendarInterpretationEvidence: () => ({
          sourceRef: 'x', status: 'failed', reason: 'snapshot-hash-mismatch', title: null, publishedAt: null, fetchedAt: 'ignored', content: null, data: null
        })
      })
    })
    await expect(reader('calendar-interpretation:evt-1:cpi:zh-CN')).resolves.toMatchObject({
      status: 'failed', reason: 'snapshot-hash-mismatch', content: null, data: null
    })
  })
})
