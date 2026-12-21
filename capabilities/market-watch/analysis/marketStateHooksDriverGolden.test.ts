import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it } from 'vitest'

import { analysisOutputValidationPolicy } from '@capabilities/shared-contracts'
import { marketAnalysisDirectionCopy } from '@platform/ai/analysis-run/prompt/directionCopy'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { compareGoldenMessages } from '@platform/ai/analysis-run/run/goldenConformance'
import { assembleAnalysisCapabilityHooks, createAnalysisHookRegistry } from '@platform/ai/analysis-run/run/hookRegistry'
import { createHooksAnalysisRunDriver } from '@platform/ai/analysis-run/run/hooksAnalysisDriver'
import { macroMarketSnapshotPublicPolicy } from '@capabilities/market-watch/browser'

import { marketWatchAnalysisHookContributions } from './hooks'
import { isMarketReactionFact, marketReactionFactCoverageIncomplete } from './marketReactionEvidencePolicy'
import { configureMarketWatchAnalysisPorts, configureMarketWatchRuntime } from './marketStateSnapshot'

/**
 * S2 切前独立对拍：走平台 `createHooksAnalysisRunDriver`（而不是直接调渲染函数），
 * 按装配侧注入的 `promptInputOf` 形状喂入固定 golden 输入，验证：
 * - `buildMessages`：盘中/周档 system + user 与切前实跑逐字节相等；
 * - `validateOutput`：接受/拒绝、errorCode/rule/detail、输出值、脱敏与 notApplicable 逐项相等；
 * - `buildSnapshot`：能力快照字段/哈希与 golden 相等，facts/evidenceRefs/missingDomains 与产品旧快照相等。
 *
 * 夹具全部来自 `__fixtures__/golden/`（切前产品实跑落盘，不手写）。
 */

const goldenDir = new URL('./__fixtures__/golden/', import.meta.url)
const readGolden = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, goldenDir), 'utf8')) as T

type GoldenCase = Readonly<{
  id: string
  triggerKey: string
  moduleId: string
  analysisKind: string
  proseLanguage: 'zh-CN' | 'en-US'
  run: Record<string, unknown>
  snapshot: Record<string, unknown>
  vocabulary: Record<string, unknown>
  profile: Readonly<{ id: string; text: string }> | null
}>
type GoldenInput = Readonly<{
  cases: readonly GoldenCase[]
  rawOutputs: readonly Readonly<{ id: string; raw: string }>[]
}>
type PreMessage = Readonly<{ role: string; content: string }>
type PreValidation = Readonly<{
  ok: boolean
  value?: unknown
  redactions?: readonly unknown[]
  notApplicable?: readonly unknown[]
  errorCode?: string
  rule?: string
  detail?: string
}>

const input = readGolden<GoldenInput>('marketStateGolden.input.json')
const preMessages = readGolden<Record<string, readonly PreMessage[]>>('marketStateGolden.messages.pre.json')
const preValidate = readGolden<Record<string, Record<string, PreValidation>>>('marketStateGolden.validate.pre.json')
const snapshotGolden = readGolden<{
  product: Record<string, unknown>
  capability: Record<string, unknown>
}>('marketStateGolden.snapshot.json')

const AS_OF_SNAP = '2026-12-20T00:00:00.000Z'

let activeCase: GoldenCase | undefined

function promptInputOf(c: GoldenCase) {
  const snapshot = c.snapshot as { facts?: readonly Record<string, unknown>[]; caveats?: readonly string[] }
  const facts = snapshot.facts ?? []
  const caveats = snapshot.caveats ?? []
  const policyFacts = facts.filter(fact => fact.sourceId === 'policy-path-market')
  return {
    snapshot: c.snapshot,
    language: c.proseLanguage,
    vocabulary: c.vocabulary,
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
      calendarEventKeyOfEvidenceRef: () => null
    },
    extras: {
      ...(c.profile === null ? {} : { profile: c.profile })
    }
  }
}

function createDriver() {
  const registry = createAnalysisHookRegistry()
  for (const hook of assembleAnalysisCapabilityHooks(marketWatchAnalysisHookContributions)) registry.register(hook)
  const driver = createHooksAnalysisRunDriver<unknown, unknown, Readonly<{
    ok: boolean
    errorCode?: string
    rule?: string
    detail?: string
    output?: unknown
    value?: unknown
    redactions?: readonly unknown[]
    notApplicable?: readonly unknown[]
  }>>(registry, {
    now: () => '2026-12-21T00:02:00.000Z',
    timeZone: () => 'Asia/Shanghai',
    getLanguage: async () => activeCase?.proseLanguage ?? 'zh-CN',
    resolveModelGate: async () => ({ state: 'proceed', model: null }),
    freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
    prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
    snapshotOf: () => activeCase!.snapshot as never,
    promptInputOf: () => promptInputOf(activeCase!) as never,
    validationResultOf: ({ verdict }) => verdict as never,
    isRepairable: () => false,
    isContentRule: () => false,
    repairMessages: () => [],
    finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
    persist: async () => undefined
  })
  return { registry, driver }
}

afterEach(() => {
  activeCase = undefined
  configureMarketWatchRuntime(undefined)
})

