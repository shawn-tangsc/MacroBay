import { describe, expect, it } from 'vitest'

import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { AnalysisCapabilityHooks, AnalysisHookRegistry } from '../contracts/hooks'
import type { AnalysisSessionProfile } from '../contracts/sessionDialogue'
import { createHooksSessionDialogueDriver } from './sessionDialogueDriver'

const asOf = '2026-01-01T00:00:00.000Z'

const snapshot: EvidenceSnapshot = {
  id: 'snapshot-1', schemaVersion: 3, eventGroupId: 'group-1', asOf, dataCutoff: asOf,
  snapshotHash: 'hash', profileId: 'profile-1', facts: [], missingDomains: [], caveats: [],
  evidenceRefs: [], sourceHealth: [], createdAt: asOf, policyVersion: 'policy.v1'
}

const profile: AnalysisSessionProfile = {
  id: 'session-open',
  questions: [{ id: 'previous', zh: '上一问', en: 'Previous', shape: 'prose', fatal: true, metrics: [] }],
  narrative: { labels: 'session-open', sections: [{ key: 'previous', from: ['previous'] }] },
  planQuestionId: 'plan',
  chipQuestionId: 'chip'
}

const hooks: AnalysisCapabilityHooks = {
  capabilityId: 'market-open',
  analysisKind: 'market',
  analysisId: 'session-open',
  matchTrigger: () => undefined,
  buildPrompt: async () => ({ promptVersion: 'v1', outputSchemaVersion: 3, sections: [] }),
  buildSnapshot: async () => snapshot,
  validateOutput: async () => ({ ok: true, output: {} }),
  dialogue: {
    profiles: [profile],
    zodiacProfile: [{ zodiacKey: 'scheduledOpen', profileId: 'session-open' }]
  }
}

const registry: AnalysisHookRegistry = {
  register: () => undefined,
  definitions: () => [hooks],
  matches: () => [],
  resolve: () => undefined,
  triggerOriginOf: () => undefined
}

const ports = {
  now: () => asOf,
  timeZone: () => 'UTC',
  timeoutMs: 1_000,
  metricName: (metric: string) => metric,
  directionTerms: ['偏多', '偏空']
}

describe('createHooksSessionDialogueDriver', () => {
  it('selects a profile from the registered capability dialogue declarations', () => {
    const driver = createHooksSessionDialogueDriver(registry, ports)
    expect(driver.profileFor({ zodiacKey: 'scheduledOpen' })).toBe(profile)
    expect(driver.profileFor({ triggerKey: 'manual.refresh' })).toBeUndefined()
  })

  it('fails with a named error when the selected profile is not declared', async () => {
    const driver = createHooksSessionDialogueDriver(registry, ports)
    await expect(driver.run({
      runId: 'run-1',
      asOf,
      profileId: 'missing-profile',
      facts: [],
      evidenceRefs: [],
      language: 'zh-CN'
    })).rejects.toThrow('analysis-session-profile-missing:missing-profile')
  })

  it('未声明 chip/plan 题的 profile 不产出 direction 与 sessionPlan', async () => {
    const proseProfile: AnalysisSessionProfile = {
      id: 'session-open',
      questions: [
        { id: 'previous', zh: '上一问', en: 'Previous', shape: 'prose', fatal: true, metrics: [] },
        { id: 'plan', zh: '什么情况下改口', en: 'When the call changes', shape: 'prose', fatal: false, metrics: [] }
      ],
      narrative: {
        labels: 'session-open',
        sections: [{ key: 'previous', from: ['previous'] }, { key: 'plan', from: ['plan'] }]
      },
      summaryFrom: 'previous'
    }
    const proseRegistry: AnalysisHookRegistry = {
      ...registry,
      definitions: () => [{ ...hooks, dialogue: { profiles: [proseProfile], zodiacProfile: [{ zodiacKey: 'scheduledOpen', profileId: 'session-open' }] } }]
    }
    const driver = createHooksSessionDialogueDriver(proseRegistry, ports)
    const outcome = await driver.run({
      runId: 'run-prose',
      asOf,
      profileId: 'session-open',
      facts: [],
      evidenceRefs: [],
      language: 'zh-CN',
      invokeText: async () => ({ ok: true, text: '如果 OI 转减再改口。' })
    })
    expect(outcome.kind).toBe('ok')
    if (outcome.kind !== 'ok') return
    expect(Object.hasOwn(outcome.narrative, 'direction')).toBe(false)
    expect(Object.hasOwn(outcome, 'sessionPlan')).toBe(false)
  })
})
