import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { compareGoldenMessages } from '@platform/ai/analysis-run/run/goldenConformance'
import { assembleAnalysisCapabilityHooks, createAnalysisHookRegistry } from '@platform/ai/analysis-run/run/hookRegistry'
import { createHooksAnalysisRunDriver } from '@platform/ai/analysis-run/run/hooksAnalysisDriver'

import { intelligenceAnalysisHookContributions } from './hooks'
import { isCalendarFact, isMarketReading } from './analysisNewsReadingPredicate'
import { buildNewsSentimentPrompt } from './newsSentimentBase'
import { selectNewsPromptFacts } from './newsPromptSlice'
import { newsObservedAtText } from './newsTimeText'

/**
 * S2 切前独立对拍（§4.1.15）：走平台 `createHooksAnalysisRunDriver`，而不是直接调能力/旧渲染函数。
 *
 * 平台 `platform/ai/analysis-run/prompt/buildPrompt.ts` 已按 `outputSchemaVersion: 1` 补 news 分支；
 * `messages.comparison.json` 的切前差异已清零（exact/systemEqual/userPayloadEqual 全为 true）。
 * 快照对拍见 `newsSentimentSnapshot.test.ts`。
 */

const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const readGolden = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

const input = readGolden<Readonly<Record<string, any>>>('input.golden.json')
const messagesGolden = readGolden<readonly Readonly<{ role: string; content: string }>[]>('messages.golden.json')
const validateGolden = readGolden<readonly Readonly<{ name: string; raw: unknown; verdict: Record<string, any> }>[]>('validate.golden.json')
const comparison = readGolden<Readonly<{
  messages: Readonly<{
    exact: boolean
    systemEqual: boolean
    userPayloadEqual: boolean
    oldSystemLineCount: number
    actualSystemLineCount: number
    capabilityRuleLines: readonly string[]
    capabilityRuleLineIndices: readonly number[]
    capabilityRuleBlockContiguousInActual: boolean
    removedSystemLines: readonly string[]
    addedSystemLines: readonly string[]
    goldenUserKeys: readonly string[]
    actualUserKeys: readonly string[]
    goldenFactsCount: number
    actualFactsCount: number
  }>
  validateOutput: Readonly<{ allEqual: boolean; cases: readonly Readonly<{ name: string; equal: boolean }>[] }>
}>>('messages.comparison.json')

function createDriver() {
  const registry = createAnalysisHookRegistry()
  for (const hook of assembleAnalysisCapabilityHooks(intelligenceAnalysisHookContributions)) registry.register(hook)
  const driver = createHooksAnalysisRunDriver(registry, {
    now: () => input.snapshot.asOf,
    timeZone: () => input.timeZone,
    getLanguage: async () => input.proseLanguage,
    resolveModelGate: async () => ({ state: 'proceed', model: null }),
    freezeEvidence: async () => ({ state: 'failed', failureCode: 'unused' }),
    prepareContext: async () => ({ state: 'failed', errorCode: 'unused' }),
    snapshotOf: () => input.snapshot,
    promptInputOf: () => ({
      snapshot: input.snapshot,
      language: input.proseLanguage,
      vocabulary: input.vocabulary,
      callbacks: {
        isMarketReactionFact: () => false,
        marketReactionFactCoverageIncomplete: () => false,
        calendarEventKeyOfEvidenceRef: () => null
      },
      news: {
        facts: selectNewsPromptFacts({
          facts: input.snapshot.facts ?? [],
          asOf: input.snapshot.asOf,
          ...(input.snapshot.trigger === undefined ? {} : { trigger: input.snapshot.trigger }),
          citableEvidenceRefIds: (input.snapshot.evidenceRefs ?? []).map((ref: { evidenceRefId: string }) => ref.evidenceRefId)
        }).facts,
        isMarketFact: isMarketReading,
        isCalendarFact,
        observedAtText: (fact: Readonly<{ observedAt: string | null }>) => newsObservedAtText(fact, {
          timeZone: input.timeZone,
          language: input.proseLanguage
        })
      }
    }),
    validationResultOf: ({ verdict }: Readonly<{ verdict: unknown }>) => verdict,
    isRepairable: () => false,
    isContentRule: () => false,
    repairMessages: () => [],
    finalizeValidation: async () => ({ state: 'failed', errorCode: 'unused' }),
    persist: async () => undefined
  } as never)
  return { registry, driver }
}

