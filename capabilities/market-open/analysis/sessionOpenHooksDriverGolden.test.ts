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

import { configureMarketOpenRuntime } from './sessionOpenSnapshot'
import { marketOpenAnalysisHookContributions } from './hooks'
import {
  MARKET_OPEN_GOLDEN_AS_OF,
  MARKET_OPEN_GOLDEN_PROSE_LANGUAGE,
  marketOpenGoldenRun,
  marketOpenGoldenRuntime,
  marketOpenGoldenSession
} from './__fixtures__/golden/sessionOpenGoldenFixture'

/**
 * market-open S2 切前独立对拍（§4.1.15）：走平台 `createHooksAnalysisRunDriver`，
 * 只读 `__fixtures__/golden/` 已落盘的切前实跑夹具（期望值全部来自文件，不手写）：
 * - `buildMessages`：system + user payload 与切前 golden 逐字节相等；
 * - `validateOutput`：六个切前 case 逐项相等；
 * - `buildSnapshot`：经 `AnalysisHookRegistry` 解析的能力 `buildSnapshot` 与 golden `snapshot.json` 字段/哈希相等；
 * - `records`：能力 `buildWorkRecord` 产出的工作记录内容与 golden `records.workRecord` 全等
 *   （committed / push 全链路写库归产品 persist，能力层按 G2 不 import 产品）。
 *
 * 词表是同一次切前装配注入的合并词表（`sessionOpenGoldenVocabulary.json`，由产品装配落盘）；
 * 本包按 G7 不能 import 其它能力的词表片段，用例只读这份输入夹具。
 */
const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const readGolden = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

type GoldenMessage = Readonly<{ role: string; content: string }>
type GoldenRunFixture = Readonly<{
  run: Readonly<Record<string, unknown>>
  proseLanguage: 'zh-CN' | 'en-US'
  profileId: string
  significanceSignals: readonly unknown[]
}>
type GoldenValidateFixture = Readonly<Record<string, Readonly<{
  raw: string
  verdict: Readonly<Record<string, unknown>>
}>>>
type GoldenRecords = Readonly<{
  committed: Readonly<{
    runId: string
    summary: Readonly<Record<string, unknown>> & Readonly<{ id: string; sessionNarrative?: unknown }>
    predictions: readonly Readonly<Record<string, unknown>>[]
    timeline: Readonly<Record<string, unknown>>
  }>
  push: Readonly<Record<string, unknown>>
  workRecord: Readonly<{
    actorKey: string
    rowContent: Readonly<{ payload: Readonly<Record<string, unknown>> }>
  }>
}>

const snapshotFixture = readGolden<Record<string, unknown>>('snapshot.json')
const runFixture = readGolden<GoldenRunFixture>('run.json')
const messagesFixture = readGolden<readonly GoldenMessage[]>('messages.json')
const validateFixture = readGolden<GoldenValidateFixture>('validateOutput.json')
const recordsFixture = readGolden<GoldenRecords>('records.json')
const indexFixture = readGolden<{ snapshotHash: string; snapshotHashRecomputed: string }>('index.json')
const vocabulary = readGolden<{ vocabulary: Record<string, unknown> }>('sessionOpenGoldenVocabulary.json').vocabulary

const run = runFixture.run
const AS_OF = String(run.queuedAt)

/** 与产品装配的 `calendarEventKeyOfEvidenceRef` 同一判据：macro-calendar 证据引用取第二段之后的事件键。 */
function eventKeyOfEvidenceRef(evidenceRefId: string | null): string | null {
  if (evidenceRefId === null) return null
  const first = evidenceRefId.indexOf(':')
  if (first < 0) return null
  const rest = evidenceRefId.slice(first + 1)
  const second = rest.indexOf(':')
  if (second < 0) return null
  return rest.slice(second + 1) || null
}

function promptInputForGolden(spec: Readonly<{ sections: readonly Readonly<{ id: string; text: string }>[] }>) {
  const guide = spec.sections.find(section => section.id === 'guide')?.text ?? ''
  const snapshot = snapshotFixture as Readonly<{
    facts?: readonly Readonly<Record<string, unknown>>[]
    caveats?: readonly string[]
    asOf: string
  }>
  const facts = snapshot.facts ?? []
  const caveats = snapshot.caveats ?? []
  const policyFacts = facts.filter(fact => fact.sourceId === 'policy-path-market')
  const session = marketOpenGoldenSession
  return {
    snapshot,
    language: runFixture.proseLanguage,
    vocabulary,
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
      isMarketReactionFact: (fact: Readonly<{ metric: string; freshness: string }>) =>
        isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness }),
      marketReactionFactCoverageIncomplete: (fact: Readonly<{ comparability: string }>) =>
        marketReactionFactCoverageIncomplete({ comparability: fact.comparability }),
      calendarEventKeyOfEvidenceRef: (evidenceRefId: string | null) =>
        evidenceRefId?.startsWith('macro-calendar:') === true ? eventKeyOfEvidenceRef(evidenceRefId) : null
    },
    extras: {
      profile: { id: runFixture.profileId, text: guide },
      afterChange: {
        session: {
          open: `${session.brief.label}开盘（本机 ${session.brief.localTime}）`,
          openInstant: session.openInstant,
          analyzedAt: snapshot.asOf,
          delayed: Date.parse(snapshot.asOf) - Date.parse(session.openInstant) > 0,
          typical: {
            liquidity: session.brief.liquidity,
            volatility: session.brief.typicalVolatility,
            dominantDrivers: [...session.brief.dominantDrivers],
            tradingStyle: session.brief.typicalTradingStyle,
            checkpoints: [...session.brief.checkpoints]
          }
        }
      }
    }
  } as never
}

