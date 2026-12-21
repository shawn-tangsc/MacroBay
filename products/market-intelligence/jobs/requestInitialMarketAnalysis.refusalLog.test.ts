import { afterEach, describe, expect, it, vi } from 'vitest'

import { MARKET_ANALYSIS_ERROR_CODES, type EventGroup } from '@capabilities/briefing/browser'
import type { IntelligenceItem } from '@capabilities/intelligence'
import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import type { AnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/requestInitialMarketAnalysis'
import { createGroupCorrectionRequestForProduct, createInitialAnalysisRequestForProduct } from '@platform/desktop/main/analysisRunCapabilityWiring'
import { marketAnalysisInitialRequestIdentity } from '../contracts/analysisRunRequestIdentity'
import { resolveTriggerKey } from '../analysis-runtime/analysisTriggerSourcePolicy'

const createGroupCorrectionRequest = (deps: Record<string, unknown>) =>
  createGroupCorrectionRequestForProduct(deps as never, marketAnalysisInitialRequestIdentity)
const createInitialMarketAnalysisRequest = (deps: Record<string, unknown>) =>
  createInitialAnalysisRequestForProduct(deps as never, { identity: marketAnalysisInitialRequestIdentity, resolveTriggerKey })

/**
 * 拒绝事实必须落进**产品日志**（`app.log`），不是 stdout。
 *
 * 2026-12-07 现场：读者点「立即分析」失败，界面写着「具体原因已记进诊断日志」，而整份 app.log 里
 * `MI_ANALYSIS_REQUEST_REFUSED` 一条都没有——`console.log` 只落在跑 dev 的那个终端里。
 *
 * 所以这条用例断的是**日志里的字段**（marker + 原始 errorCode + triggerKey + moduleId），
 * 不是「调用了日志」：只说调用过，下一个把字段丢掉的人不会被抓到。
 */
const asOf = '2026-12-07T02:06:14.000Z'

const group: EventGroup = {
  id: 'mi-eg-rat', schemaVersion: 1, status: 'open', groupType: 'funding', mergeKey: 'signal|market-state|2026-12-07',
  firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: asOf, eventRefs: [], triggerCount: 0,
  reviewCount: 0, currentSummaryId: null, supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
}

const item: IntelligenceItem = {
  itemId: 'item-original', primaryRawRecordId: 'raw-1', canonicalDedupeKey: 'dedupe-1', sourceId: 'source-1',
  eventType: 'news', title: '市场消息', sourceCategory: 'news', sourceTrust: 'high', detectedAt: asOf,
  publishedAt: asOf, timelineStatus: 'evaluated', normalizerVersion: 'v1',
  processingLabelsJson: JSON.stringify({ relevanceOutcome: 'full-intelligence', sentimentEligible: true })
}

/** 冻结作业终结在 failed，`lastError` 是**运行内**的码（正是 2026-12-07 那一种）。 */
const failingFreezeRuntime = (lastError: string) => ({
  listRuns: () => [],
  enqueueDefinition: async () => ({ id: 'job-1' }),
  waitForRunTerminal: async () => ({ state: 'terminal' as const, run: { status: 'failed' as const, lastError } })
})

const repositoryFor = () => ({
  getEventGroup: () => group,
  listEventGroups: () => [group],
  listRuns: () => [],
  appendEventGroup: () => undefined
})

afterEach(() => { vi.restoreAllMocks(); resetAnalysisDiagnosticLog() })

describe('拒绝事实写进产品日志', () => {
  const correctionRequest = (log?: AnalysisDiagnosticLog, lastError: string = MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema) =>
    createGroupCorrectionRequest({
      repository: repositoryFor() as never,
      jobRuntime: failingFreezeRuntime(lastError) as never,
      now: () => asOf,
      isEnabled: async () => true,
      ...(log === undefined ? {} : { log })
    })

  it('writes MI_ANALYSIS_REQUEST_REFUSED with the original error code and the selected module', async () => {
    const log = vi.fn<AnalysisDiagnosticLog>()
    await expect(correctionRequest(log)(group.id, 'manual.refresh', 'market-state')).rejects.toThrow('analysis-run-rejected')

    expect(log).toHaveBeenCalledTimes(1)
    const [level, event, fields] = log.mock.calls[0]!
    expect(level).toBe('warn')
    expect(event).toBe('MI_ANALYSIS_REQUEST_REFUSED')
    // 原始运行码 + 哪一次点击：没有这三样，日志只能说「某次拒绝」。
    expect(fields).toMatchObject({
      marker: 'MI_ANALYSIS_REQUEST_REFUSED',
      reason: 'run-rejected',
      errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema,
      triggerKey: 'manual.refresh',
      eventGroupId: group.id,
      moduleId: 'market-state'
    })
  })

  it('keeps the request-level code unchanged: the renderer still sees analysis-run-rejected', async () => {
    const log = vi.fn<AnalysisDiagnosticLog>()
    // 抛给渲染层的仍是请求级码（那条约定不变）；原码只在日志里。
    await expect(correctionRequest(log)(group.id, 'manual.refresh')).rejects.toThrow('analysis-run-rejected')
    expect(String(log.mock.calls[0]![2]!.errorCode)).toBe(MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema)
  })

  it('uses the log registered at assembly time, so production needs no per-call wiring', async () => {
    // 生产装配只登记一次（`intelligenceModuleRuntimes`），拒绝路径现读——这条钉住那条路：
    // 调用方**不传** log，只靠登记点，日志仍要落到产品日志而不是 stdout。
    const log = vi.fn<AnalysisDiagnosticLog>()
    const printed = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    setAnalysisDiagnosticLog(log)
    await expect(correctionRequest()(group.id, 'manual.refresh', 'market-state')).rejects.toThrow('analysis-run-rejected')
    expect(printed).not.toHaveBeenCalled()
    expect(String(log.mock.calls[0]?.[1])).toBe('MI_ANALYSIS_REQUEST_REFUSED')
    expect(log.mock.calls[0]?.[2]).toMatchObject({ moduleId: 'market-state', errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema })
  })

  it('falls back to stdout only when no product log is wired', async () => {
    // headless / 窄测试没有产品日志：不许静默丢，退回流。
    const printed = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    await expect(correctionRequest(undefined)(group.id, 'manual.refresh', 'market-state')).rejects.toThrow('analysis-run-rejected')
    const line = String(printed.mock.calls[0]?.[0] ?? '')
    expect(line).toContain('MI_ANALYSIS_REQUEST_REFUSED')
    expect(line).toContain(MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema)
  })

  it('logs an unmapped enqueue failure under its own marker, with the same context', async () => {
    const log = vi.fn<AnalysisDiagnosticLog>()
    // 表外的码原样带出去（截断），但日志里要能查到它是表外的那一个。
    await expect(correctionRequest(log, 'freeze-slot-busy')(group.id, 'manual.refresh', 'market-state'))
      .rejects.toThrow('freeze-slot-busy')
    expect(log.mock.calls[0]![1]).toBe('MI_ANALYSIS_ENQUEUE_UNMAPPED')
    expect(log.mock.calls[0]![2]).toMatchObject({ errorCode: 'freeze-slot-busy', triggerKey: 'manual.refresh', moduleId: 'market-state' })
  })
})

describe('条目入口也走同一条日志', () => {
  it('writes the refusal through the injected logger, not stdout', async () => {
    // 这条只验**接线**：条目入口把自己拿到的 log 交给拒绝路径。判据是「产品日志收到了、
    // stdout 没收到」——只断言前者的话，把接线写反（仍旧 console.log）不会被抓到。
    const log = vi.fn<AnalysisDiagnosticLog>()
    const printed = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const request = createInitialMarketAnalysisRequest({
      repository: repositoryFor() as never,
      jobRuntime: failingFreezeRuntime(MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema) as never,
      listItems: () => [item],
      createGroup: () => group,
      now: () => asOf,
      isEnabled: async () => true,
      log
    })
    await expect(request(undefined, undefined, 'refresh', 'manual', { moduleId: 'market-state' }))
      .rejects.toThrow('analysis-run-rejected')
    expect(log).toHaveBeenCalled()
    expect(String(log.mock.calls[0]![1])).toBe('MI_ANALYSIS_REQUEST_REFUSED')
    expect(printed).not.toHaveBeenCalled()
  })
})
