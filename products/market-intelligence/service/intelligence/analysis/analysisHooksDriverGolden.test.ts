import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import {
  configureDerivativesRuntime,
  derivativesAnalysisHookContributions,
  derivativesWorkLogRunContentProvider,
  type DerivativesRuntimePorts
} from '@capabilities/derivatives'
import { recordDragonHallEntry } from '@capabilities/macro-research'
import { eventKeyOfEvidenceRef } from '@capabilities/macro-research/browser'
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
import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'

import { analysisModelVocabulary } from '../analysis-runtime/analysisModelVocabulary'
import { createAnalysisConclusionNotifier } from '../notifications/analysisConclusionNotifier'
import { marketRuntimeLine } from '../analysis-runtime/marketRuntimeLine'
import {
  isMarketReactionFact,
  marketAnalysisValidationPolicy,
  marketReactionFactCoverageIncomplete
} from '../analysis-runtime/analysisConstants'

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

/** 同一份 positioning 档位、两条 canonical 身份（open-interest / funding-rate）各自冻结的切前夹具。 */
function goldenCaseOf(directory: string, analysisId: 'open-interest' | 'funding-rate') {
  const readJson = <T>(name: string): T => JSON.parse(readFileSync(join(GOLDEN_ROOT, directory, name), 'utf8')) as T
  const runJson = readJson<Readonly<{ run: AnalysisRun; proseLanguage?: 'zh-CN' | 'en-US'; profileId?: string }>>('run.json')
  const snapshot = readJson<EvidenceSnapshot>('snapshot.json')
  const messages = readJson<readonly Readonly<{ role: string; content: string }>[]>('messages.json')
  const validateCases = readJson<Readonly<{ cases: readonly Readonly<{ name: string; raw: string; verdict: unknown }>[] }>>('validateOutput.json')
  const records = readJson<Readonly<Record<string, unknown>>>('records.json')
  const golden: AnalysisGoldenFixture = {
    identity: { capabilityId: 'derivatives', analysisKind: 'market', analysisId },
    input: { run: runJson.run, snapshot, proseLanguage: runJson.proseLanguage },
    expected: {
      messages,
      validateOutput: validateCases.cases,
      snapshot: { id: snapshot.id, snapshotHash: snapshot.snapshotHash, fields: snapshot },
      persistence: records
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
      idFactory: () => snapshot.id,
      schemaVersion: 3,
      policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
      reads: {
        queryMarketCalendarMonth: () => snapshotRuntimeData.calendarPage as never,
        queryCapitalConditionsSnapshot: async () => snapshotRuntimeData.capital as never,
        queryMarketDivergence: async () => snapshotRuntimeData.divergence as never,
        queryCrossAssetSnapshot: async ({ range }) => snapshotRuntimeData.crossAssetSnapshots[range] as never,
        funding: {
          queryFundingRateHistory: async () => snapshotRuntimeData.fundingResult as never,
          queryOpenInterestHistory: async () => snapshotRuntimeData.openInterestResult as never,
          hasFuturesCrowding: () => true,
          queryFuturesCrowdingSnapshot: async () => snapshotRuntimeData.crowdingSnapshot as never
        }
      }
    }
  }

  /**
   * records 对拍：用 hooks 校验后的输出走产品仍保留的 persist 路径（S2 切装配后
   * `persist` 端口仍由产品/平台装配注入），连同 capability 的 workLogContent provider，
   * 复现 golden `records.json` 的 committed / push / workRecord。
   */
  async function recordsFromHooks(validatedOutput: unknown): Promise<unknown> {
    const now = asOf
    let sequence = 0
    const idFactory = () => `golden-${++sequence}`
    const commits: unknown[] = []
    const pushOutcomes: unknown[] = []
    const hallEntries: Array<{ entry: unknown; attempt?: number }> = []
    const repository = {
      getEventGroup: () => ({ id: run.eventGroupId, currentSummaryId: null }),
      commitSuccessfulAnalysis: (value: unknown) => { commits.push(value) },
      triggerReasonOf: () => undefined,
      recordPushOutcome: (value: unknown) => { pushOutcomes.push(value) }
    }
    let notice: unknown
    let request: unknown
    const notifier = createAnalysisConclusionNotifier({
      submit: async (value) => {
        request = value
        return { kind: 'accepted' as const, recordId: 'mi-notify-golden-1', levels: [], suppressedLevels: [] }
      },
      now: () => now,
      timeZone: () => 'Asia/Shanghai',
      log: () => {}
    })
    await marketRuntimeLine.persist(run as never, validatedOutput as never, {
      repository: repository as never,
      snapshot: snapshot as never,
      now,
      idFactory,
      proseLanguage: 'zh-CN',
      timeZone: 'Asia/Shanghai',
      recordDragonHall: (input: Readonly<{
        run: Parameters<typeof recordDragonHallEntry>[0]['run']
        summary: Parameters<typeof recordDragonHallEntry>[0]['summary']
      }>) => {
        recordDragonHallEntry({
          writer: {
            record: (entry: unknown, attempt?: number) => {
              hallEntries.push({ entry, ...(attempt === undefined ? {} : { attempt }) })
            }
          },
          run: input.run,
          summary: input.summary
        })
      },
      notifyAnalysisConclusion: async (value: Parameters<ReturnType<typeof createAnalysisConclusionNotifier>>[0]) => {
        notice = value
        return notifier(value)
      },
      logPushDiagnostic: () => {}
    } as never)
    const database = new DatabaseSync(':memory:')
    database.exec(`
      create table mi_analysis_runs (id text primary key, module_id text, snapshot_id text, trigger_key text);
      create table mi_analysis_snapshots (id text primary key, facts_json text);
      create table mi_analysis_summaries (analysis_run_id text, payload_json text, created_at text);
    `)
    const summary = (validatedOutput as { conclusion: { summary: string } }).conclusion.summary
    database.prepare('insert into mi_analysis_runs (id, module_id, snapshot_id, trigger_key) values (?, ?, ?, ?)')
      .run(String(run.id), String(run.moduleId ?? 'open-interest'), snapshot.id, String(run.triggerKey))
    database.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)')
      .run(snapshot.id, JSON.stringify(snapshot.facts))
    database.prepare('insert into mi_analysis_summaries (analysis_run_id, payload_json, created_at) values (?, ?, ?)')
      .run(String(run.id), JSON.stringify({ conclusion: { summary } }), now)
    const workLogContent = derivativesWorkLogRunContentProvider({
      database,
      runId: String(run.id),
      status: 'succeeded',
      triggerKey: String(run.triggerKey),
      queuedAt: now
    }) ?? null
    database.close()
    return {
      committed: commits[0],
      push: { notice, request, outcome: pushOutcomes[0] ?? null },
      workRecord: { hallEntries, workLogContent }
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
            vocabulary: analysisModelVocabulary,
            outputPolicy: marketAnalysisValidationPolicy,
            outputSchemaOptions: {
              assetPlaceholder: 'BTC 或 ETH',
              eventKeyDescription: '<可选：输入里那条日历事实的 calendarEventKey 原文；不指向具体某一场就删掉这个键>'
            },
            profileLabels: { triggerMacro: '宏观', triggerSentiment: '舆情', holdings: '持仓', funding: '费率' },
            extras: {
              profile: { id: '06-positioning@1', text: profileText }
            },
            callbacks: {
              isMarketReactionFact: fact => isMarketReactionFact(fact),
              marketReactionFactCoverageIncomplete: fact => marketReactionFactCoverageIncomplete(fact),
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
