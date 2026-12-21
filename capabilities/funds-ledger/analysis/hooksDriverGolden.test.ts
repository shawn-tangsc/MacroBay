import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it } from 'vitest'

import { analysisOutputValidationPolicy } from '@capabilities/shared-contracts'
import { isMarketReactionFact, marketReactionFactCoverageIncomplete } from '@capabilities/market-watch'
import { marketAnalysisDirectionCopy } from '@platform/ai/analysis-run/prompt/directionCopy'
import {
  compareGoldenFixture,
  type AnalysisGoldenFixture
} from '@platform/ai/analysis-run/run/goldenConformance'
import { assembleAnalysisCapabilityHooks, createAnalysisHookRegistry } from '@platform/ai/analysis-run/run/hookRegistry'
import { createHooksAnalysisRunDriver } from '@platform/ai/analysis-run/run/hooksAnalysisDriver'

import { configureFundsLedgerRuntime } from './capitalSnapshot'
import { buildCapitalWorkRecord } from './capitalWorkRecord'
import { capitalWorkRecordOf } from './capitalWorkRecordWriter'
import { fundsLedgerAnalysisHookContributions } from './hooks'

/**
 * funds-ledger 的 S2 切前独立对拍：走平台 `createHooksAnalysisRunDriver`，
 * 只读 `__fixtures__/golden/` 已落盘的切前实跑夹具（期望值全部来自文件，不手写）：
 * messages 逐字节、validateOutput 各 case 逐项、snapshot 字段/哈希、work record 基线。
 */
const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

type GoldenCase = Readonly<{
  id: string
  moduleId: string
  triggerKey: string
  guideFile: string
  profileId: string
}>
type RunFixture = Readonly<{
  run: Readonly<Record<string, unknown>>
  proseLanguage: 'zh-CN' | 'en-US'
  profileId: string
  significanceSignals: readonly unknown[]
}>
type ValidateFixture = Readonly<{
  cases: readonly Readonly<{
    name: string
    raw: string
    verdict: Readonly<Record<string, unknown>>
  }>[]
}>
type RecordsFixture = Readonly<{
  workRecord: Readonly<{
    workLogContent: Readonly<{
      titleParams: Readonly<Record<string, string>>
      payload: Readonly<Record<string, unknown>>
    }>
    capitalRecord: Readonly<Record<string, unknown>>
  }>
}>

const index = read<{ cases: readonly GoldenCase[] }>('index.json')
const snapshot = read<Record<string, unknown>>('snapshot.json')
const vocabulary = read<Record<string, unknown>>('vocabulary.json')

const AS_OF = '2026-12-20T00:00:00.000Z'
const TRADING_DAYS = [
  '2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07',
  '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14',
  '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21',
  '2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28'
]

