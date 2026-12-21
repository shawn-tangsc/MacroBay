import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import {
  analysisOutputValidationPolicy,
  mergeAnalysisModelVocabulary
} from '@capabilities/shared-contracts'
import { briefingAnalysisVocabulary } from '@capabilities/briefing/browser'
import { sentimentAnalysisVocabulary } from '@capabilities/sentiment/browser'
import { eventWatchAnalysisVocabulary } from '@capabilities/event-watch/browser'
import { fundsLedgerAnalysisVocabulary } from '@capabilities/funds-ledger/browser'
import { derivativesAnalysisVocabulary } from '@capabilities/derivatives/browser'
import { marketWatchAnalysisVocabulary } from '@capabilities/market-watch/browser'
import { intelligenceAnalysisVocabulary } from '@capabilities/intelligence/browser'
import { isMarketReactionFact, marketReactionFactCoverageIncomplete } from '@capabilities/market-watch'
import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID
} from '@capabilities/briefing/browser'
import { marketAnalysisDirectionCopy } from '@platform/ai/analysis-run/prompt/directionCopy'
import type { AnalysisPromptSpec } from '@platform/ai/analysis-run/contracts/hooks'
import {
  compareGoldenFixture,
  type AnalysisGoldenFixture
} from '@platform/ai/analysis-run/run/goldenConformance'
import {
  buildAnalysisSummary,
  buildPredictionRecords,
  buildPublishedTimeline,
  type AnalysisRecordBuilderPolicy
} from '@platform/ai/analysis-run/run/recordBuilders'
import { assembleAnalysisCapabilityHooks, createAnalysisHookRegistry } from '@platform/ai/analysis-run/run/hookRegistry'
import { createHooksAnalysisRunDriver } from '@platform/ai/analysis-run/run/hooksAnalysisDriver'

import { macroResearchAnalysisHookContributions } from './hooks'
import { macroResearchAnalysisVocabulary } from './analysisVocabulary'
import { eventKeyOfEvidenceRef } from '../browser'
import { dragonWorkLogRunContentProvider } from '../store/dragonWorkLogContent'
import { recordDragonHallEntry } from './dragonHallEntry'
import { configureMacroResearchRuntime } from './macroSnapshot'
import { macroSnapshotGoldenRuntime } from './__fixtures__/macroSnapshotRuntimeFixture'
import { macroResearchPlatformPortsOf } from './__fixtures__/macroResearchPlatformPorts'

/**
 * S2 切前独立对拍（§4.1.15）：走平台 `createHooksAnalysisRunDriver`（不是直接调渲染/校验函数），
 * 只读 `__fixtures__/golden/` 里切前产品实跑落盘的夹具，不手写期望值：
 * - `buildMessages`：system + user 与切前 golden 逐字节相等（`compareGoldenFixture`）；
 * - `validateOutput`：三个切前 case 逐项相等；
 * - `buildSnapshot`：经注册表解析的能力 `buildSnapshot` 与 golden `snapshot.json` 字段/哈希相等；
 * - `records`：用平台 `recordBuilders` + 能力 `workLogContent` provider 复现 golden 的
 *   committed（summary/predictions/timeline）与 `workRecord.workLogContent`；能力自有
 *   `buildWorkRecord` / 殿记录与 golden `records.json` 的 workRecord 相等。push 与产品持久化
 *   写库归产品 `marketAnalysisLine.persist`，能力层按 G2 不能 import 产品，保留 golden.test.ts
 *   的基线断言（产品侧全链路临时对拍为全等）。
 *
 * `macro-research` 的 hooks 贡献目前只有 `market/ust-rates` 一个身份；`metric-deviation` 是能力内
 * 独立的 prompt/contract/service（不进 AnalysisRun hooks 注册表，也没有落盘 golden 夹具）。
 */

const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const readGolden = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

