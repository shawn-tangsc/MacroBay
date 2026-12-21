import { afterEach, describe, expect, it } from 'vitest'

import type {
  AnalysisCapabilityHooks,
  AnalysisRunContext,
  AnalysisValidateContext
} from '@platform/ai/analysis-run/contracts/hooks'
import {
  createAnalysisHookRegistry,
  mergeAnalysisHookSlots,
  selectAnalysisCapabilityHookBase
} from '@platform/ai/analysis-run/run/hookRegistry'
import { observation } from '@capabilities/shared-contracts'
import { configureEventWatchRuntime, type EventWatchRuntimePorts } from './calendarSnapshot'
import { eventWatchPlatformPortsOf } from './__fixtures__/eventWatchPlatformPorts'
import { eventWatchAnalysisHookContributions } from './hooks'

const AS_OF = '2026-12-20T00:00:00.000Z'

function fallbackHooks(): AnalysisCapabilityHooks {
  return {
    capabilityId: 'event-watch',
    analysisKind: 'market',
    analysisId: 'macro-calendar',
    matchTrigger: () => undefined,
    buildPrompt: async () => {
      throw new Error('fallback prompt must not be used')
    },
    buildSnapshot: async () => {
      throw new Error('fallback snapshot must not be used')
    },
    validateOutput: () => {
      throw new Error('fallback validate must not be used')
    }
  }
}

function context(triggerKey = 'signal.macro-calendar.release-initial'): AnalysisRunContext {
  return {
    run: {
      id: 'mi-ar-1',
      analysisKind: 'market',
      moduleId: 'macro-calendar',
      eventGroupId: 'mi-eg-1',
      triggerKey,
      triggerEventKey: 'US.CPI.RELEASE.2026-M08'
    } as never,
    now: AS_OF,
    timeZone: 'Asia/Shanghai',
    getLanguage: async () => 'zh-CN'
  }
}

afterEach(() => configureEventWatchRuntime(undefined))

describe('event-watch base 四方法经 AnalysisHookRegistry 合并后的运行期可用性', () => {
  it('身份、触发认领、prompt、snapshot 与 validate 都从能力 base 走通', async () => {
    const contribution = eventWatchAnalysisHookContributions[0]!
    const selected = selectAnalysisCapabilityHookBase(fallbackHooks(), contribution)
    expect(selected.matchTrigger).toBe(contribution.base?.matchTrigger)
    expect(selected.buildPrompt).toBe(contribution.base?.buildPrompt)
    expect(selected.buildSnapshot).toBe(contribution.base?.buildSnapshot)
    expect(selected.validateOutput).toBe(contribution.base?.validateOutput)

    const hooks = mergeAnalysisHookSlots({
      capabilityId: 'event-watch',
      analysisKind: 'market',
      analysisId: 'macro-calendar',
      ...selected
    }, contribution)
    const registry = createAnalysisHookRegistry()
    registry.register(hooks)

    expect(registry.resolve({ triggerKey: 'signal.macro-calendar.release-initial' })?.hooks).toMatchObject({
      capabilityId: 'event-watch',
      analysisKind: 'market',
      analysisId: 'macro-calendar'
    })
    expect(registry.resolve({ triggerKey: 'calendar.refresh' })?.hooks).toMatchObject({
      analysisKind: 'market',
      analysisId: 'macro-calendar'
    })
    expect(registry.resolve({ triggerKey: 'signal.market-state.sharp-move-btc' })).toBeUndefined()
    expect(registry.triggerOriginOf({ triggerKey: 'calendar.refresh' })).toMatchObject({
      category: 'macroRelease',
      matchedPrefix: 'calendar.refresh',
      moduleId: 'macro-calendar'
    })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.macro-calendar.release-initial' })).toMatchObject({
      category: 'macroRelease',
      matchedPrefix: 'signal.macro-calendar.',
      moduleId: 'macro-calendar'
    })

    const resolved = registry.resolve({ triggerKey: 'signal.macro-calendar.release-initial' })!.hooks
    const prompt = await resolved.buildPrompt(context())
    expect(prompt).toMatchObject({
      profileId: 'calendar-event',
      promptVersion: '08-macro-calendar@1',
      skillVersion: 'calendar-broadcast-skill-v1',
      outputSchemaVersion: 3
    })
    expect(prompt.sections).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'guide' }),
      expect.objectContaining({ id: 'questions' })
    ]))
    expect(prompt.sections?.some(section => section.id === 'rules')).toBe(false)
    expect(prompt.systemRules?.some(rule => rule.includes('calendarEventKey'))).toBe(true)

    const legacyRuntime: EventWatchRuntimePorts = {
      now: () => AS_OF,
      idFactory: () => 'mi-es-runtime-assert',
      schemaVersion: 3,
      policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
      reads: {
        queryMarketCalendarMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' }) as never,
        projectOtherDomains: ({ observations, caveats }) => {
          observations.capital = observation('unavailable', 'unavailable', 0, 0, ['query-unavailable'])
          observations.sentiment = observation('unavailable', 'unavailable', 0, 0, ['query-unavailable'])
          observations.funding = observation('unavailable', 'unavailable', 0, 0, ['futures-crowding-not-configured'])
          observations['cross-asset'] = observation('not-comparable', 'missing', 0, 0, ['cross-asset-read-failed', 'not-comparable'])
          caveats.add('cross-asset-read-failed')
        },
        getEventGroup: () => ({ eventRefs: [], groupType: 'macro' }),
        listSnapshots: () => []
      }
    }
    configureEventWatchRuntime(eventWatchPlatformPortsOf(legacyRuntime))
    const snapshot = await resolved.buildSnapshot(context())
    expect(snapshot).toMatchObject({
      id: 'mi-es-runtime-assert',
      eventGroupId: 'mi-eg-1',
      profileId: 'crypto-market-analysis-v1',
      schemaVersion: 3,
      policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
    })
    expect(snapshot.caveats).toEqual(expect.arrayContaining([
      'macro-calendar-unavailable', 'source-health-unavailable'
    ]))

    const verdict = await resolved.validateOutput({
      ...context(),
      snapshot,
      output: {}
    } as AnalysisValidateContext)
    expect(verdict).toMatchObject({ ok: false, errorCode: 'analysis-invalid-output-schema' })
  })
})