/** 快照读入夹具：与 `capitalSnapshot.golden.test.ts` 同一组投影输入；期望值仍是 golden `snapshot.json`。 */
function configureSnapshotRuntime(): void {
  const capital = () => ({
    state: 'available' as const,
    asOf: AS_OF,
    conclusion: 'partial' as const,
    coreStablecoins: {
      observedAt: AS_OF, verifiedAt: AS_OF, currentUsd: 100,
      change1dUsd: -10, change7dUsd: 5, change30dUsd: 20
    },
    etf: {
      state: 'available' as const,
      schemaVersion: 1,
      sourceId: 'cryptoetf-etf-flows',
      windowEnd: AS_OF,
      verifiedAt: AS_OF,
      btc: { asset: 'BTC', rows: TRADING_DAYS.map(day => ({ tradingDate: day, netFlowUsd: 1_000_000, observedAt: `${day}T21:00:00.000Z` })) },
      eth: { asset: 'ETH', rows: [] }
    }
  })
  const divergence = {
    state: 'available' as const, asOf: AS_OF, escalated: false, withheld: [],
    rows: [{
      pairId: 'flows-price', direction: 'bearish',
      legs: [
        { id: 'etf', value: -1, unit: 'usd', observedAt: '2026-08-28T21:00:00.000Z' },
        { id: 'price', value: -0.2, unit: 'percent', observedAt: '2026-08-28T20:00:00.000Z' }
      ]
    }]
  }
  const crossAssetSnapshotFor = (range: '1h' | '24h' | '7d') => {
    const lookback = range === '1h' ? 3 : range === '24h' ? 24 : 72
    const strideMs = range === '7d' ? 3_600_000 : 300_000
    const endMs = Date.parse(AS_OF)
    const curve = (step: number) => Array.from({ length: lookback + 1 }, (_, index) => ({
      at: new Date(endMs - (lookback - index) * strideMs).toISOString(),
      returnPercent: index * step
    }))
    const metric = { state: 'available' as const, value: 2 }
    return {
      schemaVersion: 1, mode: 'historical' as const, servedAt: AS_OF, asOf: AS_OF, analysisEnd: AS_OF, windowStart: AS_OF, range,
      indexSource: 'real' as const,
      correlations: { indexBtc: { ...metric, sampleCount: lookback, expectedCount: lookback }, indexEth: { ...metric, sampleCount: lookback, expectedCount: lookback } },
      relativeReturns: { btcMinusIndex: metric, ethMinusBtc: metric },
      historyCoverage: { btc: { count: lookback, expectedCount: lookback, complete: true }, eth: { count: lookback, expectedCount: lookback, complete: true }, index: { count: lookback, expectedCount: lookback, complete: true } },
      curves: { btc: curve(0.1), eth: curve(0.05), index: curve(0.02) },
      closedReturns: { btc: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }, eth: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric }, index: { '5m': metric, '15m': metric, '1h': metric, '4h': metric, '24h': metric, '7d': metric } }
    }
  }
  configureFundsLedgerRuntime({
    now: () => AS_OF,
    idFactory: () => 'mi-es-golden-1',
    readPorts: {
      get: <T = unknown>(id: string): T | undefined => {
        if (id === 'funds-ledger') return { queryCapitalConditionsSnapshot: async () => capital() } as T
        if (id === 'market-watch') return {
          queryMarketDivergence: async () => divergence,
          queryCrossAssetSnapshot: async ({ range }: { range: '1h' | '24h' | '7d' }) => crossAssetSnapshotFor(range)
        } as T
        return undefined
      }
    }
  })
}

afterEach(() => configureFundsLedgerRuntime(undefined))