const runJson = readGolden<{
  run: Readonly<Record<string, unknown>>
  proseLanguage: 'zh-CN' | 'en-US'
  profileId: string
}>('run.json')
const snapshot = readGolden<Readonly<Record<string, unknown>> & {
  id: string
  snapshotHash: string
  asOf: string
  facts: readonly Readonly<{ sourceId?: string; metric?: string }>[]
  caveats: readonly string[]
}>('snapshot.json')
const preMessages = readGolden<readonly Readonly<{ role: string; content: string }>[]>('messages.json')
const validateFixture = readGolden<{
  validRaw: string
  accepted: { ok: boolean; value: unknown; redactions?: unknown }
  rejectedPercentageRaw: string
  rejectedPercentage: { ok: boolean; errorCode?: string; rule?: string; detail?: string }
  rejectedShapeRaw: string
  rejectedShape: { ok: boolean; errorCode?: string; rule?: string; detail?: string }
}>('validateOutput.json')
const recordsFixture = readGolden<{
  committed: {
    summary: Readonly<Record<string, unknown>> & {
      id: string
      analysisRunId: string
      eventGroupId: string
      version: number
      conclusion: Readonly<Record<string, unknown>> & { summary: string }
    }
    predictions: readonly Readonly<{ id: string; summaryId: string }>[]
    timeline: Readonly<{ summaryRef: string; safeExcerpt: string }>
  }
  push: {
    notice: Readonly<Record<string, unknown>> | null
    request: Readonly<{ rendered: Readonly<Record<string, Readonly<{ body: string }>>> }> | null
    outcome: Readonly<{ state: string }> | null
  }
  workRecord: {
    hallEntries: readonly Readonly<{ entry: Readonly<Record<string, unknown>>; attempt?: number }>[]
    workLogContent: Readonly<{ titleParams?: Readonly<Record<string, unknown>>; payload: Readonly<Record<string, unknown>> }> | null
  }
}>('records.json')

const run = runJson.run
const asOf = String(snapshot.asOf)
const acceptedOutput = validateFixture.accepted.value as Readonly<{ conclusion: Readonly<{ summary: string }> }>

/** 与产品 `marketAnalysisLine.marketRecordPolicy` 同值（仅测试装配用，不进能力生产代码）。 */
const RECORD_POLICY: AnalysisRecordBuilderPolicy = Object.freeze({
  summaryIdPrefix: 'mi-as-',
  predictionIdPrefix: 'mi-pr-',
  timelineIdPrefix: 'mi-tl-',
  summarySchemaVersion: 3,
  predictionSchemaVersion: 1,
  timelineSchemaVersion: 1,
  defaultTimelineTitle: '市场分析已生成',
  horizonMs: Object.freeze({
    '0-15m': 15 * 60_000,
    '15m-2h': 2 * 60 * 60_000,
    '2h-24h': 24 * 60 * 60_000,
    '1d-3d': 3 * 24 * 60 * 60_000
  })
})

const analysisVocabulary = mergeAnalysisModelVocabulary(
  briefingAnalysisVocabulary,
  sentimentAnalysisVocabulary,
  eventWatchAnalysisVocabulary,
  macroResearchAnalysisVocabulary,
  fundsLedgerAnalysisVocabulary,
  derivativesAnalysisVocabulary,
  marketWatchAnalysisVocabulary,
  intelligenceAnalysisVocabulary
)

const validateCases = [
  { name: 'valid', raw: validateFixture.validRaw, verdict: validateFixture.accepted },
  { name: 'rejected-percentage', raw: validateFixture.rejectedPercentageRaw, verdict: validateFixture.rejectedPercentage },
  { name: 'rejected-shape', raw: validateFixture.rejectedShapeRaw, verdict: validateFixture.rejectedShape }
] as const

const golden: AnalysisGoldenFixture = {
  identity: { capabilityId: 'macro-research', analysisKind: 'market', analysisId: 'ust-rates' },
  input: { run, snapshot, proseLanguage: runJson.proseLanguage },
  expected: {
    messages: preMessages,
    validateOutput: validateCases,
    snapshot: { id: snapshot.id, snapshotHash: snapshot.snapshotHash, fields: snapshot },
    persistence: {
      committed: recordsFixture.committed,
      workRecord: { workLogContent: recordsFixture.workRecord.workLogContent }
    }
  }
}

