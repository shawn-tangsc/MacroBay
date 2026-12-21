import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it } from 'vitest'

import { analysisOutputValidationPolicy, observation } from '@capabilities/shared-contracts'
import { eventKeyOfEvidenceRef } from '@capabilities/macro-research/browser'
import { recordDragonHallEntry } from '@capabilities/macro-research'
import { marketAnalysisDirectionCopy } from '@platform/ai/analysis-run/prompt/directionCopy'
import { computeSnapshotChange } from '@platform/ai/analysis-run/freeze/snapshotChange'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import {
  compareGoldenFixture,
  type AnalysisGoldenFixture
} from '@platform/ai/analysis-run/run/goldenConformance'
import { assembleAnalysisCapabilityHooks, createAnalysisHookRegistry } from '@platform/ai/analysis-run/run/hookRegistry'
import { createHooksAnalysisRunDriver } from '@platform/ai/analysis-run/run/hooksAnalysisDriver'

import { marketCalendarPublicPolicy, type MarketCalendarPage } from '../contracts/marketCalendarQueryContracts'
import { configureEventWatchRuntime, type EventWatchRuntimePorts } from './calendarSnapshot'
import { eventWatchPlatformPortsOf } from './__fixtures__/eventWatchPlatformPorts'
import { eventWatchAnalysisHookContributions } from './hooks'

/**
 * event-watch S2 切前独立对拍（§4.1.15）：走平台 `createHooksAnalysisRunDriver`，
 * 只读 `__fixtures__/golden/` 已落盘的切前实跑夹具（期望值全部来自文件，不手写）：
 * - `buildMessages`：system + user 与切前 golden 逐字节相等（含 system 段）；
 * - `validateOutput`：四个切前 case 逐项相等；
 * - `buildSnapshot`：经 `AnalysisHookRegistry` 解析的能力 `buildSnapshot` 与 golden `snapshot.json` 字段/哈希相等；
 * - `records`：能力自有 `buildWorkRecord` 与 `recordDragonHallEntry` 产出的 workRecord 与 golden 相等；
 *   committed / push 的全链路写库仍由产品 `marketAnalysisLine.persist` 拥有（能力层按 G2 不能 import 产品），
 *   其切前基线由 `golden.test.ts` 钉住。
 *
 * 词表是同一次切前装配注入的合并词表（`__fixtures__/eventWatchGoldenVocabulary.json`，由产品装配落盘）；
 * 本包按 G7 不能 import 其它能力包的词表片段，所以用例读这份输入夹具，期望值仍只来自 golden。
 */
const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const readGolden = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T
const readFixture = <T>(url: URL): T => JSON.parse(readFileSync(url, 'utf8')) as T

type GoldenMessage = Readonly<{ role: string; content: string }>
type GoldenSnapshot = Readonly<Record<string, unknown>> & Readonly<{
  id: string
  snapshotHash: string
  asOf: string
  eventGroupId: string
  facts: readonly Readonly<Record<string, unknown>>[]
  evidenceRefs: readonly Readonly<Record<string, unknown>>[]
}>
type GoldenRunFixture = Readonly<{
  run: Readonly<Record<string, unknown>>
  proseLanguage: 'zh-CN' | 'en-US'
  profileId: string
  significanceSignals: readonly unknown[]
}>
type GoldenValidateFixture = Readonly<{
  cases: readonly Readonly<{ name: string; raw: string; verdict: Readonly<Record<string, unknown>> }>[]
}>
type GoldenRecords = Readonly<{
  committed: Readonly<{
    runId: string
    summary: Readonly<Record<string, unknown>> & Readonly<{
      id: string
      conclusion: Readonly<{ summary: string }>
    }>
    predictions: readonly Readonly<Record<string, unknown>>[]
    timeline: Readonly<Record<string, unknown>>
  }>
  push: Readonly<{
    notice: Readonly<Record<string, unknown>> | null
    request: Readonly<{
      sourceAgentId?: string
      rendered: Readonly<Record<string, Readonly<{ title: string; body: string }>>>
    }> | null
    outcome: Readonly<{ state: string }> | null
    diagnostics: readonly Readonly<Record<string, unknown>>[]
  }>
  workRecord: Readonly<{
    runLogRow: Readonly<Record<string, unknown>> | null
    hallEntries: readonly Readonly<{ entry: Readonly<Record<string, unknown>>; attempt?: number }>[]
  }>
}>