/** 把平台校验结果收敛到切前 golden 形状（空 redactions 在切前出现在结果里）。 */
function legacyVerdict(verdict: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  if (verdict.ok === true) {
    return {
      ok: true,
      value: verdict.output,
      redactions: verdict.redactions ?? [],
      ...(verdict.notApplicable === undefined ? {} : { notApplicable: verdict.notApplicable })
    }
  }
  return {
    ok: false,
    errorCode: verdict.errorCode,
    ...(verdict.rule === undefined ? {} : { rule: verdict.rule }),
    ...(verdict.detail === undefined ? {} : { detail: verdict.detail })
  }
}

function createHarness() {
  const registry = createAnalysisHookRegistry()
  for (const hook of assembleAnalysisCapabilityHooks(marketOpenAnalysisHookContributions)) registry.register(hook)
  const driver = createHooksAnalysisRunDriver<unknown, unknown, Readonly<{ ok: boolean }>>(registry, {
    now: () => AS_OF,
    timeZone: () => 'Asia/Shanghai',
    getLanguage: async () => MARKET_OPEN_GOLDEN_PROSE_LANGUAGE,
    resolveModelGate: async () => ({ state: 'proceed', model: null }),
    freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
    prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
    snapshotOf: () => snapshotFixture as never,
    promptInputOf: ({ spec }: Readonly<{ spec: Readonly<{ sections: readonly Readonly<{ id: string; text: string }>[] }> }>) =>
      promptInputForGolden(spec),
    validationResultOf: ({ verdict }: Readonly<{ verdict: Readonly<Record<string, unknown>> }>) =>
      legacyVerdict(verdict) as never,
    isRepairable: () => false,
    isContentRule: () => false,
    repairMessages: () => [],
    finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
    persist: async () => undefined
  } as never)
  return { registry, driver }
}

afterEach(() => configureMarketOpenRuntime(undefined))

describe('market-open S2 切前独立对拍（createHooksAnalysisRunDriver）', () => {
  it('messages 逐字节、validateOutput 逐项、snapshot 字段/哈希、records workRecord 全等', async () => {
    const golden: AnalysisGoldenFixture = {
      identity: { capabilityId: 'market-open', analysisKind: 'market', analysisId: 'session-open' },
      input: { run, snapshot: snapshotFixture, proseLanguage: runFixture.proseLanguage, profileId: runFixture.profileId },
      expected: {
        messages: messagesFixture,
        validateOutput: Object.entries(validateFixture).map(([name, entry]) => ({ name, raw: entry.raw, verdict: entry.verdict })),
        snapshot: { id: String(snapshotFixture.id), snapshotHash: String(snapshotFixture.snapshotHash), fields: snapshotFixture },
        persistence: recordsFixture.workRecord
      }
    }
    const { registry, driver } = createHarness()
    const acceptedCase = Object.values(validateFixture).find(entry => entry.verdict.ok === true)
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
        configureMarketOpenRuntime(marketOpenGoldenRuntime())
        const resolved = registry.resolve({
          triggerKey: String(run.triggerKey),
          moduleId: run.moduleId === undefined ? null : String(run.moduleId),
          triggerEventKey: run.triggerEventKey === undefined ? null : String(run.triggerEventKey),
          analysisKind: String(run.analysisKind)
        })
        if (resolved === undefined) throw new Error('analysis-hooks-not-found')
        const actual = await resolved.hooks.buildSnapshot({
          run: marketOpenGoldenRun as never,
          now: MARKET_OPEN_GOLDEN_AS_OF,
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
        const resolved = registry.resolve({
          triggerKey: String(run.triggerKey),
          moduleId: run.moduleId === undefined ? null : String(run.moduleId),
          triggerEventKey: run.triggerEventKey === undefined ? null : String(run.triggerEventKey),
          analysisKind: String(run.analysisKind)
        })
        if (resolved === undefined || resolved.hooks.buildWorkRecord === undefined) throw new Error('golden-work-record-hook-missing')
        const hook = resolved.hooks.buildWorkRecord({
          run: run as never,
          now: AS_OF,
          timeZone: 'Asia/Shanghai',
          snapshot: snapshotFixture as never,
          // 切前 content 取的是这一跑自己的 sessionNarrative（由记录层从同一份摘要写出）。
          output: recordsFixture.committed.summary as never
        })
        if (hook === undefined) throw new Error('golden-work-record-missing')
        return {
          actorKey: hook.actorKey,
          rowContent: { payload: hook.payload ?? {} }
        }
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

    // 角色 + 内容直接逐字节比较（避免 JSON 结构化相等掩盖空白/换行差异）。
    const messages = await driver.buildMessages({ run: run as never, frozen: {} as never, context: {} as never })
    expect(JSON.stringify(messages)).toBe(JSON.stringify(messagesFixture))

    // 快照哈希与平台口径一致，且等于夹具索引记录的哈希。
    expect(indexFixture.snapshotHash).toBe(indexFixture.snapshotHashRecomputed)
    expect(snapshotFixture.snapshotHash).toBe(indexFixture.snapshotHash)
  })
})
