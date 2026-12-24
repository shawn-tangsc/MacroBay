import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { analysisOutputValidationPolicy } from '@capabilities/shared-contracts'
import { isMarketReactionFact, marketReactionFactCoverageIncomplete } from '@capabilities/market-watch'
import { seedConclusionWorkLogRow } from '@platform/agent-hall/store/workLogTestSeed'
import { marketAnalysisDirectionCopy } from '@platform/ai/analysis-run/prompt/directionCopy'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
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

import { fearGreedWorkLogRunContentProvider } from './fearGreedWorkLogContentOfRun'
import { configureSentimentRuntime } from './fearGreedSnapshot'
import { sentimentAnalysisHookContributions } from './hooks'

/**
 * S2 切前独立对拍（§4.1.15）：走平台 `createHooksAnalysisRunDriver`，只读
 * `__fixtures__/golden/` 里切前实跑落盘的夹具，不手写期望值：
 * - messages：driver 渲染的 system+user 与切前 golden 逐字节相等；
 * - validateOutput：driver 校验的接受/拒绝与各字段逐项相等（按平台信封归一期望形状）；
 * - snapshot：经注册表解析到的 `hooks.buildSnapshot` 与 golden 快照字段/哈希相等；
 * - records：用平台 `recordBuilders` + 能力运行内容 provider 复现 golden 的
 *   committed（summary/predictions/timeline）与 workRecord.workLogContent；push 与
 *   recordDragonHallEntry 殿指针归产品/宏研究能力，保留在 golden.test.ts 的基线断言里。
 */
const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

type GoldenInput = Readonly<{
  run: Readonly<Record<string, unknown>>
  proseLanguage: 'zh-CN' | 'en-US'
  timeZone: string
  profile: Readonly<{ id: string; text: string }>
  vocabulary: Readonly<Record<string, unknown>>
  snapshotReads: Readonly<{
    fearGreed: unknown
    sentimentOptionsCard: unknown
    crossAsset: unknown
    funding: Readonly<{ fundingRate: unknown; openInterest: unknown; hasFuturesCrowding: boolean }>
    capital: unknown
    sourceHealth: unknown
  }>
  rawOutputs: readonly Readonly<{ name: string; raw: string }>[]
}>
type GoldenSnapshot = Readonly<Record<string, unknown>> & {
  id: string
  snapshotHash: string
  profileId: string
  asOf: string
  dataCutoff: string
  facts: readonly unknown[]
  missingDomains: readonly string[]
  caveats: readonly string[]
  evidenceRefs: readonly unknown[]
}
type GoldenVerdict = Readonly<{
  ok: boolean
  value?: unknown
  redactions?: readonly unknown[]
  notApplicable?: readonly unknown[]
  errorCode?: string
  rule?: string
  detail?: string
}>
type GoldenRecords = Readonly<{
  committed: Readonly<Record<string, unknown>>
  workRecord: Readonly<{ workLogContent: Readonly<Record<string, unknown>> }>
}>

const input = read<GoldenInput>('run.json')
const snapshot = read<GoldenSnapshot>('snapshot.json')
const messagesGolden = read<readonly Readonly<{ role: string; content: string }>[]>('messages.json')
const validateGolden = read<Readonly<{ cases: readonly Readonly<{ name: string; raw: string; verdict: GoldenVerdict }>[] }>>('validateOutput.json')
const recordsGolden = read<GoldenRecords>('records.json')

const run = input.run
const asOf = String(run.queuedAt)

/** 与产品 marketAnalysisLine.marketRecordPolicy 同值的写库策略（仅测试装配用，不进能力生产代码）。 */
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

/** 产品切前 `marketAnalysisLine.validate` 的 verdict 形状 → 平台 driver 的能力校验信封。 */
function driverVerdictOf(verdict: GoldenVerdict): Record<string, unknown> {
  if (verdict.ok) {
    return {
      ok: true,
      output: verdict.value,
      ...(verdict.redactions !== undefined && verdict.redactions.length > 0 ? { redactions: verdict.redactions } : {}),
      ...(verdict.notApplicable !== undefined && verdict.notApplicable.length > 0 ? { notApplicable: verdict.notApplicable } : {})
    }
  }
  return {
    ok: false,
    errorCode: verdict.errorCode,
    detailCode: verdict.detail ?? verdict.rule ?? verdict.errorCode,
    ...(verdict.rule === undefined ? {} : { rule: verdict.rule }),
    ...(verdict.detail === undefined ? {} : { detail: verdict.detail })
  }
}