const snapshot = readGolden<GoldenSnapshot>('snapshot.json')
const runFixture = readGolden<GoldenRunFixture>('run.json')
const messagesFixture = readGolden<readonly GoldenMessage[]>('messages.json')
const validateFixture = readGolden<GoldenValidateFixture>('validateOutput.json')
const recordsFixture = readGolden<GoldenRecords>('records.json')
const indexFixture = readGolden<{ snapshotHash: string }>('index.json')
const vocabulary = readFixture<Readonly<{ vocabulary: Readonly<Record<string, unknown>> }>>(
  new URL('./__fixtures__/eventWatchGoldenVocabulary.json', import.meta.url)
).vocabulary

const run = runFixture.run
const AS_OF = String(run.queuedAt)
/** 运行完成/落库时刻（切前实跑的 now 输入；期望值仍来自 golden records）。 */
const RECORDED_AT = '2026-11-14T00:02:00.000Z'
const snapshotWithChange = {
  ...snapshot,
  change: computeSnapshotChange({ current: snapshot as never })
}

/** 与 `calendarSnapshot.test.ts` 同一组投影输入：产物应与 golden `snapshot.json` 全等。 */
function snapshotRuntime(): EventWatchRuntimePorts {
  const page: MarketCalendarPage = {
    state: 'available',
    month: '2026-11',
    locale: 'zh',
    asOf: AS_OF,
    events: [{
      eventKey: '11111111-2222-3333-4444-555555555555',
      observationKey: 'obs-1',
      eventNameKey: 'US.CPI.NSA.YOY',
      title: '美国核心CPI年率',
      countryCode: 'US',
      eventType: 'economic-indicator',
      importance: 'high',
      scheduledAt: '2026-11-06T13:30:00.000Z',
      consensus: { displayValue: '3.1' },
      providerPrevious: { displayValue: '3.0' },
      providerActual: { displayValue: '3.2' },
      source: 'Narwhal',
      sourceObservedAt: '2026-11-06T13:31:00.000Z',
      coverage: 'observed-unverified'
    }],
    sources: marketCalendarPublicPolicy.kinds.map(eventType => ({
      eventType, status: 'success' as const, sourceObservedAt: '2026-11-01T00:00:00.000Z'
    }))
  } as unknown as MarketCalendarPage
  return {
    now: () => AS_OF,
    idFactory: () => snapshot.id,
    schemaVersion: 3,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
    reads: {
      queryMarketCalendarMonth: () => page,
      getEventGroup: () => ({ eventRefs: [], groupType: 'macro' }),
      listSnapshots: () => [],
      listRuns: () => [],
      listRevisions: () => [],
      projectOtherDomains: ({ observations, caveats }) => {
        observations.capital = observation('unavailable', 'unavailable', 0, 0, ['query-unavailable'])
        observations.sentiment = observation('unavailable', 'unavailable', 0, 0, ['query-unavailable'])
        observations.funding = observation('unavailable', 'unavailable', 0, 0, ['futures-crowding-not-configured'])
        observations['cross-asset'] = observation('not-comparable', 'missing', 0, 0, ['cross-asset-read-failed', 'not-comparable'])
        caveats.add('cross-asset-read-failed')
        caveats.add('futures-crowding-not-configured')
        caveats.add('not-comparable')
      }
    }
  }
}

/** 把平台时代的校验结果收敛到切前 golden 形状（空 redactions 在切前不出现在结果里）。 */
function goldenVerdict(verdict: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  if (verdict.ok !== true) return verdict
  const redactions = verdict.redactions as readonly unknown[] | undefined
  return {
    ok: true,
    output: verdict.output,
    ...(redactions !== undefined && redactions.length > 0 ? { redactions } : {}),
    ...(verdict.notApplicable === undefined ? {} : { notApplicable: verdict.notApplicable })
  }
}

type PromptSpecShape = Readonly<{ sections: readonly Readonly<{ id: string; text: string }>[] }>
type VerdictShape = Readonly<Record<string, unknown>>