/** 切前 golden 的 records：committed 用平台 recordBuilders 复现，workLogContent 用能力 provider 复现。 */
function recordsFromHooks(validatedOutput: unknown): Readonly<Record<string, unknown>> {
  const now = String(recordsFixture.committed.summary.createdAt ?? asOf)
  let sequence = 0
  const idFactory = () => `golden-${++sequence}`
  const summary = buildAnalysisSummary(
    run as never, validatedOutput as never, 1, now, idFactory, RECORD_POLICY, runJson.proseLanguage
  )
  const predictions = buildPredictionRecords(summary as never, validatedOutput as never, now, idFactory, RECORD_POLICY)
  const timeline = buildPublishedTimeline(run as never, summary as never, idFactory, RECORD_POLICY)
  const committed = { runId: run.id, summary, predictions, timeline }

  const database = new DatabaseSync(':memory:')
  database.exec(`
    create table mi_analysis_runs (id text primary key, module_id text, snapshot_id text, trigger_key text);
    create table mi_analysis_snapshots (id text primary key, facts_json text);
    create table mi_analysis_summaries (analysis_run_id text, payload_json text, created_at text, version integer);
  `)
  database.prepare('insert into mi_analysis_runs (id, module_id, snapshot_id, trigger_key) values (?, ?, ?, ?)')
    .run(String(run.id), String(run.moduleId), String(snapshot.id), String(run.triggerKey))
  database.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)')
    .run(String(snapshot.id), JSON.stringify(snapshot.facts))
  database.prepare('insert into mi_analysis_summaries (analysis_run_id, payload_json, created_at, version) values (?, ?, ?, ?)')
    .run(String(run.id), JSON.stringify({ ...(summary as Readonly<Record<string, unknown>>), facts: snapshot.facts }), now, 1)
  const workLogContent = dragonWorkLogRunContentProvider({
    database,
    runId: String(run.id),
    status: 'succeeded',
    triggerKey: String(run.triggerKey),
    queuedAt: String(run.queuedAt)
  }) ?? null
  database.close()
  return { committed, workRecord: { workLogContent } }
}

function promptInputForGolden(spec: Readonly<{
  sections: readonly Readonly<{ id: string; text: string }>[]
}>) {
  const facts = snapshot.facts ?? []
  const caveats = snapshot.caveats ?? []
  const policyFacts = facts.filter(fact => fact.sourceId === MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID)
  const guideText = spec.sections.find(section => section.id === 'guide')?.text
    ?? spec.sections.find(section => section.id === 'profile')?.text
    ?? ''
  return {
    snapshot,
    language: runJson.proseLanguage,
    vocabulary: analysisVocabulary,
    outputPolicy: { ...analysisOutputValidationPolicy, ...marketAnalysisDirectionCopy },
    outputSchemaOptions: {
      assetPlaceholder: 'BTC 或 ETH',
      eventKeyDescription: '<可选：输入里那条日历事实的 calendarEventKey 原文；不指向具体某一场就删掉这个键>'
    },
    profileLabels: { triggerMacro: '宏观', triggerSentiment: '舆情', holdings: '持仓', funding: '费率' },
    ruleConditions: {
      positioning: facts.some(fact => fact.metric === 'positioning-state'),
      divergence: facts.some(fact => String(fact.metric).startsWith('divergence-')),
      readerEntered: caveats.includes(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue),
      newsSentiment: facts.some(fact => fact.metric === 'news-sentiment'),
      policy: policyFacts.length > 0,
      policyUnavailable: caveats.includes(MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathUnavailable)
        && policyFacts.length === 0,
      significance: false
    },
    callbacks: {
      isMarketReactionFact: (fact: Readonly<{ metric: string; freshness: string }>) =>
        isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness }),
      marketReactionFactCoverageIncomplete: (fact: Readonly<{ comparability: string }>) =>
        marketReactionFactCoverageIncomplete({ comparability: fact.comparability }),
      calendarEventKeyOfEvidenceRef: (evidenceRefId: string | null) =>
        evidenceRefId?.startsWith('macro-calendar:') === true ? eventKeyOfEvidenceRef(evidenceRefId) : null
    },
    extras: {
      profile: { id: runJson.profileId, text: guideText }
    }
  }
}

