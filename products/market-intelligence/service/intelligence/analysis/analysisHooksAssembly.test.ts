import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { EvidenceSnapshot, SnapshotChange } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { AnalysisCapabilityHooks } from '@platform/ai/analysis-run/contracts/hooks'
import type { AnalysisRunDriver } from '@platform/ai/analysis-run/run/engine'
import { assembleAnalysisCapabilityHooks, createAnalysisHookRegistry } from '@platform/ai/analysis-run/run/hookRegistry'
import type { MarketAnalysisReadableNames } from '@platform/ai/analysis-run/contracts/analysisReadableText'
import { computeSnapshotChange } from '@platform/ai/analysis-run/freeze/snapshotChange'
import { derivativesAnalysisHookContributions } from '@capabilities/derivatives'
import { marketWatchAnalysisHookContributions } from '@capabilities/market-watch'
import { intelligenceAnalysisHookContributions } from '@capabilities/intelligence'
import { analysisProfileTexts, resolveAnalysisProfileForTrigger } from '@capabilities/briefing/browser'

import {
  buildSwitchedAnalysisSnapshot,
  createProductHooksRunDriver,
  promptInputForHooks,
  validationResultForLine,
  type HooksPromptFrozen
} from '../analysis-runtime/analysisHooksAssembly'

const asOf = '2026-12-20T00:00:00.000Z'

const sessionBrief = {
  slot: 'asia' as const,
  localTime: '08:00',
  label: '亚洲盘',
  liquidity: '较薄',
  typicalVolatility: '通常偏低',
  dominantDrivers: ['亚洲数据'],
  typicalTradingStyle: '区间',
  checkpoints: ['开盘量能']
}

const vocabulary: MarketAnalysisReadableNames = {
  domain: {}, metric: {}, subject: {}, eventName: {}, lifecycleState: {},
  positioningState: {}, fearGreedBand: {}, comparability: {}, caveat: {}, term: {}
}

const snapshot: EvidenceSnapshot = {
  id: 'snapshot-1', schemaVersion: 3, eventGroupId: 'group-1', asOf, dataCutoff: asOf, snapshotHash: 'hash',
  profileId: 'crypto-market-analysis-v1', facts: [], missingDomains: [], caveats: [], evidenceRefs: [],
  sourceHealth: [], createdAt: asOf, policyVersion: 'policy.v1'
}

const change: SnapshotChange = {
  sequence: 1, previousSnapshotHash: null, facts: [], missingDomainsAdded: [], missingDomainsRemoved: [],
  caveatsAdded: [], caveatsRemoved: [], evidenceRefsAdded: [], evidenceRefsRemoved: []
}

const withChange = { ...snapshot, change }

const run = (triggerKey: string): AnalysisRun => ({
  id: 'run-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'group-1', snapshotId: 'snapshot-1',
  snapshotHash: 'hash', analysisPhase: 'initial', triggerKey, idempotencyKey: 'key', status: 'queued', attempt: 1,
  retryOfRunId: null, modelProviderId: null, modelId: null, validationMode: null, policyVersion: 'policy',
  promptVersion: 'v1', skillVersion: 's1', outputSchemaVersion: 1, jobRunId: null, traceId: null,
  failureCode: null, failureDetailCode: null, queuedAt: asOf, startedAt: null, completedAt: null
})

const hooksOf = (buildSnapshot: AnalysisCapabilityHooks['buildSnapshot']): AnalysisCapabilityHooks => ({
  capabilityId: 'demo', analysisKind: 'market', analysisId: 'demo',
  matchTrigger: input => input.triggerKey === 'demo.trigger'
    ? { capabilityId: 'demo', analysisKind: 'market', analysisId: 'demo' }
    : undefined,
  buildPrompt: async () => ({
    profileId: 'p', promptVersion: 'v1', outputSchemaVersion: 3,
    sections: [{ id: 'guide', text: '题面。' }]
  }),
  buildSnapshot,
  validateOutput: async input => ({ ok: true, output: input.output })
})

