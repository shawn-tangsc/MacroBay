import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { analysisOutputValidationPolicy } from '@capabilities/shared-contracts'
import { isMarketReactionFact, marketReactionFactCoverageIncomplete } from '@capabilities/market-watch'
import {
  createAnalysisHookRegistry,
  assembleAnalysisCapabilityHooks
} from '@platform/ai/analysis-run/run/hookRegistry'
import { createHooksAnalysisRunDriver } from '@platform/ai/analysis-run/run/hooksAnalysisDriver'
import {
  compareGoldenFixture,
  type AnalysisGoldenFixture
} from '@platform/ai/analysis-run/run/goldenConformance'
import { computeSnapshotChange } from '@platform/ai/analysis-run/freeze/snapshotChange'
import { marketAnalysisDirectionCopy } from '@platform/ai/analysis-run/prompt/directionCopy'
import {
  buildAnalysisSummary,
  buildPredictionRecords,
  buildPublishedTimeline,
  type AnalysisRecordBuilderPolicy
} from '@platform/ai/analysis-run/run/recordBuilders'
import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

import { derivativesAnalysisHookContributions } from './hooks'
import { configureDerivativesRuntime, type DerivativesRuntimePorts } from './positioningSnapshot'
import { derivativesWorkLogRunContentProvider } from '../store/analysisWorkLogContentOfRun'

/** buildSnapshot 的读入夹具：与 capability `positioningSnapshot.test.ts` 同一组投影输入。 */
const snapshotRuntimeData = JSON.parse(readFileSync(
  join(process.cwd(), 'capabilities/derivatives/analysis/__fixtures__/positioningSnapshotRuntime.json'),
  'utf8'
)) as Readonly<{
  asOf: string
  calendarPage: unknown
  capital: unknown
  divergence: unknown
  crossAssetSnapshots: Readonly<Record<string, unknown>>
  fundingResult: unknown
  openInterestResult: unknown
  crowdingSnapshot: unknown
}>

const GOLDEN_ROOT = join(process.cwd(), 'capabilities/derivatives/analysis/__fixtures__')
const goldenVocabulary = JSON.parse(readFileSync(join(GOLDEN_ROOT, 'goldenVocabulary.json'), 'utf8')) as never

/** 与产品 `marketRuntimeLine` 的写库策略同值（仅测试装配用，不进能力生产代码）。 */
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

/** `macro-calendar:<sourceId>:<eventKey>` → eventKey（与能力侧同一解析；测试里不引别包）。 */
function eventKeyOfEvidenceRef(evidenceRefId: string | null | undefined): string | null {
  if (typeof evidenceRefId !== 'string') return null
  const first = evidenceRefId.indexOf(':')
  if (first < 0) return null
  const rest = evidenceRefId.slice(first + 1)
  const second = rest.indexOf(':')
  if (second < 0) return null
  return rest.slice(second + 1) || null
}