function createDriver() {
  const registry = createAnalysisHookRegistry()
  for (const hook of assembleAnalysisCapabilityHooks(macroResearchAnalysisHookContributions)) registry.register(hook)
  const driver = createHooksAnalysisRunDriver(registry, {
    now: () => String(run.queuedAt),
    timeZone: () => 'Asia/Shanghai',
    getLanguage: async () => runJson.proseLanguage,
    resolveModelGate: async () => ({ state: 'proceed', model: null }),
    freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
    prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
    snapshotOf: () => snapshot as never,
    promptInputOf: ({ spec }: Readonly<{ spec: AnalysisPromptSpec }>) => promptInputForGolden(spec) as never,
    validationResultOf: ({ verdict }) => verdict as never,
    isRepairable: () => false,
    isContentRule: () => false,
    repairMessages: () => [],
    finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
    persist: async () => undefined
  })
  return { registry, driver }
}

function projectVerdict(verdict: Readonly<Record<string, unknown>>): unknown {
  if (verdict.ok === true) {
    return {
      ok: true,
      value: verdict.output,
      redactions: verdict.redactions ?? []
    }
  }
  return {
    ok: false,
    errorCode: verdict.errorCode,
    ...(verdict.rule === undefined ? {} : { rule: verdict.rule }),
    ...(verdict.detail === undefined ? {} : { detail: verdict.detail })
  }
}

afterEach(() => configureMacroResearchRuntime(undefined))