const legacyVerdict = (verdict: Record<string, unknown>): Record<string, unknown> => {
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

describe('funds-ledger S2 切前 hooks 驱动 golden 四项对拍', () => {
  it.each(index.cases.map(testCase => [testCase.id, testCase] as const))(
    '%s：messages / validateOutput / snapshot / records 对拍',
    async (_id, testCase) => {
      const runFixture = read<RunFixture>(`${testCase.id}.run.json`)
      const messages = read<readonly Readonly<{ role: string; content: string }>[]>(`${testCase.id}.messages.json`)
      const validation = read<ValidateFixture>(`${testCase.id}.validateOutput.json`)
      const records = read<RecordsFixture>(`${testCase.id}.records.json`)
      const run = runFixture.run

      const golden: AnalysisGoldenFixture = {
        identity: { capabilityId: 'funds-ledger', analysisKind: 'market', analysisId: 'capital' },
        input: { run, snapshot, proseLanguage: runFixture.proseLanguage, profileId: runFixture.profileId },
        expected: {
          messages,
          validateOutput: validation.cases,
          snapshot: {
            id: String(snapshot.id),
            snapshotHash: String(snapshot.snapshotHash),
            fields: snapshot
          },
          persistence: records.workRecord
        }
      }

      const registry = createAnalysisHookRegistry()
      for (const hook of assembleAnalysisCapabilityHooks(fundsLedgerAnalysisHookContributions)) registry.register(hook)
      const driver = createHooksAnalysisRunDriver<unknown, unknown, Readonly<{
        ok: boolean
        errorCode?: string
        rule?: string
        detail?: string
        output?: unknown
        value?: unknown
        redactions?: readonly unknown[]
      }>>(registry, {
        now: () => AS_OF,
        timeZone: () => 'Asia/Shanghai',
        getLanguage: async () => runFixture.proseLanguage,
        resolveModelGate: async () => ({ state: 'proceed', model: null }),
        freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
        prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
        snapshotOf: () => snapshot as never,
        promptInputOf: ({ spec }) => {
          const guide = spec.sections.find(section => section.id === 'guide')?.text ?? ''
          return {
            snapshot: snapshot as never,
            language: runFixture.proseLanguage,
            vocabulary: vocabulary as never,
            outputPolicy: { ...analysisOutputValidationPolicy, ...marketAnalysisDirectionCopy },
            outputSchemaOptions: {
              assetPlaceholder: 'BTC 或 ETH',
              eventKeyDescription: '<可选：输入里那条日历事实的 calendarEventKey 原文；不指向具体某一场就删掉这个键>'
            },
            profileLabels: { triggerMacro: '宏观', triggerSentiment: '舆情', holdings: '持仓', funding: '费率' },
            callbacks: {
              isMarketReactionFact: (fact: Readonly<{ metric: string; freshness: string }>) =>
                isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness }),
              marketReactionFactCoverageIncomplete: (fact: Readonly<{ comparability: string }>) =>
                marketReactionFactCoverageIncomplete({ comparability: fact.comparability }),
              calendarEventKeyOfEvidenceRef: () => null
            },
            extras: { profile: { id: runFixture.profileId, text: guide } }
          } as never
        },
        validationResultOf: ({ verdict }) => legacyVerdict(verdict as never) as never,
        isRepairable: () => false,
        isContentRule: () => false,
        repairMessages: () => [],
        finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
        persist: async () => undefined
      })

      const validRaw = validation.cases.find(item => item.verdict.ok === true)?.raw
      if (validRaw === undefined) throw new Error(`golden-valid-output-missing:${testCase.id}`)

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
          configureSnapshotRuntime()
          const resolved = registry.resolve({
            triggerKey: String(run.triggerKey),
            moduleId: (run.moduleId as string | null | undefined) ?? null,
            triggerEventKey: (run.triggerEventKey as string | null | undefined) ?? null,
            analysisKind: String(run.analysisKind)
          })
          if (resolved === undefined) throw new Error('analysis-hooks-not-found')
          const actual = await resolved.hooks.buildSnapshot({ run: run as never, now: AS_OF, timeZone: 'Asia/Shanghai' })
          return { id: actual.id, snapshotHash: actual.snapshotHash, fields: actual }
        },
        persistence: async () => {
          const validated = await driver.validateOutput({
            run: run as never,
            frozen: {} as never,
            context: {} as never,
            raw: validRaw,
            settleContent: false
          }) as Readonly<{ ok: boolean; output?: unknown }>
          if (!validated.ok) throw new Error('golden-accepted-output-rejected')
          const hook = buildCapitalWorkRecord({
            run: run as never,
            now: AS_OF,
            timeZone: 'Asia/Shanghai',
            snapshot: snapshot as never,
            output: validated.output
          })
          if (hook === undefined) throw new Error('golden-work-record-missing')
          const facts = (snapshot.facts as readonly Record<string, unknown>[]).map(fact => ({
            metric: String(fact.metric),
            value: typeof fact.value === 'number' ? fact.value : null,
            ...(fact.observedAt === undefined ? {} : { observedAt: String(fact.observedAt) })
          }))
          return {
            workLogContent: {
              titleParams: hook.titleParams ?? {},
              payload: hook.payload ?? {}
            },
            capitalRecord: capitalWorkRecordOf({
              runId: String(run.id),
              profileId: 'capital',
              triggerKey: String(run.triggerKey),
              asOf: AS_OF,
              modelCalls: 0,
              facts,
              narrative: null
            }, { now: () => AS_OF })
          }
        }
      })

      expect(report.messages.exact).toBe(true)
      expect(report.messages.systemEqual).toBe(true)
      expect(report.messages.userPayloadEqual).toBe(true)
      expect(report.validateOutput.every(item => item.equal)).toBe(true)
      expect(report.snapshot).toEqual({ checked: true, equal: true })
      expect(report.persistence).toEqual({ checked: true, equal: true })
    }
  )
})