describe('intelligence S2 切前独立对拍（createHooksAnalysisRunDriver）', () => {
  it('buildMessages：system/user 与切前 golden 逐字节相等，能力 systemRules 连续原文出现', async () => {
    const { driver } = createDriver()
    const messages = await driver.buildMessages({ run: input.run, frozen: {}, context: {} } as never)
    const report = compareGoldenMessages(messages as never, messagesGolden)
    expect(report.exact).toBe(comparison.messages.exact)
    expect(report.systemEqual).toBe(comparison.messages.systemEqual)
    expect(report.userPayloadEqual).toBe(comparison.messages.userPayloadEqual)
    expect(report.removedSystemLines).toEqual(comparison.messages.removedSystemLines)
    expect(report.addedSystemLines).toEqual(comparison.messages.addedSystemLines)

    const actualSystem = String(messages[0]!.content)
    const actualLines = actualSystem.split('\n')
    expect(actualLines).toHaveLength(comparison.messages.actualSystemLineCount)
    const goldenLines = messagesGolden[0]!.content.split('\n')
    expect(goldenLines).toHaveLength(comparison.messages.oldSystemLineCount)

    const spec = await buildNewsSentimentPrompt({
      run: input.run,
      now: input.snapshot.asOf,
      timeZone: input.timeZone,
      getLanguage: async () => input.proseLanguage
    })
    const rules = [...(spec.systemRules ?? [])]
    expect(rules).toEqual(comparison.messages.capabilityRuleLines)
    expect(rules).toEqual(goldenLines.slice(4))
    expect(actualSystem.includes(rules.join('\n'))).toBe(comparison.messages.capabilityRuleBlockContiguousInActual)
    const ruleSet = new Set(rules)
    const indices = goldenLines.map((line, index) => ruleSet.has(line) ? index : -1).filter(index => index >= 0)
    expect(indices).toEqual(comparison.messages.capabilityRuleLineIndices)
    expect(indices).toHaveLength(rules.length)

    const actualUser = JSON.parse(String(messages[1]!.content)) as Record<string, unknown>
    const goldenUser = JSON.parse(messagesGolden[1]!.content) as Record<string, unknown>
    expect(Object.keys(actualUser)).toEqual(comparison.messages.actualUserKeys)
    expect(Object.keys(goldenUser)).toEqual(comparison.messages.goldenUserKeys)
    expect((actualUser.facts as unknown[]).length).toBe(comparison.messages.actualFactsCount)
    expect((goldenUser.facts as unknown[]).length).toBe(comparison.messages.goldenFactsCount)
  })

  it('validateOutput 经平台 driver 逐项与切前 golden 的能力校验字段相等', async () => {
    const { driver } = createDriver()
    expect(comparison.validateOutput.cases.map(item => item.name)).toEqual(validateGolden.map(item => item.name))
    for (const entry of validateGolden) {
      const raw = typeof entry.raw === 'string' ? entry.raw : JSON.stringify(entry.raw)
      const result = await driver.validateOutput({
        run: input.run,
        frozen: {},
        context: {},
        raw,
        settleContent: false
      } as never) as Record<string, any>
      const expected = entry.verdict
      if (expected.ok === true) {
        expect(result.ok, entry.name).toBe(true)
        expect(result.output, entry.name).toEqual(expected.value)
        expect(result.redactions ?? [], entry.name).toEqual(expected.redactions ?? [])
      } else {
        expect(result.ok, entry.name).toBe(false)
        expect(result.errorCode, entry.name).toBe(expected.errorCode)
        expect(result.detailCode, entry.name).toBe(expected.detailCode)
        if (typeof expected.rule === 'string') expect(result.rule, entry.name).toBe(expected.rule)
        if (typeof expected.detail === 'string') expect(result.detail, entry.name).toBe(expected.detail)
      }
    }
  })
})