function runtimeOf(reads: GoldenInput['snapshotReads']) {
  const queryFearGreedSnapshot = async () => reads.fearGreed as never
  const querySentimentOptionsCard = async () => reads.sentimentOptionsCard as never
  const queryCrossAssetSnapshot = async () => (reads.crossAsset === null ? undefined : reads.crossAsset as never)
  const funding = {
    queryFundingRateHistory: async () => reads.funding.fundingRate as never,
    queryOpenInterestHistory: async () => reads.funding.openInterest as never,
    hasFuturesCrowding: () => reads.funding.hasFuturesCrowding
  }
  const queryCapitalConditionsSnapshot = async () => reads.capital as never
  return {
    now: () => asOf,
    idFactory: () => snapshot.id,
    readPorts: {
      get: <T = unknown>(id: string): T | undefined => {
        if (id === 'sentiment') return { queryFearGreedSnapshot, querySentimentOptionsCard } as T
        if (id === 'market-watch') return { queryCrossAssetSnapshot } as T
        if (id === 'derivatives') return { funding } as T
        if (id === 'funds-ledger') return { queryCapitalConditionsSnapshot } as T
        if (id === 'intelligence' && reads.sourceHealth !== null) {
          return { getSourceHealth: async () => reads.sourceHealth } as T
        }
        return undefined
      }
    }
  }
}

function createDriver() {
  const registry = createAnalysisHookRegistry()
  for (const hook of assembleAnalysisCapabilityHooks(sentimentAnalysisHookContributions)) registry.register(hook)
  const driver = createHooksAnalysisRunDriver(registry, {
    now: () => asOf,
    timeZone: () => input.timeZone,
    getLanguage: async () => input.proseLanguage,
    resolveModelGate: async () => ({ state: 'proceed', model: null }),
    freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
    prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
    snapshotOf: () => snapshot as never,
    promptInputOf: ({ spec }) => {
      const facts = (snapshot.facts ?? []) as readonly Record<string, unknown>[]
      const caveats = snapshot.caveats ?? []
      const policyFacts = facts.filter(fact => fact.sourceId === 'policy-path-market')
      const profileText = spec.sections.find(section => section.id === 'guide')?.text ?? input.profile.text
      return {
        snapshot: snapshot as never,
        language: input.proseLanguage,
        vocabulary: input.vocabulary as never,
        outputPolicy: { ...analysisOutputValidationPolicy, ...marketAnalysisDirectionCopy },
        outputSchemaOptions: {
          assetPlaceholder: 'BTC 或 ETH',
          eventKeyDescription: '<可选：输入里那条日历事实的 calendarEventKey 原文；不指向具体某一场就删掉这个键>'
        },
        profileLabels: { triggerMacro: '宏观', triggerSentiment: '舆情', holdings: '持仓', funding: '费率' },
        ruleConditions: {
          positioning: facts.some(fact => fact.metric === 'positioning-state'),
          divergence: facts.some(fact => String(fact.metric).startsWith('divergence-')),
          readerEntered: caveats.includes('reader-entered-value'),
          newsSentiment: facts.some(fact => fact.metric === 'news-sentiment'),
          policy: policyFacts.length > 0,
          policyUnavailable: caveats.includes('policy-path-unavailable') && policyFacts.length === 0,
          significance: false
        },
        callbacks: {
          isMarketReactionFact: (fact: Readonly<{ metric: string; freshness?: string }>) =>
            isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness ?? '' }),
          marketReactionFactCoverageIncomplete: (fact: Readonly<{ comparability?: string }>) =>
            marketReactionFactCoverageIncomplete({ comparability: fact.comparability ?? '' }),
          calendarEventKeyOfEvidenceRef: () => null
        },
        extras: { profile: { id: input.profile.id, text: profileText } }
      }
    },
    validationResultOf: ({ verdict }) => verdict,
    isRepairable: () => false,
    isContentRule: () => false,
    repairMessages: () => [],
    finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
    persist: async () => undefined
  })
  return { registry, driver }
}