/** 同一份 positioning 档位、两条 canonical 身份（open-interest / funding-rate）各自冻结的切前夹具。 */
function goldenCaseOf(directory: string, analysisId: 'open-interest' | 'funding-rate') {
  const readJson = <T>(name: string): T => JSON.parse(readFileSync(join(GOLDEN_ROOT, directory, name), 'utf8')) as T
  const runJson = readJson<Readonly<{ run: AnalysisRun; proseLanguage?: 'zh-CN' | 'en-US'; profileId?: string }>>('run.json')
  const snapshot = readJson<EvidenceSnapshot>('snapshot.json')
  const messages = readJson<readonly Readonly<{ role: string; content: string }>[]>('messages.json')
  const validateCases = readJson<Readonly<{ cases: readonly Readonly<{ name: string; raw: string; verdict: unknown }>[] }>>('validateOutput.json')
  const records = readJson<Readonly<{
    committed: unknown
    workRecord: Readonly<{ workLogContent: unknown }>
  }>>('records.json')
  const golden: AnalysisGoldenFixture = {
    identity: { capabilityId: 'derivatives', analysisKind: 'market', analysisId },
    input: { run: runJson.run, snapshot, proseLanguage: runJson.proseLanguage },
    expected: {
      messages,
      validateOutput: validateCases.cases,
      snapshot: { id: snapshot.id, snapshotHash: snapshot.snapshotHash, fields: snapshot },
      persistence: {
        committed: records.committed,
        workRecord: { workLogContent: records.workRecord.workLogContent }
      }
    }
  }
  const run = runJson.run
  const asOf = String(run.queuedAt)
  const snapshotWithChange = {
    ...snapshot,
    change: computeSnapshotChange({ current: snapshot })
  }

  function snapshotRuntimePorts(): DerivativesRuntimePorts {
    return {
      now: () => snapshotRuntimeData.asOf,
      readPorts: createCapabilityReadPortLookup([
        { capabilityId: 'event-watch', readPorts: {
          queryMarketCalendarMonth: () => snapshotRuntimeData.calendarPage as never
        } },
        { capabilityId: 'funds-ledger', readPorts: {
          queryCapitalConditionsSnapshot: async () => snapshotRuntimeData.capital as never
        } },
        { capabilityId: 'market-watch', readPorts: {
          queryMarketDivergence: async () => snapshotRuntimeData.divergence as never,
          queryCrossAssetSnapshot: async ({ range }: Readonly<{ range: '1h' | '24h' | '7d' }>) =>
            snapshotRuntimeData.crossAssetSnapshots[range] as never
        } },
        { capabilityId: 'derivatives', readPorts: { funding: {
          queryFundingRateHistory: async () => snapshotRuntimeData.fundingResult as never,
          queryOpenInterestHistory: async () => snapshotRuntimeData.openInterestResult as never,
          hasFuturesCrowding: () => true,
          queryFuturesCrowdingSnapshot: async () => snapshotRuntimeData.crowdingSnapshot as never
        } } }
      ])
    }
  }

  /**
   * records 对拍：用 hooks 校验后的输出走平台 recordBuilders 复现 committed，
   * 再用能力 workLogContent provider 复现 workRecord.workLogContent。
   * push 与殿指针是产品/宏研究装配，仍由产品侧用例覆盖，这里不比。
   */
  function recordsFromHooks(validatedOutput: unknown): Readonly<Record<string, unknown>> {
    const now = asOf
    let sequence = 0
    const idFactory = () => `golden-${++sequence}`
    const summary = buildAnalysisSummary(
      run as never, validatedOutput as never, 1, now, idFactory, RECORD_POLICY, 'zh-CN'
    )
    const predictions = buildPredictionRecords(summary as never, validatedOutput as never, now, idFactory, RECORD_POLICY)
    const timeline = buildPublishedTimeline(run as never, summary as never, idFactory, RECORD_POLICY)
    const database = new DatabaseSync(':memory:')
    database.exec(`
      create table mi_analysis_runs (id text primary key, module_id text, snapshot_id text, trigger_key text);
      create table mi_analysis_snapshots (id text primary key, facts_json text);
      create table mi_analysis_summaries (analysis_run_id text, payload_json text, created_at text);
    `)
    const summaryText = (validatedOutput as { conclusion: { summary: string } }).conclusion.summary
    database.prepare('insert into mi_analysis_runs (id, module_id, snapshot_id, trigger_key) values (?, ?, ?, ?)')
      .run(String(run.id), String(run.moduleId ?? 'open-interest'), snapshot.id, String(run.triggerKey))
    database.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)')
      .run(snapshot.id, JSON.stringify(snapshot.facts))
    database.prepare('insert into mi_analysis_summaries (analysis_run_id, payload_json, created_at) values (?, ?, ?)')
      .run(String(run.id), JSON.stringify({ conclusion: { summary: summaryText } }), now)
    const workLogContent = derivativesWorkLogRunContentProvider({
      database,
      runId: String(run.id),
      status: 'succeeded',
      triggerKey: String(run.triggerKey),
      queuedAt: now
    }) ?? null
    database.close()
    return {
      committed: { runId: run.id, summary, predictions, timeline },
      workRecord: { workLogContent }
    }
  }

  return { golden, run, asOf, snapshot, snapshotWithChange, validateCases, snapshotRuntimePorts, recordsFromHooks }
}

afterEach(() => configureDerivativesRuntime(undefined))