describe('market-watch S2 切前独立对拍（createHooksAnalysisRunDriver）', () => {
  it.each(input.cases.map(c => [c.id, c] as const))('%s：buildMessages 与切前 golden 逐字节相等', async (_id, c) => {
    activeCase = c
    const { driver } = createDriver()
    const messages = await driver.buildMessages({
      run: { ...c.run, triggerKey: c.triggerKey, moduleId: c.moduleId } as never,
      frozen: {} as never,
      context: {} as never
    })
    const report = compareGoldenMessages(messages, preMessages[c.id]!)
    expect(report.systemEqual).toBe(true)
    expect(report.userPayloadEqual).toBe(true)
    expect(report.exact).toBe(true)
    expect(report.removedSystemLines).toEqual([])
    expect(report.addedSystemLines).toEqual([])
    // 角色 + 内容直接逐字节比较（不被 JSON 结构化相等掩盖空白/换行差异）。
    expect(JSON.stringify(messages)).toBe(JSON.stringify(preMessages[c.id]))
  })

  it.each(input.cases.map(c => [c.id, c] as const))('%s：validateOutput 逐项与切前 golden 相等', async (_id, c) => {
    activeCase = c
    const { driver } = createDriver()
    for (const rawCase of input.rawOutputs) {
      const pre = preValidate[c.id]?.[rawCase.id]
      expect(pre, rawCase.id).toBeDefined()
      const post = await driver.validateOutput({
        run: { ...c.run, triggerKey: c.triggerKey, moduleId: c.moduleId } as never,
        frozen: {} as never,
        context: {} as never,
        raw: rawCase.raw,
        settleContent: false
      }) as unknown as Record<string, unknown>
      if (pre!.ok) {
        expect(post.ok, rawCase.id).toBe(true)
        expect(post.output, rawCase.id).toEqual(pre!.value)
        expect(post.redactions ?? [], rawCase.id).toEqual(pre!.redactions ?? [])
        expect(post.notApplicable ?? [], rawCase.id).toEqual(pre!.notApplicable ?? [])
      } else {
        expect(post, rawCase.id).toMatchObject({
          ok: false,
          errorCode: pre!.errorCode,
          ...(pre!.rule === undefined ? {} : { rule: pre!.rule }),
          ...(pre!.detail === undefined ? {} : { detail: pre!.detail })
        })
      }
    }
  })

  it('buildSnapshot 与 golden snapshot 对拍：字段/哈希相等，与产品旧快照同字段', async () => {
    const macroSnapshot = {
      state: 'available' as const,
      asOf: AS_OF_SNAP,
      readings: [
        { seriesId: macroMarketSnapshotPublicPolicy.dollarIndexPreference[0]!, level: 104.2, atMs: Date.parse(AS_OF_SNAP), returns: { '24h': 0.42 } },
        { seriesId: macroMarketSnapshotPublicPolicy.series.gold, level: 2650, atMs: Date.parse(AS_OF_SNAP), returns: { '24h': 0.8, '7d': 2.1 } }
      ],
      caveats: []
    }
    const calendarUnavailable = { state: 'unavailable', failureCode: 'query-unavailable' }
    configureMarketWatchAnalysisPorts({
      now: () => AS_OF_SNAP,
      idFactory: () => 'mi-es-golden-1',
      schemaVersion: 3,
      policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
      reads: {
        queryCrossAssetSnapshot: async () => undefined,
        queryMacroMarketSnapshot: () => macroSnapshot,
        queryMarketCalendarMonth: () => calendarUnavailable as never,
        queryMarketDivergence: async () => ({ state: 'unavailable' }) as never
      }
    })
    const { registry } = createDriver()
    const hooks = registry.resolve({ triggerKey: 'signal.market-state.sharp-move-btc' })!.hooks
    const snapshot = await hooks.buildSnapshot({
      run: { eventGroupId: 'mi-eg-golden', triggerKey: 'signal.market-state.sharp-move-btc', analysisKind: 'market', moduleId: 'market-state' } as never,
      now: AS_OF_SNAP,
      timeZone: 'Asia/Shanghai'
    })
    const actual = {
      facts: snapshot.facts,
      evidenceRefs: snapshot.evidenceRefs,
      missingDomains: snapshot.missingDomains,
      caveats: snapshot.caveats,
      profileId: snapshot.profileId,
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff,
      snapshotHash: snapshot.snapshotHash
    }
    expect(actual).toEqual(snapshotGolden.capability)
    expect(snapshot.snapshotHash).toBe(snapshotGolden.capability.snapshotHash)
    expect(buildAnalysisSnapshotHash({
      profileId: snapshot.profileId,
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff,
      facts: snapshot.facts,
      missingDomains: snapshot.missingDomains,
      caveats: snapshot.caveats,
      evidenceRefs: snapshot.evidenceRefs
    })).toBe(snapshot.snapshotHash)
    const product = snapshotGolden.product
    expect(snapshot.facts).toEqual(product.facts)
    expect(snapshot.evidenceRefs).toEqual(product.evidenceRefs)
    expect(snapshot.missingDomains).toEqual(product.missingDomains)
    expect(snapshot.profileId).toBe(product.profileId)
    expect(snapshot.asOf).toBe(product.asOf)
    expect(snapshot.dataCutoff).toBe(product.dataCutoff)
    expect((product.caveats as readonly string[]).filter(caveat => !snapshot.caveats.includes(caveat)).sort())
      .toEqual(['futures-crowding-not-configured', 'source-health-unavailable'])
  })
})