function fakeProductDriver(): AnalysisRunDriver<{ snapshot: EvidenceSnapshot }, { mark: string }, { ok: boolean; errorCode?: string }> {
  return {
    resolveModelGate: async () => ({ state: 'proceed', model: null }),
    freezeEvidence: async () => ({ state: 'ready', frozen: { snapshot } }),
    prepareContext: async () => ({ state: 'ok', context: { mark: 'product' } }),
    buildMessages: async (input: { authorInvocation?: unknown }) => [{
      role: 'system',
      content: (input.authorInvocation as { buildMessages?: unknown } | undefined)?.buildMessages === undefined
        ? 'product-message'
        : 'dsh-author-message'
    }],
    validateOutput: () => ({ ok: true, value: 'product-validation' as never }),
    isRepairable: () => false,
    isContentRule: () => false,
    repairMessages: () => [],
    finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
    persist: async () => undefined
  } as unknown as AnalysisRunDriver<{ snapshot: EvidenceSnapshot }, { mark: string }, { ok: boolean; errorCode?: string }>
}

describe('S2 assembly adapters', () => {
  it('promptInputForHooks assembles snapshot, language, vocabulary, callbacks and product extras', () => {
    const promptInput = promptInputForHooks({
      frozen: { withChange: withChange as never, proseLanguage: 'zh-CN' },
      context: {
        profile: { id: '06-positioning@1', text: '导读原文' },
        session: { brief: sessionBrief, openInstant: '2026-12-19T00:00:00.000Z' },
        newsRule: { rule: '新闻规则', changeRule: '变化规则' }
      },
      significanceSignals: [{
        kind: 'provider-surprise', titleKey: 'x', metric: 'y', value: 1, expectedValue: 2
      }],
      spec: { promptVersion: 'v1', outputSchemaVersion: 3, sections: [] },
      timeZone: 'UTC'
    })
    expect(promptInput.snapshot).toBe(withChange)
    expect(promptInput.language).toBe('zh-CN')
    expect(promptInput.vocabulary).toBeTruthy()
    expect(promptInput.extras?.profile).toEqual({ id: '06-positioning@1', text: '导读原文' })
    expect(promptInput.extras?.systemRules).toEqual(['新闻规则'])
    expect(promptInput.extras?.changeRule).toBe('变化规则')
    const afterChange = promptInput.extras?.afterChange as Record<string, unknown>
    expect(afterChange.session).toMatchObject({
      open: '亚洲盘开盘（本机 08:00）',
      openInstant: '2026-12-19T00:00:00.000Z',
      analyzedAt: asOf,
      delayed: true
    })
    expect(afterChange.triggers).toBeDefined()
    expect(promptInput.outputPolicy).toBeDefined()
    expect(promptInput.profileLabels).toEqual({ triggerMacro: '宏观', triggerSentiment: '舆情', holdings: '持仓', funding: '费率' })
    expect(promptInput.ruleConditions).toMatchObject({ significance: true, readerEntered: false, policy: false })
    expect(promptInput.significanceSignals).toEqual([{ kind: 'provider-surprise', titleKey: 'x', metric: 'y', value: 1, expectedValue: 2 }])
    expect(promptInput.callbacks.calendarEventKeyOfEvidenceRef('macro-calendar:fred:US.CPI.RELEASE.2026-M08')).toBe('US.CPI.RELEASE.2026-M08')
    expect(promptInput.callbacks.calendarEventKeyOfEvidenceRef('other')).toBeNull()
    expect(promptInput.callbacks.isMarketReactionFact({ metric: 'price-return-24h', freshness: 'fresh' } as never)).toBe(true)
  })

  it('validationResultForLine maps a capability verdict onto the product line result without inventing details', () => {
    const accepted = validationResultForLine({ ok: true, output: { x: 1 } })
    expect(accepted).toEqual({ ok: true, value: { x: 1 }, redactions: [] })

    const rejected = validationResultForLine({
      ok: false, errorCode: 'analysis-invalid-json', detailCode: 'analysis-invalid-json'
    })
    expect(rejected).toEqual({ ok: false, errorCode: 'analysis-invalid-json' })
    expect('detail' in rejected).toBe(false)

    const shaped = validationResultForLine({
      ok: false, errorCode: 'analysis-invalid-output-schema', detailCode: 'shape:top-level:missing-conclusion',
      rule: 'shape:top-level:missing-conclusion'
    })
    expect(shaped).toEqual({
      ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:top-level:missing-conclusion'
    })

    const noted = validationResultForLine({
      ok: true, output: { x: 1 }, contentNotes: [{ rule: 'divergence-contradiction' }]
    })
    expect(noted).toEqual({
      ok: true, value: { x: 1 }, redactions: [], contentNotes: [{ rule: 'divergence-contradiction' }]
    })
  })

  it('createProductHooksRunDriver routes only switched identities and keeps product fallbacks for the rest', async () => {
    const registry = createAnalysisHookRegistry()
    registry.register(hooksOf(async () => snapshot))
    const productDriver = fakeProductDriver()
    const promptInputOf = vi.fn(() => ({
      snapshot: withChange as never, language: 'zh-CN' as const, vocabulary,
      callbacks: {
        isMarketReactionFact: () => false,
        marketReactionFactCoverageIncomplete: () => false,
        calendarEventKeyOfEvidenceRef: () => null
      }
    }))
    const validationResultOf = vi.fn(({ verdict }: { verdict: { ok: true; output: unknown } }) => ({ ok: true as const, value: verdict.output, redactions: [] }))
    const driver = createProductHooksRunDriver({
      registry,
      productDriver,
      now: () => asOf,
      timeZone: () => 'UTC',
      snapshotOf: frozen => frozen.snapshot,
      promptInputOf,
      validationResultOf: validationResultOf as never,
      switchedIdentities: [{ capabilityId: 'demo', analysisId: 'demo' }]
    })

    const switchedRun = run('demo.trigger')
    const signals = [{ label: 'x' }]
    const messages = await driver.buildMessages({ run: switchedRun, frozen: { snapshot }, context: { mark: 'hook' }, significanceSignals: signals })
    expect(String(messages[0]!.content)).toContain('你是数字货币市场分析器。')
    expect(promptInputOf).toHaveBeenCalledWith(expect.objectContaining({ significanceSignals: signals }))

    const unswitchedMessages = await driver.buildMessages({ run: run('other.trigger'), frozen: { snapshot }, context: { mark: 'product' } })
    expect(String(unswitchedMessages[0]!.content)).toBe('product-message')

    const authorInvocation = { invoke: vi.fn(), buildMessages: () => [{ role: 'system' as const, content: 'dsh' }] }
    const dshMessages = await driver.buildMessages({
      run: switchedRun, frozen: { snapshot }, context: { mark: 'hook' },
      authorInvocation: authorInvocation as never
    })
    expect(String(dshMessages[0]!.content)).toBe('dsh-author-message')

    const validated = await driver.validateOutput({ run: switchedRun, frozen: { snapshot }, context: { mark: 'hook' }, raw: '{}', settleContent: false })
    expect(validationResultOf).toHaveBeenCalled()
    expect(validated).toEqual({ ok: true, value: {}, redactions: [] })
  })

  it('buildSwitchedAnalysisSnapshot runs hooks.buildSnapshot only for switched identities', async () => {
    const buildSnapshot = vi.fn(async (_context: unknown) => snapshot)
    const registry = createAnalysisHookRegistry()
    registry.register(hooksOf(buildSnapshot))

    const base = {
      trigger: { triggerKey: 'demo.trigger', moduleId: 'demo', triggerEventKey: null, analysisKind: 'market' },
      eventGroupId: 'group-1', asOf, timeZone: () => 'Asia/Shanghai', registry
    }
    const switched = await buildSwitchedAnalysisSnapshot({ ...base, switchedIdentities: [{ capabilityId: 'demo', analysisId: 'demo' }] })
    expect(switched).toBe(snapshot)
    expect(buildSnapshot).toHaveBeenCalledTimes(1)
    expect(buildSnapshot.mock.calls[0]![0]).toMatchObject({
      now: asOf, timeZone: 'Asia/Shanghai',
      run: { eventGroupId: 'group-1', triggerKey: 'demo.trigger', moduleId: 'demo' }
    })

    const notSwitched = await buildSwitchedAnalysisSnapshot({ ...base, switchedIdentities: [] })
    expect(notSwitched).toBeUndefined()
    const unmatched = await buildSwitchedAnalysisSnapshot({
      ...base, trigger: { ...base.trigger, triggerKey: 'other.trigger' },
      switchedIdentities: [{ capabilityId: 'demo', analysisId: 'demo' }]
    })
    expect(unmatched).toBeUndefined()
    expect(buildSnapshot).toHaveBeenCalledTimes(1)
  })

  it('production switch routes derivatives open-interest messages through the real assembly and matches golden', async () => {
    const goldenDir = join(process.cwd(), 'capabilities/derivatives/analysis/__fixtures__/golden')
    const runJson = JSON.parse(readFileSync(join(goldenDir, 'run.json'), 'utf8')) as Readonly<{
      run: AnalysisRun
      proseLanguage?: 'zh-CN' | 'en-US'
    }>
    const goldenSnapshot = JSON.parse(readFileSync(join(goldenDir, 'snapshot.json'), 'utf8')) as EvidenceSnapshot
    const goldenMessages = JSON.parse(readFileSync(join(goldenDir, 'messages.json'), 'utf8')) as readonly unknown[]
    const withChange = { ...goldenSnapshot, change: computeSnapshotChange({ current: goldenSnapshot }) }
    const registry = createAnalysisHookRegistry()
    for (const hook of assembleAnalysisCapabilityHooks(derivativesAnalysisHookContributions)) registry.register(hook)
    const productDriver = fakeProductDriver() as unknown as AnalysisRunDriver<
      HooksPromptFrozen & { snapshot: EvidenceSnapshot },
      { mark: string },
      { ok: boolean; errorCode?: string }
    >
    const driver = createProductHooksRunDriver({
      registry,
      productDriver,
      now: () => String(runJson.run.queuedAt),
      timeZone: () => 'Asia/Shanghai',
      snapshotOf: frozen => frozen.snapshot,
      promptInputOf: ({ frozen, significanceSignals, spec }) => promptInputForHooks({
        frozen,
        spec,
        timeZone: 'Asia/Shanghai',
        context: {
          profile: resolveAnalysisProfileForTrigger(
            runJson.run.triggerKey,
            analysisProfileTexts,
            (runJson.run.moduleId ?? null) as never
          )
        },
        ...(significanceSignals === undefined ? {} : { significanceSignals })
      }),
      validationResultOf: ({ verdict }) => validationResultForLine(verdict)
    })
    const messages = await driver.buildMessages({
      run: runJson.run,
      frozen: {
        snapshot: goldenSnapshot,
        withChange,
        proseLanguage: runJson.proseLanguage ?? 'zh-CN'
      },
      context: { mark: 'hook' }
    })
    expect(messages).toEqual(goldenMessages)
  })

  it('production switch routes market-watch identities through the real assembly and matches both golden cases', async () => {
    const goldenDir = join(process.cwd(), 'capabilities/market-watch/analysis/__fixtures__/golden')
    const input = JSON.parse(readFileSync(join(goldenDir, 'marketStateGolden.input.json'), 'utf8')) as Readonly<{
      cases: readonly Readonly<{
        id: string
        run: AnalysisRun
        snapshot: EvidenceSnapshot
        proseLanguage: 'zh-CN' | 'en-US'
      }>[]
    }>
    const messagesByCase = JSON.parse(
      readFileSync(join(goldenDir, 'marketStateGolden.messages.pre.json'), 'utf8')
    ) as Readonly<Record<string, readonly unknown[]>>
    const registry = createAnalysisHookRegistry()
    for (const hook of assembleAnalysisCapabilityHooks(marketWatchAnalysisHookContributions)) registry.register(hook)
    const productDriver = fakeProductDriver() as unknown as AnalysisRunDriver<
      HooksPromptFrozen & { snapshot: EvidenceSnapshot },
      { mark: string },
      { ok: boolean; errorCode?: string }
    >
    const driver = createProductHooksRunDriver({
      registry,
      productDriver,
      now: () => '2026-12-21T00:02:00.000Z',
      timeZone: () => 'Asia/Shanghai',
      snapshotOf: frozen => frozen.snapshot,
      promptInputOf: ({ run, frozen, significanceSignals, spec }) => promptInputForHooks({
        frozen,
        spec,
        timeZone: 'Asia/Shanghai',
        context: {
          profile: resolveAnalysisProfileForTrigger(
            run.triggerKey,
            analysisProfileTexts,
            (run.moduleId ?? null) as never
          )
        },
        ...(significanceSignals === undefined ? {} : { significanceSignals })
      }),
      validationResultOf: ({ verdict }) => validationResultForLine(verdict)
    })
    for (const goldenCase of input.cases) {
      const messages = await driver.buildMessages({
        run: goldenCase.run,
        frozen: {
          snapshot: goldenCase.snapshot,
          withChange: goldenCase.snapshot as never,
          proseLanguage: goldenCase.proseLanguage
        },
        context: { mark: 'hook' }
      })
      expect(messages, goldenCase.id).toEqual(messagesByCase[goldenCase.id])
    }
  })

  it('news-switched identity injects news prompt material through the real assembly and matches golden', async () => {
    const goldenDir = join(process.cwd(), 'capabilities/intelligence/analysis/__fixtures__/golden')
    const input = JSON.parse(readFileSync(join(goldenDir, 'input.golden.json'), 'utf8')) as Readonly<{
      run: AnalysisRun
      snapshot: EvidenceSnapshot
      proseLanguage: 'zh-CN' | 'en-US'
      timeZone: string
    }>
    const goldenMessages = JSON.parse(
      readFileSync(join(goldenDir, 'messages.golden.json'), 'utf8')
    ) as readonly unknown[]
    const registry = createAnalysisHookRegistry()
    for (const hook of assembleAnalysisCapabilityHooks(intelligenceAnalysisHookContributions)) registry.register(hook)
    const productDriver = fakeProductDriver() as unknown as AnalysisRunDriver<
      HooksPromptFrozen & { snapshot: EvidenceSnapshot },
      { mark: string },
      { ok: boolean; errorCode?: string }
    >
    const driver = createProductHooksRunDriver({
      registry,
      productDriver,
      now: () => input.snapshot.asOf,
      timeZone: () => input.timeZone,
      getLanguage: async () => input.proseLanguage,
      snapshotOf: frozen => frozen.snapshot,
      promptInputOf: ({ frozen, significanceSignals, spec }) => promptInputForHooks({
        frozen,
        spec,
        timeZone: input.timeZone,
        context: {},
        ...(significanceSignals === undefined ? {} : { significanceSignals })
      }),
      validationResultOf: ({ verdict }) => validationResultForLine(verdict),
      switchedIdentities: [{ capabilityId: 'intelligence', analysisId: 'news-sentiment' }]
    })
    const messages = await driver.buildMessages({
      run: input.run,
      frozen: {
        snapshot: input.snapshot,
        withChange: input.snapshot as never,
        proseLanguage: input.proseLanguage
      },
      context: { mark: 'hook' }
    })
    expect(messages).toEqual(goldenMessages)
  })
})