describe('S2 derivatives hooks 驱动 golden 四项对拍', () => {
  const cases = [
    goldenCaseOf('golden', 'open-interest'),
    goldenCaseOf('golden-funding-rate', 'funding-rate')
  ]
  for (const fixture of cases) {
    it(`${fixture.golden.identity.analysisId}：messages 逐字节、validateOutput 逐项、snapshot、records 全等`, async () => {
      const {
        golden, run, asOf, snapshot, snapshotWithChange, validateCases,
        snapshotRuntimePorts, recordsFromHooks
      } = fixture
      const registry = createAnalysisHookRegistry()
      for (const hook of assembleAnalysisCapabilityHooks(derivativesAnalysisHookContributions)) registry.register(hook)
      const driver = createHooksAnalysisRunDriver(registry, {
        now: () => asOf,
        timeZone: () => 'Asia/Shanghai',
        resolveModelGate: async () => ({ state: 'proceed', model: null }),
        freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
        prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
        snapshotOf: () => snapshot,
        promptInputOf: ({ spec }) => {
          const profileText = spec.sections.find(section => section.id === 'guide')?.text
            ?? spec.sections.find(section => section.id === 'profile')?.text
            ?? ''
          return {
            snapshot: snapshotWithChange as never,
            language: 'zh-CN',
            vocabulary: goldenVocabulary,
            outputPolicy: { ...analysisOutputValidationPolicy, ...marketAnalysisDirectionCopy },
            outputSchemaOptions: {
              assetPlaceholder: 'BTC 或 ETH',
              eventKeyDescription: '<可选：输入里那条日历事实的 calendarEventKey 原文；不指向具体某一场就删掉这个键>'
            },
            profileLabels: { triggerMacro: '宏观', triggerSentiment: '舆情', holdings: '持仓', funding: '费率' },
            extras: {
              profile: { id: '06-positioning@1', text: profileText }
            },
            callbacks: {
              isMarketReactionFact: fact => isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness ?? '' }),
              marketReactionFactCoverageIncomplete: fact => marketReactionFactCoverageIncomplete({ comparability: fact.comparability ?? '' }),
              calendarEventKeyOfEvidenceRef: evidenceRefId => evidenceRefId?.startsWith('macro-calendar:') === true
                ? eventKeyOfEvidenceRef(evidenceRefId)
                : null
            }
          }
        },
        validationResultOf: ({ verdict }) => verdict,
        isRepairable: () => false,
        isContentRule: () => false,
        repairMessages: () => [],
        finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
        persist: async () => undefined
      })
      const report = await compareGoldenFixture(golden, {
        messages: async () => driver.buildMessages({
          run,
          frozen: {} as never,
          context: {} as never
        }),
        validateOutput: async raw => driver.validateOutput({
          run,
          frozen: {} as never,
          context: {} as never,
          raw,
          settleContent: false
        }),
        snapshot: async () => {
          configureDerivativesRuntime(snapshotRuntimePorts())
          const resolved = registry.resolve({
            triggerKey: run.triggerKey,
            moduleId: run.moduleId ?? null,
            triggerEventKey: run.triggerEventKey ?? null,
            analysisKind: run.analysisKind
          })
          if (resolved === undefined) throw new Error('analysis-hooks-not-found')
          const actual = await resolved.hooks.buildSnapshot({ run, now: asOf, timeZone: 'Asia/Shanghai' })
          return { id: actual.id, snapshotHash: actual.snapshotHash, fields: actual }
        },
        persistence: async () => {
          const accepted = validateCases.cases.find(item => (item.verdict as { ok?: boolean }).ok === true)
          if (accepted === undefined) throw new Error('golden-accepted-output-missing')
          const verdict = await driver.validateOutput({
            run,
            frozen: {} as never,
            context: {} as never,
            raw: accepted.raw,
            settleContent: false
          })
          if (!verdict.ok) throw new Error('golden-accepted-output-rejected')
          return recordsFromHooks(verdict.output)
        }
      })
      expect(report.messages.userPayloadEqual).toBe(true)
      expect(report.messages.systemEqual).toBe(true)
      expect(report.messages.exact).toBe(true)
      expect(report.validateOutput.every(item => item.equal)).toBe(true)
      expect(report.snapshot).toEqual({ checked: true, equal: true })
      expect(report.persistence).toEqual({ checked: true, equal: true })
    })
  }
})