function promptInputForGolden(spec: PromptSpecShape) {
  const guide = spec.sections.find(section => section.id === 'guide')?.text
    ?? spec.sections.find(section => section.id === 'profile')?.text
    ?? ''
  return {
    snapshot: snapshotWithChange as never,
    language: runFixture.proseLanguage,
    vocabulary: vocabulary as never,
    outputPolicy: { ...analysisOutputValidationPolicy, ...marketAnalysisDirectionCopy },
    outputSchemaOptions: {
      assetPlaceholder: 'BTC 或 ETH',
      eventKeyDescription: '<可选：输入里那条日历事实的 calendarEventKey 原文；不指向具体某一场就删掉这个键>'
    },
    profileLabels: { triggerMacro: '宏观', triggerSentiment: '舆情', holdings: '持仓', funding: '费率' },
    extras: { profile: { id: runFixture.profileId, text: guide } },
    callbacks: {
      // golden 快照只有宏观日历事实，没有价格收益类事实，两类谓词对所有事实都为 false。
      isMarketReactionFact: () => false,
      marketReactionFactCoverageIncomplete: () => false,
      calendarEventKeyOfEvidenceRef: (evidenceRefId: string | null) =>
        evidenceRefId?.startsWith('macro-calendar:') === true
          ? eventKeyOfEvidenceRef(evidenceRefId)
          : null
    }
  } as never
}

function createHarness() {
  const registry = createAnalysisHookRegistry()
  for (const hook of assembleAnalysisCapabilityHooks(eventWatchAnalysisHookContributions)) registry.register(hook)
  const driver = createHooksAnalysisRunDriver<unknown, unknown, Readonly<{ ok: boolean }>>(registry, {
    now: () => AS_OF,
    timeZone: () => 'Asia/Shanghai',
    getLanguage: async () => runFixture.proseLanguage,
    resolveModelGate: async () => ({ state: 'proceed', model: null }),
    freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
    prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
    snapshotOf: () => snapshot as never,
    promptInputOf: ({ spec }: Readonly<{ spec: PromptSpecShape }>) => promptInputForGolden(spec),
    validationResultOf: ({ verdict }: Readonly<{ verdict: VerdictShape }>) => goldenVerdict(verdict) as never,
    isRepairable: () => false,
    isContentRule: () => false,
    repairMessages: () => [],
    finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
    persist: async () => undefined
  } as never)
  return { registry, driver }
}

function workRecordFromHooks(validatedOutput: unknown): GoldenRecords['workRecord'] {
  const hook = eventWatchAnalysisHookContributions[0]!.base!.buildWorkRecord!({
    run: run as never,
    now: AS_OF,
    timeZone: 'Asia/Shanghai',
    snapshot: snapshot as never,
    output: validatedOutput
  } as never)
  if (hook === undefined) throw new Error('golden-work-record-missing')
  const runLogRow = {
    ...hook,
    startedAt: RECORDED_AT,
    queuedAt: AS_OF,
    alreadyHasStatus: false
  }
  const hallEntries: Array<{ entry: Record<string, unknown>; attempt?: number }> = []
  recordDragonHallEntry({
    writer: {
      record: (entry: unknown, attempt?: number) => {
        hallEntries.push({ entry: entry as Record<string, unknown>, ...(attempt === undefined ? {} : { attempt }) })
      }
    } as never,
    run: run as never,
    summary: { id: recordsFixture.committed.summary.id } as never
  })
  return { runLogRow, hallEntries }
}

afterEach(() => configureEventWatchRuntime(undefined))