/** 切前 golden 的 records：committed 用平台 recordBuilders 复现，workLogContent 用能力 provider 复现。 */
function recordsFromHooks(validatedOutput: unknown): Readonly<Record<string, unknown>> {
  const now = String((recordsGolden.committed as { summary: { createdAt: string } }).summary.createdAt)
  let sequence = 0
  const idFactory = () => `golden-${++sequence}`
  const summary = buildAnalysisSummary(
    run as never, validatedOutput as never, 1, now, idFactory, RECORD_POLICY, input.proseLanguage
  )
  const predictions = buildPredictionRecords(summary as never, validatedOutput as never, now, idFactory, RECORD_POLICY)
  const timeline = buildPublishedTimeline(run as never, summary as never, idFactory, RECORD_POLICY)
  const committed = { runId: run.id, summary, predictions, timeline }

  const database = new DatabaseSync(':memory:')
  database.exec('create table mi_analysis_runs (id text, module_id text, snapshot_id text)')
  database.exec('create table mi_analysis_snapshots (id text, facts_json text)')
  database.prepare('insert into mi_analysis_runs (id, module_id, snapshot_id) values (?, ?, ?)').run(
    String(run.id), 'fear-greed', String(run.snapshotId)
  )
  // 读数只在本次运行快照里（真库形状）；摘要里没有 facts。
  database.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)').run(
    String(run.snapshotId), JSON.stringify(snapshot.facts)
  )
  seedConclusionWorkLogRow(database, {
    runId: String(run.id),
    summary: summary as Record<string, unknown>
  })
  const workLogContent = fearGreedWorkLogRunContentProvider({
    database,
    runId: String(run.id),
    status: 'succeeded',
    triggerKey: String(run.triggerKey),
    queuedAt: String(run.queuedAt)
  })
  database.close()
  return { committed, workRecord: { workLogContent } }
}

afterEach(() => configureSentimentRuntime(undefined))

describe('S2 sentiment hooks 驱动 cut-before 独立对拍（createHooksAnalysisRunDriver）', () => {
  it('四项全等：messages 逐字节、validateOutput 逐项、snapshot 字段/哈希、records 可复现部分', async () => {
    const { registry, driver } = createDriver()
    const golden: AnalysisGoldenFixture = {
      identity: { capabilityId: 'sentiment', analysisKind: 'market', analysisId: 'fear-greed' },
      input: { run, snapshot, proseLanguage: input.proseLanguage },
      expected: {
        messages: messagesGolden,
        validateOutput: validateGolden.cases.map(item => ({
          name: item.name,
          raw: item.raw,
          verdict: driverVerdictOf(item.verdict)
        })),
        snapshot: { id: snapshot.id, snapshotHash: snapshot.snapshotHash, fields: snapshot },
        persistence: {
          committed: recordsGolden.committed,
          workRecord: { workLogContent: recordsGolden.workRecord.workLogContent }
        }
      }
    }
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
        configureSentimentRuntime(runtimeOf(input.snapshotReads) as never)
        const resolved = registry.resolve({
          triggerKey: String(run.triggerKey),
          moduleId: run.moduleId as never,
          triggerEventKey: run.triggerEventKey as never,
          analysisKind: run.analysisKind as never
        })
        if (resolved === undefined) throw new Error('analysis-hooks-not-found')
        const actual = await resolved.hooks.buildSnapshot({
          run: run as never,
          now: asOf,
          timeZone: input.timeZone
        })
        return { id: actual.id, snapshotHash: actual.snapshotHash, fields: actual }
      },
      persistence: async () => {
        const accepted = validateGolden.cases.find(item => item.name === 'valid')
        if (accepted === undefined) throw new Error('golden-accepted-output-missing')
        const verdict = await driver.validateOutput({
          run: run as never,
          frozen: {} as never,
          context: {} as never,
          raw: accepted.raw,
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
  })

  it('snapshot 哈希走平台口径，与 golden 的哈希一致', () => {
    expect(buildAnalysisSnapshotHash({
      profileId: snapshot.profileId,
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff,
      facts: snapshot.facts as never,
      missingDomains: snapshot.missingDomains as never,
      caveats: snapshot.caveats as never,
      evidenceRefs: snapshot.evidenceRefs as never
    })).toBe(snapshot.snapshotHash)
  })
})
