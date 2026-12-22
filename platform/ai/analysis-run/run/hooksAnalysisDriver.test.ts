import { describe, expect, it } from 'vitest'

import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { AnalysisCapabilityHooks } from '../contracts/hooks'
import type { AnalysisRun } from '../contracts/analysisRun'
import type { MarketAnalysisReadableNames } from '../contracts/analysisReadableText'
import { createAnalysisHookRegistry } from './hookRegistry'
import { createHooksAnalysisRunDriver } from './hooksAnalysisDriver'

const asOf = '2026-10-06T00:00:00.000Z'
const run: AnalysisRun = {
  id: 'run-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'group-1', snapshotId: 'snapshot-1',
  snapshotHash: 'hash', analysisPhase: 'initial', triggerKey: 'manual.refresh', idempotencyKey: 'key',
  status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null,
  validationMode: null, policyVersion: 'policy', promptVersion: 'v1', skillVersion: 's1', outputSchemaVersion: 1,
  jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, queuedAt: asOf,
  startedAt: null, completedAt: null
}

const snapshot: EvidenceSnapshot = {
  id: 'snapshot-1', schemaVersion: 3, eventGroupId: 'group-1', asOf, dataCutoff: asOf, snapshotHash: 'hash',
  profileId: 'profile-1', facts: [], missingDomains: [], caveats: [], evidenceRefs: [], sourceHealth: [],
  createdAt: asOf, policyVersion: 'policy.v1'
}

const vocabulary: MarketAnalysisReadableNames = {
  domain: {}, metric: {}, subject: {}, eventName: {}, lifecycleState: {},
  positioningState: {}, fearGreedBand: {}, comparability: {}, caveat: {}, term: {}
}

const hooks: AnalysisCapabilityHooks = {
  capabilityId: 'demo', analysisKind: 'market', analysisId: 'demo',
  matchTrigger: input => input.triggerKey === 'manual.refresh'
    ? { capabilityId: 'demo', analysisKind: 'market', analysisId: 'demo' }
    : undefined,
  buildPrompt: async () => ({
    profileId: 'profile-1', promptVersion: 'v1', outputSchemaVersion: 3,
    sections: [{ id: 'profile', text: '题面。' }]
  }),
  buildSnapshot: async () => snapshot,
  validateOutput: async input => ({ ok: true, output: input.output })
}

