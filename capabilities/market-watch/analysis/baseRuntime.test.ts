import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AnalysisCapabilityHooks, AnalysisRunContext, AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'
import { createAnalysisHookRegistry, mergeAnalysisHookSlots, selectAnalysisCapabilityHookBase } from '@platform/ai/analysis-run/run/hookRegistry'
import { configureMarketWatchRuntime } from './marketStateSnapshot'
import { marketWatchAnalysisHookContributions } from './hooks'
import { unifiedRuntimePorts } from './__fixtures__/unifiedRuntimePorts'

vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

const AS_OF = '2026-12-20T00:00:00.000Z'

function fallbackHooks(): AnalysisCapabilityHooks {
  return {
    capabilityId: 'market-watch',
    analysisKind: 'market',
    analysisId: 'market-state',
    matchTrigger: () => undefined,
    buildPrompt: async () => ({ promptVersion: 'fallback', outputSchemaVersion: 3, sections: [] }),
    buildSnapshot: async () => {
      throw new Error('fallback snapshot must not be used')
    },
    validateOutput: () => ({ ok: true, output: {} })
  }
}

function context(triggerKey = 'signal.market-state.sharp-move-btc'): AnalysisRunContext {
  return {
    run: { id: 'mi-ar-1', analysisKind: 'market', moduleId: 'market-state', eventGroupId: 'mi-eg-1', triggerKey } as never,
    now: AS_OF,
    timeZone: 'Asia/Shanghai',
    getLanguage: async () => 'zh-CN'
  }
}

afterEach(() => configureMarketWatchRuntime(undefined))

describe('market-watch base 四方法经 AnalysisHookRegistry 合并后的运行期可用性', () => {
  it('身份、触发认领、prompt、snapshot 与 validate 都从能力 base 走通', async () => {
    const contribution = marketWatchAnalysisHookContributions[0]!
    const selected = selectAnalysisCapabilityHookBase(fallbackHooks(), contribution)
    const hooks = mergeAnalysisHookSlots({
      capabilityId: 'market-watch', analysisKind: 'market', analysisId: 'market-state', ...selected
    }, contribution)
    const registry = createAnalysisHookRegistry()
    registry.register(hooks)

    expect(registry.resolve({ triggerKey: 'signal.market-state.sharp-move-btc' })?.hooks).toMatchObject({
      capabilityId: 'market-watch', analysisKind: 'market', analysisId: 'market-state'
    })
    expect(registry.resolve({ triggerKey: 'schedule.asia.open' })).toBeUndefined()
    expect(registry.triggerOriginOf({ triggerKey: 'market-state.weekly.2026-W51' })).toMatchObject({
      category: 'market-state-weekly', moduleId: 'market-state'
    })

    const resolved = registry.resolve({ triggerKey: 'signal.market-state.sharp-move-btc' })!.hooks
    const prompt = await resolved.buildPrompt(context())
    expect(prompt).toMatchObject({
      profileId: 'market-state',
      promptVersion: 'market-state-v1',
      sections: expect.any(Array)
    })

    const dataDir = mkdtempSync(join(tmpdir(), 'mw-base-runtime-'))
    try {
      configureMarketWatchRuntime(unifiedRuntimePorts({
        dataDir, asOf: AS_OF, newId: () => 'runtime-assert'
      }))
      const snapshot = await resolved.buildSnapshot(context())
      expect(snapshot).toMatchObject({
        id: 'mi-es-runtime-assert',
        eventGroupId: 'mi-eg-1',
        profileId: 'crypto-market-analysis-v1'
      })

      const verdict = await resolved.validateOutput({
        ...context(),
        snapshot,
        output: {}
      } as AnalysisValidateContext)
      expect(verdict).toMatchObject({ ok: false, errorCode: 'analysis-invalid-output-schema' })
    } finally {
      configureMarketWatchRuntime(undefined)
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