describe('event-watch S2 切前独立对拍（createHooksAnalysisRunDriver）', () => {
  it('messages 逐字节、validateOutput 逐项、snapshot 字段/哈希、records workRecord 全等', async () => {
    const golden: AnalysisGoldenFixture = {
      identity: { capabilityId: 'event-watch', analysisKind: 'market', analysisId: 'macro-calendar' },
      input: { run, snapshot, proseLanguage: runFixture.proseLanguage, profileId: runFixture.profileId },
      expected: {
        messages: messagesFixture,
        validateOutput: validateFixture.cases,
        snapshot: { id: snapshot.id, snapshotHash: snapshot.snapshotHash, fields: snapshot },
        persistence: recordsFixture.workRecord
      }
    }
    const { registry, driver } = createHarness()
    const acceptedCase = validateFixture.cases.find(item => item.verdict.ok === true)
    if (acceptedCase === undefined) throw new Error('golden-accepted-output-missing')

    const report = await compareGoldenFixture(golden, {
      messages: async () => driver.buildMessages({ run: run as never, frozen: {} as never, context: {} as never }),
      validateOutput: async raw => driver.validateOutput({
        run: run as never,
        frozen: {} as never,
        context: {} as never,
        raw,
        settleContent: false
      }),
      snapshot: async () => {
        configureEventWatchRuntime(eventWatchPlatformPortsOf(snapshotRuntime()))
        const resolved = registry.resolve({
          triggerKey: String(run.triggerKey),
          moduleId: run.moduleId === undefined ? null : String(run.moduleId),
          triggerEventKey: run.triggerEventKey === undefined ? null : String(run.triggerEventKey),
          analysisKind: String(run.analysisKind)
        })
        if (resolved === undefined) throw new Error('analysis-hooks-not-found')
        const actual = await resolved.hooks.buildSnapshot({
          run: run as never,
          now: AS_OF,
          timeZone: 'Asia/Shanghai'
        })
        return { id: actual.id, snapshotHash: actual.snapshotHash, fields: actual }
      },
      persistence: async () => {
        const validated = await driver.validateOutput({
          run: run as never,
          frozen: {} as never,
          context: {} as never,
          raw: acceptedCase.raw,
          settleContent: false
        }) as Readonly<{ ok: boolean; output?: unknown }>
        if (!validated.ok) throw new Error('golden-accepted-output-rejected')
        return workRecordFromHooks(validated.output)
      }
    })

    expect(report.messages.systemEqual).toBe(true)
    expect(report.messages.userPayloadEqual).toBe(true)
    expect(report.messages.exact).toBe(true)
    expect(report.messages.removedSystemLines).toEqual([])
    expect(report.messages.addedSystemLines).toEqual([])
    expect(report.validateOutput.map(item => item.name)).toEqual(validateFixture.cases.map(item => item.name))
    expect(report.validateOutput.every(item => item.equal)).toBe(true)
    expect(report.snapshot).toEqual({ checked: true, equal: true })
    expect(report.persistence).toEqual({ checked: true, equal: true })

    // 角色 + 内容直接逐字节比较（不被 JSON 结构化相等掩盖空白/换行差异）。
    const messages = await driver.buildMessages({ run: run as never, frozen: {} as never, context: {} as never })
    expect(JSON.stringify(messages)).toBe(JSON.stringify(messagesFixture))

    // 快照哈希与平台口径一致，且等于夹具索引记录的哈希。
    expect(snapshot.snapshotHash).toBe(indexFixture.snapshotHash)
    expect(buildAnalysisSnapshotHash({
      profileId: snapshot.profileId as never,
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff as never,
      facts: snapshot.facts as never,
      missingDomains: snapshot.missingDomains as never,
      caveats: snapshot.caveats as never,
      evidenceRefs: snapshot.evidenceRefs as never
    })).toBe(snapshot.snapshotHash)
  })

  it('records 基线：committed/push 属产品 persist 全链路，能力侧只钉 workRecord 之外的切前不变量', async () => {
    const { driver } = createHarness()
    const acceptedCase = validateFixture.cases.find(item => item.verdict.ok === true)!
    const validated = await driver.validateOutput({
      run: run as never,
      frozen: {} as never,
      context: {} as never,
      raw: acceptedCase.raw,
      settleContent: false
    }) as Readonly<{ ok: boolean; output?: unknown }>
    expect(validated.ok).toBe(true)
    const output = validated.output as Readonly<{
      conclusion: Readonly<{ direction: string; summary: string }>
    }>
    expect(recordsFixture.committed.runId).toBe(String(run.id))
    expect(recordsFixture.committed.summary.conclusion).toEqual(output.conclusion)
    expect(recordsFixture.committed.predictions.length).toBeGreaterThan(0)
    expect(recordsFixture.committed.predictions.every(prediction =>
      prediction.summaryId === recordsFixture.committed.summary.id)).toBe(true)
    expect(recordsFixture.committed.timeline.summaryRef).toBe(recordsFixture.committed.summary.id)
    expect(recordsFixture.push.notice).toMatchObject({
      runId: String(run.id),
      triggerKey: String(run.triggerKey),
      moduleId: String(run.moduleId),
      sourceAgentId: 'zodiac-ox',
      conclusionDirection: output.conclusion.direction,
      summary: output.conclusion.summary
    })
    expect(recordsFixture.push.request?.sourceAgentId).toBe('zodiac-ox')
    expect(recordsFixture.push.request?.rendered['zh-CN']?.body).toBe(output.conclusion.summary)
    expect(recordsFixture.push.outcome?.state).toBe('pushed')
  })
})