describe('hooks-driven analysis run driver', () => {
  it('builds messages through the registered base.buildPrompt and platform renderer', async () => {
    const registry = createAnalysisHookRegistry()
    registry.register(hooks)
    const driver = createHooksAnalysisRunDriver(registry, {
      now: () => asOf,
      timeZone: () => 'UTC',
      resolveModelGate: async () => ({ state: 'proceed', model: null }),
      freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
      prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
      snapshotOf: () => snapshot,
      promptInputOf: () => ({
        snapshot,
        language: 'zh-CN',
        vocabulary,
        callbacks: {
          isMarketReactionFact: () => false,
          marketReactionFactCoverageIncomplete: () => false,
          calendarEventKeyOfEvidenceRef: () => null
        }
      }),
      validationResultOf: ({ verdict }) => verdict,
      isRepairable: () => false,
      isContentRule: () => false,
      repairMessages: () => [],
      finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
      persist: async () => undefined
    })
    const messages = await driver.buildMessages({ run, frozen: {}, context: {} })
    expect(messages).toHaveLength(2)
    expect(String(messages[0]!.content)).toContain('你是数字货币市场分析器。')
    expect(String(messages[0]!.content)).toContain('共享硬规则')
  })

  it('validates through the registered base.validateOutput and maps the verdict', async () => {
    const registry = createAnalysisHookRegistry()
    registry.register(hooks)
    const driver = createHooksAnalysisRunDriver(registry, {
      now: () => asOf,
      timeZone: () => 'UTC',
      resolveModelGate: async () => ({ state: 'proceed', model: null }),
      freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
      prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
      snapshotOf: () => snapshot,
      promptInputOf: () => ({
        snapshot,
        language: 'zh-CN',
        vocabulary,
        callbacks: {
          isMarketReactionFact: () => false,
          marketReactionFactCoverageIncomplete: () => false,
          calendarEventKeyOfEvidenceRef: () => null
        }
      }),
      validationResultOf: ({ verdict }) => verdict,
      isRepairable: () => false,
      isContentRule: () => false,
      repairMessages: () => [],
      finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
      persist: async () => undefined
    })
    const result = await driver.validateOutput({ run, frozen: {}, context: {}, raw: '{}', settleContent: false })
    expect(result).toEqual({ ok: true, output: {} })
    const invalid = await driver.validateOutput({ run, frozen: {}, context: {}, raw: 'not-json', settleContent: false })
    expect(invalid).toMatchObject({ ok: false, errorCode: 'analysis-invalid-json' })
  })

  it('forwards settleContent to hooks.validateOutput and keeps contentNotes on the settled verdict', async () => {
    const seen: Array<boolean | undefined> = []
    const settleHooks: AnalysisCapabilityHooks = {
      ...hooks,
      validateOutput: async input => {
        seen.push(input.settleContent)
        return input.settleContent === true
          ? { ok: true, output: input.output, contentNotes: [{ rule: 'content-rule', detail: 'value' }] }
          : { ok: false, errorCode: 'content-rejected', detailCode: 'content-rejected', rule: 'content-rule' }
      }
    }
    const registry = createAnalysisHookRegistry()
    registry.register(settleHooks)
    const driver = createHooksAnalysisRunDriver(registry, {
      now: () => asOf,
      timeZone: () => 'UTC',
      resolveModelGate: async () => ({ state: 'proceed', model: null }),
      freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
      prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
      snapshotOf: () => snapshot,
      promptInputOf: () => ({
        snapshot,
        language: 'zh-CN',
        vocabulary,
        callbacks: {
          isMarketReactionFact: () => false,
          marketReactionFactCoverageIncomplete: () => false,
          calendarEventKeyOfEvidenceRef: () => null
        }
      }),
      validationResultOf: ({ verdict }) => verdict,
      isRepairable: () => false,
      isContentRule: () => false,
      repairMessages: () => [],
      finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
      persist: async () => undefined
    })
    const first = await driver.validateOutput({ run, frozen: {}, context: {}, raw: '{}', settleContent: false })
    expect(first).toMatchObject({ ok: false, errorCode: 'content-rejected', rule: 'content-rule' })
    const settled = await driver.validateOutput({ run, frozen: {}, context: {}, raw: '{}', settleContent: true })
    expect(settled).toEqual({ ok: true, output: {}, contentNotes: [{ rule: 'content-rule', detail: 'value' }] })
    expect(seen).toEqual([false, true])
  })

  it('asks the matched capability earlyDialogue hook before the injected port', async () => {
    const hookOutcome = {
      state: 'ok' as const,
      validated: { ok: true as const, output: {} },
      invocation: { ok: true as const, output: {}, providerId: 'p', modelId: 'm', trace: { taskId: 'run-1', durationMs: 0 } }
    }
    const registry = createAnalysisHookRegistry()
    registry.register({ ...hooks, earlyDialogue: async () => hookOutcome })
    const driver = createHooksAnalysisRunDriver(registry, {
      now: () => asOf,
      timeZone: () => 'UTC',
      resolveModelGate: async () => ({ state: 'proceed', model: null }),
      freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
      prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
      snapshotOf: () => snapshot,
      promptInputOf: () => ({
        snapshot,
        language: 'zh-CN',
        vocabulary,
        callbacks: {
          isMarketReactionFact: () => false,
          marketReactionFactCoverageIncomplete: () => false,
          calendarEventKeyOfEvidenceRef: () => null
        }
      }),
      validationResultOf: ({ verdict }) => verdict,
      isRepairable: () => false,
      isContentRule: () => false,
      repairMessages: () => [],
      finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
      persist: async () => undefined,
      tryEarlyDialogue: async () => ({ state: 'failed', errorCode: 'port-called' })
    })
    const result = await driver.tryEarlyDialogue!({ run, frozen: {}, context: {}, laneHeld: false, model: null })
    expect(result).toEqual(hookOutcome)
  })
})
