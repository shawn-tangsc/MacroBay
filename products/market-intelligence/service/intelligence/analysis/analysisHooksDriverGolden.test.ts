import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { derivativesAnalysisHookContributions } from '@capabilities/derivatives'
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

import { analysisModelVocabulary } from './analysisModelVocabulary'
import { isMarketReactionFact, marketReactionFactCoverageIncomplete } from './analysisConstants'

const goldenDir = join(process.cwd(), 'capabilities/derivatives/analysis/__fixtures__/golden')
const readJson = <T>(name: string): T => JSON.parse(readFileSync(join(goldenDir, name), 'utf8')) as T
const runJson = readJson<Readonly<{ run: AnalysisRun; proseLanguage?: 'zh-CN' | 'en-US' }>>('run.json')
const snapshot = readJson<EvidenceSnapshot>('snapshot.json')
const messages = readJson<readonly Readonly<{ role: string; content: string }>[]>('messages.json')
const validateCases = readJson<Readonly<{ cases: readonly Readonly<{ name: string; raw: string; verdict: unknown }>[] }>>('validateOutput.json')
const golden: AnalysisGoldenFixture = {
  identity: { capabilityId: 'derivatives', analysisKind: 'market', analysisId: 'open-interest' },
  input: { run: runJson.run, snapshot, proseLanguage: runJson.proseLanguage },
  expected: { messages, validateOutput: validateCases.cases }
}
const messageComparison = JSON.parse(readFileSync(join(
  process.cwd(),
  'platform/ai/analysis-run/prompt/__fixtures__/golden/derivatives-open-interest.messages.comparison.json'
), 'utf8')) as Readonly<{
  userPayloadByteEqual: boolean
  removedSystemLines: readonly string[]
  addedSystemLines: readonly string[]
}>
const run = runJson.run
const asOf = String(run.queuedAt)
const snapshotWithChange = {
  ...snapshot,
  change: computeSnapshotChange({ current: snapshot })
}

describe('S2 derivatives hooks 驱动 golden 对拍', () => {
  it('createHooksAnalysisRunDriver 的 user 载荷与 validateOutput 与切前 golden 相等（system 段差异见报告）', async () => {
    const registry = createAnalysisHookRegistry()
    for (const hook of assembleAnalysisCapabilityHooks(derivativesAnalysisHookContributions)) registry.register(hook)
    const driver = createHooksAnalysisRunDriver(registry, {
      now: () => asOf,
      timeZone: () => 'Asia/Shanghai',
      resolveModelGate: async () => ({ state: 'proceed', model: null }),
      freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
      prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
      snapshotOf: () => snapshot,
      promptInputOf: () => ({
        snapshot: snapshotWithChange as never,
        language: runJson.proseLanguage ?? 'zh-CN',
        vocabulary: analysisModelVocabulary,
        callbacks: {
          isMarketReactionFact: fact => isMarketReactionFact(fact),
          marketReactionFactCoverageIncomplete: fact => marketReactionFactCoverageIncomplete(fact),
          calendarEventKeyOfEvidenceRef: evidenceRefId => evidenceRefId?.startsWith('macro-calendar:') === true
            ? eventKeyOfEvidenceRef(evidenceRefId)
            : null
        }
      }),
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
      })
    })
    expect(report.messages.userPayloadEqual).toBe(true)
    expect(report.validateOutput.every(item => item.equal)).toBe(true)
    // S1 平台渲染层的中性角色声明/通用骨架与切前产品 system 段仍有差异，逐行差异按对照表固定，待架构师签。
    expect(report.messages.systemEqual).toBe(false)
    expect(report.messages.removedSystemLines).toEqual(messageComparison.removedSystemLines)
    expect(report.messages.addedSystemLines).toEqual(messageComparison.addedSystemLines)
    expect(messageComparison.userPayloadByteEqual).toBe(true)
  })
})
