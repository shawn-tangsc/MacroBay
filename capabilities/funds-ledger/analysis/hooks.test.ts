import { afterEach, describe, expect, it } from 'vitest'

import type { AnalysisCapabilityHookContribution, AnalysisCapabilityHooks, AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import {
  createAnalysisHookRegistry,
  mergeAnalysisHookSlots,
  selectAnalysisCapabilityHookBase
} from '@platform/ai/analysis-run/run/hookRegistry'

import { fundsLedgerCapabilityManifest } from '../capability.manifest'
import { configureFundsLedgerRuntime } from './capitalSnapshot'
import { fundsLedgerAnalysisHookContributions } from './hooks'

/**
 * 资金面（未羊）能力分析钩子贡献：槽位合并到同身份基础钩子后，
 * 平台按声明解析两条触发键前缀、读可读名/缺口/读数词/两档 profile/对话/署名。
 */
const baseHook = (): AnalysisCapabilityHooks => ({
  capabilityId: 'funds-ledger',
  analysisKind: 'market',
  analysisId: 'capital',
  matchTrigger: () => undefined,
  buildPrompt: async () => ({ promptVersion: 'v1', outputSchemaVersion: 3, sections: [] }),
  buildSnapshot: async () => ({
    id: 'snapshot-1',
    schemaVersion: 3,
    eventGroupId: 'group-1',
    asOf: '2026-01-01T00:00:00.000Z',
    dataCutoff: '2026-01-01T00:00:00.000Z',
    snapshotHash: 'hash-1',
    profileId: 'profile-1',
    facts: [],
    missingDomains: [],
    caveats: [],
    evidenceRefs: [],
    sourceHealth: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    policyVersion: 'v1'
  }),
  validateOutput: () => ({ ok: true, output: {} })
})

/** 收窄 literals 之前先按契约类型取，槽位都是可选的（含本笔未声明的那些）。 */
const contribution: AnalysisCapabilityHookContribution = fundsLedgerAnalysisHookContributions[0]!

afterEach(() => configureFundsLedgerRuntime(undefined))

describe('funds-ledger analysis hook contribution', () => {
  it('在 manifest 里声明 hooks 模块与导出名，贡献身份是 funds-ledger / market / capital', () => {
    expect(fundsLedgerCapabilityManifest.analysis).toEqual({
      hooks: { module: './analysis/hooks.ts', export: 'fundsLedgerAnalysisHookContributions' },
      hooksSwitch: { module: './analysis/hooksSwitch.ts', export: 'fundsLedgerAnalysisHooksSwitch' }
    })
    expect(fundsLedgerCapabilityManifest.version).toBeGreaterThanOrEqual(9)
    expect(fundsLedgerAnalysisHookContributions).toHaveLength(1)
    expect(contribution).toMatchObject({
      capabilityId: 'funds-ledger',
      analysisKind: 'market',
      analysisId: 'capital'
    })
  })

  it('两条触发键前缀由注册表按最长前缀解析，分类与模块 id 正确', () => {
    const registry = createAnalysisHookRegistry()
    registry.register(mergeAnalysisHookSlots(baseHook(), contribution))

    expect(registry.triggerOriginOf({ triggerKey: 'signal.capital.stablecoin-flow-7d' })).toMatchObject({
      category: 'funds',
      matchedPrefix: 'signal.capital.',
      moduleId: 'capital'
    })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.etf-flows.etf-flow-anomaly' })).toMatchObject({
      category: 'marketFlows',
      matchedPrefix: 'signal.etf-flows.',
      moduleId: 'etf-flows'
    })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.open-interest.drop' })).toBeUndefined()
  })

  it('可读名、缺口与读数词都来自包内词表', async () => {
    const slots = contribution.slots
    const readable = await slots.readableNames?.({} as never)
    expect(readable?.metric?.['etf-net-flow-usd']?.['zh-CN']).toBe('ETF 净流入')
    expect(readable?.subject?.stablecoins?.['zh-CN']).toBe('稳定币')
    expect(readable?.caveat?.['etf-unavailable']?.['zh-CN']).toBe('ETF 数据不可用')

    const caveats = await slots.caveats?.({} as never) ?? []
    expect(caveats.map((item) => item.code)).toEqual(['etf-unavailable'])
    const contextMetrics = await slots.contextMetrics?.({} as never) ?? []
    const metricCodes = contextMetrics.map((item) => item.code)
    expect(metricCodes).toEqual([
      'current-usd', 'change-1d-usd', 'change-7d-usd', 'change-30d-usd',
      'etf-net-flow-usd', 'etf-net-flow-3d-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd'
    ])
    for (const metric of contextMetrics) {
      expect(metric.factIds).toEqual([metric.code])
    }
  })

  it('两份 profile、对话档位与未羊署名', () => {
    const slots = contribution.slots
    expect(slots.profiles?.map((item) => item.id)).toEqual(['capital', 'capital-quiet'])
    expect(slots.profiles?.[0]).toMatchObject({
      triggerKeys: ['signal.capital.', 'signal.etf-flows.'],
      moduleIds: ['capital', 'etf-flows']
    })
    expect(slots.profiles?.[1]?.triggerKeys).toBeUndefined()
    expect((slots.dialogue?.profiles ?? []).map(profile => typeof profile === 'string' ? profile : profile.id)).toEqual(['capital', 'capital-quiet'])
    expect(slots.agentRole?.({} as never)).toMatchObject({ agentId: 'zodiac-goat', roleKey: 'capital' })
  })

  it('base 四项齐：合并后取代基础钩子，全部方法都来自能力贡献', async () => {
    const fallback = baseHook()
    expect(contribution.base?.matchTrigger).toBeDefined()
    expect(contribution.base?.buildPrompt).toBeDefined()
    expect(contribution.base?.validateOutput).toBeDefined()
    expect(contribution.base?.buildSnapshot).toBeDefined()
    expect(contribution.base?.buildWorkRecord).toBeDefined()

    const selected = selectAnalysisCapabilityHookBase(fallback, contribution)
    expect(selected.matchTrigger({ triggerKey: 'signal.capital.stablecoin-flow-7d' })).toMatchObject({
      capabilityId: 'funds-ledger',
      analysisKind: 'market',
      analysisId: 'capital',
      profileId: 'capital'
    })
    expect(selected.matchTrigger({ triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })).toBeUndefined()
    expect(selected.buildSnapshot).not.toBe(fallback.buildSnapshot)
    expect(selected.validateOutput).not.toBe(fallback.validateOutput)
    expect(selected.buildWorkRecord).toBe(contribution.base?.buildWorkRecord)
    const merged = mergeAnalysisHookSlots({ ...fallback, ...selected }, contribution)
    const spec = await merged.buildPrompt({
      run: {
        id: 'mi-ar-1', analysisKind: 'market', triggerKey: 'signal.capital.stablecoin-flow-7d',
        queuedAt: '2026-12-01T00:00:00.000Z', eventGroupId: 'mi-eg-1'
      } as never,
      now: '2026-12-01T00:00:00.000Z',
      timeZone: 'UTC',
      getLanguage: async () => 'zh-CN'
    })
    expect(spec.profileId).toBe('capital')
    expect(spec.promptVersion).toBe('capital-v1')
  })

  it('按「不确定先不做」不声明资金面专属 contentChecks / selfReview / decideRun', () => {
    const slots = contribution.slots
    expect(slots.contentChecks).toBeUndefined()
    expect(slots.selfReview).toBeUndefined()
    expect(slots.decideRun).toBeUndefined()
  })

  it('运行期：base 四方法经合并进 AnalysisHookRegistry，身份/认领/snapshot/validate 都由能力实现接管', async () => {
    const registry = createAnalysisHookRegistry()
    const fallback = baseHook()
    const mergedBase: AnalysisCapabilityHooks = { ...fallback, ...selectAnalysisCapabilityHookBase(fallback, contribution) }
    registry.register(mergeAnalysisHookSlots(mergedBase, contribution))
    const registered = registry.definitions()
    expect(registered).toHaveLength(1)
    expect(registered[0]).toMatchObject({
      capabilityId: 'funds-ledger',
      analysisKind: 'market',
      analysisId: 'capital'
    })

    expect(registry.resolve({ triggerKey: 'signal.capital.stablecoin-flow-7d', moduleId: 'capital' })?.match)
      .toMatchObject({ capabilityId: 'funds-ledger', analysisKind: 'market', analysisId: 'capital', profileId: 'capital' })
    expect(registry.resolve({ triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })).toBeUndefined()

    const hooks = registered[0]!
    const context: AnalysisRunContext = {
      run: {
        id: 'mi-ar-1', eventGroupId: 'mi-eg-1', triggerKey: 'signal.capital.stablecoin-flow-7d',
        moduleId: 'capital', analysisKind: 'market', queuedAt: '2026-12-20T00:00:00.000Z'
      } as never,
      now: '2026-12-20T00:00:00.000Z',
      timeZone: 'Asia/Shanghai'
    }

    await expect(hooks.buildSnapshot(context)).rejects.toThrow('analysis-read-runtime-unconfigured')
    configureFundsLedgerRuntime({
      now: () => context.now,
      idFactory: () => 'mi-es-runtime-1',
      readPorts: {
        get: <T = unknown>(id: string): T | undefined => {
          if (id === 'funds-ledger') {
            return { queryCapitalConditionsSnapshot: async () => ({ state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' }) } as T
          }
          if (id === 'market-watch') return { queryCrossAssetSnapshot: async () => undefined } as T
          return undefined
        }
      }
    })
    const snapshot = await hooks.buildSnapshot(context)
    expect(snapshot).toMatchObject({ id: 'mi-es-runtime-1', eventGroupId: 'mi-eg-1', profileId: 'crypto-market-analysis-v1' })
    expect(snapshot.facts).toEqual([])
    expect(snapshot.missingDomains).toContain('capital')

    await expect(hooks.validateOutput({ ...context, snapshot, output: {} })).resolves.toMatchObject({
      ok: false,
      errorCode: 'analysis-invalid-output-schema'
    })
  })
})