describe('macro-research S2 切前独立对拍（createHooksAnalysisRunDriver）', () => {
  it('messages 逐字节、validateOutput 逐项、snapshot 字段/哈希全等', async () => {
    const { registry, driver } = createDriver()
    const report = await compareGoldenFixture(golden, {
      messages: async () => driver.buildMessages({ run: run as never, frozen: {} as never, context: {} as never }),
      validateOutput: async (raw) => {
        const verdict = await driver.validateOutput({
          run: run as never,
          frozen: {} as never,
          context: {} as never,
          raw,
          settleContent: false
        }) as unknown as Readonly<Record<string, unknown>>
        return projectVerdict(verdict)
      },
      snapshot: async () => {
        configureMacroResearchRuntime(macroResearchPlatformPortsOf(macroSnapshotGoldenRuntime()))
        const resolved = registry.resolve({
          triggerKey: String(run.triggerKey),
          moduleId: run.moduleId === undefined ? null : String(run.moduleId),
          triggerEventKey: run.triggerEventKey === undefined ? null : String(run.triggerEventKey),
          analysisKind: String(run.analysisKind)
        })
        if (resolved === undefined) throw new Error('analysis-hooks-not-found')
        const actual = await resolved.hooks.buildSnapshot({
          run: run as never,
          now: asOf,
          timeZone: 'Asia/Shanghai'
        })
        return { id: actual.id, snapshotHash: actual.snapshotHash, fields: actual }
      },
      persistence: async () => {
        const verdict = await driver.validateOutput({
          run: run as never,
          frozen: {} as never,
          context: {} as never,
          raw: validateFixture.validRaw,
          settleContent: false
        }) as Readonly<{ ok: boolean; output?: unknown }>
        if (!verdict.ok) throw new Error('golden-accepted-output-rejected')
        return recordsFromHooks(verdict.output)
      }
    })
    expect(report.messages.systemEqual).toBe(true)
    expect(report.messages.userPayloadEqual).toBe(true)
    expect(report.messages.exact).toBe(true)
    expect(report.messages.removedSystemLines).toEqual([])
    expect(report.messages.addedSystemLines).toEqual([])
    expect(report.validateOutput.every(item => item.equal)).toBe(true)
    expect(report.snapshot).toEqual({ checked: true, equal: true })
    expect(report.persistence).toEqual({ checked: true, equal: true })

    const messages = await driver.buildMessages({ run: run as never, frozen: {} as never, context: {} as never })
    expect(JSON.stringify(messages)).toBe(JSON.stringify(preMessages))

    for (const entry of validateCases) {
      const verdict = await driver.validateOutput({
        run: run as never,
        frozen: {} as never,
        context: {} as never,
        raw: entry.raw,
        settleContent: false
      }) as Readonly<Record<string, unknown>>
      const expected = entry.verdict as Readonly<{
        ok: boolean
        value?: unknown
        redactions?: unknown
        errorCode?: string
        rule?: string
        detail?: string
      }>
      if (expected.ok) {
        expect(verdict.ok).toBe(true)
        expect(verdict.output).toEqual(expected.value)
        expect(verdict.redactions ?? []).toEqual(expected.redactions ?? [])
      } else {
        expect(verdict.ok).toBe(false)
        expect(verdict.errorCode).toBe(expected.errorCode)
        expect(verdict.rule).toBe(expected.rule)
        expect(verdict.detail).toBe(expected.detail)
        expect(verdict.detailCode).toBe(expected.detail ?? expected.rule ?? expected.errorCode)
      }
    }
  })

  it('records：能力侧 buildWorkRecord / workLogContent provider / 殿记录与 golden records 相等', () => {
    const { registry } = createDriver()
    const resolved = registry.resolve({
      triggerKey: String(run.triggerKey),
      moduleId: run.moduleId === undefined ? null : String(run.moduleId),
      triggerEventKey: run.triggerEventKey === undefined ? null : String(run.triggerEventKey),
      analysisKind: String(run.analysisKind)
    })
    expect(resolved).toBeDefined()
    const record = resolved!.hooks.buildWorkRecord?.({
      run: run as never,
      now: String(run.queuedAt),
      timeZone: 'Asia/Shanghai',
      snapshot: snapshot as never,
      output: acceptedOutput
    })
    expect(record).toBeDefined()
    expect(record!.titleParams).toEqual(recordsFixture.workRecord.workLogContent?.titleParams)
    expect(record!.payload).toEqual(recordsFixture.workRecord.workLogContent?.payload)

    const database = new DatabaseSync(':memory:')
    database.exec(`
      create table mi_analysis_runs (id text primary key, module_id text, snapshot_id text, trigger_key text);
      create table mi_analysis_snapshots (id text primary key, facts_json text);
      create table mi_analysis_summaries (analysis_run_id text, payload_json text, created_at text, version integer);
    `)
    database.prepare('insert into mi_analysis_runs (id, module_id, snapshot_id, trigger_key) values (?, ?, ?, ?)')
      .run(String(run.id), String(run.moduleId), String(snapshot.id), String(run.triggerKey))
    database.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)')
      .run(String(snapshot.id), JSON.stringify(snapshot.facts))
    database.prepare('insert into mi_analysis_summaries (analysis_run_id, payload_json, created_at, version) values (?, ?, ?, ?)')
      .run(String(run.id), JSON.stringify({ conclusion: { summary: acceptedOutput.conclusion.summary } }), String(run.queuedAt), 1)
    const content = dragonWorkLogRunContentProvider({
      database,
      runId: String(run.id),
      status: 'succeeded',
      triggerKey: String(run.triggerKey),
      queuedAt: String(run.queuedAt)
    })
    expect(content).toEqual(recordsFixture.workRecord.workLogContent)
    database.close()

    const hallEntries: Array<{ entry: unknown; attempt?: number }> = []
    recordDragonHallEntry({
      writer: {
        record: (entry: unknown, attempt?: number) => {
          hallEntries.push({ entry, ...(attempt === undefined ? {} : { attempt }) })
        }
      } as never,
      run: run as never,
      summary: { id: recordsFixture.committed.summary.id }
    })
    expect(hallEntries).toEqual(recordsFixture.workRecord.hallEntries)

    const summary = recordsFixture.committed.summary
    const { id: _summaryId, schemaVersion: _schema, analysisKind: _kind, analysisRunId, eventGroupId, version, proseLanguage: _language, createdAt, ...outputFields } = summary as Readonly<Record<string, unknown>>
    expect(analysisRunId).toBe(run.id)
    expect(eventGroupId).toBe(run.eventGroupId)
    expect(version).toBe(1)
    expect(createdAt).toBe(asOf)
    expect(outputFields).toEqual(acceptedOutput)
    expect(recordsFixture.committed.predictions).toHaveLength(1)
    expect(recordsFixture.committed.predictions[0]?.summaryId).toBe(summary.id)
    expect(recordsFixture.committed.timeline.summaryRef).toBe(summary.id)
    expect(recordsFixture.committed.timeline.safeExcerpt).toBe(summary.conclusion.summary)
    expect(recordsFixture.push.notice).toMatchObject({
      runId: run.id,
      triggerKey: run.triggerKey,
      summary: summary.conclusion.summary
    })
    expect(recordsFixture.push.request?.rendered['zh-CN']?.body).toBe(summary.conclusion.summary)
    expect(recordsFixture.push.outcome?.state).toBe('pushed')
  })
})
