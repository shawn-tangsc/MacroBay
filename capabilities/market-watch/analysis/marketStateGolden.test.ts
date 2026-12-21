import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it } from 'vitest'

import type { MarketAnalysisReadableNames } from '@platform/ai/analysis-run/contracts/analysisReadableText'
import type { AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'
import { buildAnalysisMessages as buildPlatformMessages } from '@platform/ai/analysis-run/prompt/buildPrompt'
import { macroMarketSnapshotPublicPolicy } from '@capabilities/market-watch/browser'

import {
  MARKET_STATE_OUTPUT_CONTRACT_EXTENSION,
  MARKET_STATE_PROMPT_SYSTEM_RULES,
  buildMarketStatePrompt,
  validateMarketStateOutput
} from './marketStateBase'
import { isMarketReactionFact, marketReactionFactCoverageIncomplete } from './marketReactionEvidencePolicy'
import { buildMarketStateSnapshot, configureMarketWatchAnalysisPorts, configureMarketWatchRuntime } from './marketStateSnapshot'
import { nextWeeklyRegimeDueAt } from './weeklyRegimeDueAt'
import { weeklyRegimePredictionOf } from './weeklyRegimePrediction'

/**
 * §4.1.15 S2 切前/切后 golden 对拍（market-watch，第 2 位）。
 *
 * 夹具由切前产品 `marketAnalysisLine.buildMessages / validate / persist` 在固定输入上实跑落盘
 * （`__fixtures__/golden/`，生成脚本只负责录制、不手写预期值）；本用例用切后的平台渲染层 +
 * 能力 `base.buildPrompt` / `validateOutput` / `buildSnapshot` 复跑，逐项对拍：
 * - messages：user 载荷逐字节相等；system 消息的行级差异与 `messages.comparison.json` 逐行相等
 *   （S1 平台层改了中性角色句与通用字段骨架，差异待架构师签，不静默改 golden）；
 * - validateOutput：接受/拒绝、errorCode、rule、detail、输出值、脱敏与 notApplicable 逐项相等；
 * - buildSnapshot：同输入下与产品旧快照字段相等，能力快照字段/哈希与 golden 相等；
 * - 落库/推送/工作记录：golden 记录存在且与能力侧的周档预测、推送与工作记录内容一致。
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
  vocabulary: MarketAnalysisReadableNames
}>
type GoldenInput = Readonly<{ rawOutputs: readonly Readonly<{ id: string; raw: string }>[]; cases: readonly GoldenCase[] }>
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
type Comparison = Readonly<{
  cases: Readonly<Record<string, Readonly<{
    userPayloadByteEqual: boolean
    capabilityRuleLines: readonly string[]
    capabilityRuleLineIndices: readonly number[]
    capabilitySectionLineCount: number
    remainingPlatformLineCount: number
    remainingPlatformLines: readonly string[]
  }>>>
}>

const input = readGolden<GoldenInput>('marketStateGolden.input.json')
const preMessages = readGolden<Record<string, readonly PreMessage[]>>('marketStateGolden.messages.pre.json')
const preValidate = readGolden<Record<string, Record<string, PreValidation>>>('marketStateGolden.validate.pre.json')
const comparison = readGolden<Comparison>('marketStateGolden.messages.comparison.json')
const preRecords = readGolden<Record<string, Record<string, unknown>>>('marketStateGolden.records.pre.json')
const snapshotGolden = readGolden<{
  product: Record<string, unknown>
  capability: Record<string, unknown>
}>('marketStateGolden.snapshot.json')

const AS_OF_SNAP = '2026-12-20T00:00:00.000Z'

function promptContext(c: GoldenCase) {
  return {
    run: c.run as never,
    now: c.run.queuedAt as string,
    timeZone: 'Asia/Shanghai',
    getLanguage: async () => c.proseLanguage
  }
}

function buildPostMessages(c: GoldenCase) {
  const spec = buildMarketStatePrompt(promptContext(c))
  return spec.then(resolved => buildPlatformMessages({
    spec: resolved,
    snapshot: c.snapshot as never,
    language: c.proseLanguage,
    vocabulary: c.vocabulary,
    callbacks: {
      isMarketReactionFact: fact => isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness }),
      marketReactionFactCoverageIncomplete: fact => marketReactionFactCoverageIncomplete({ comparability: fact.comparability }),
      calendarEventKeyOfEvidenceRef: () => null
    }
  }))
}

afterEach(() => configureMarketWatchRuntime(undefined))

describe('market-watch S2 golden：buildPrompt 收口与 messages 对拍', () => {
  it('buildPrompt 只交领域材料：sections、领域 systemRules、领域 outputContract 扩展示例，不再塞整份 schema', async () => {
    const spec = await buildMarketStatePrompt(promptContext(input.cases[0]!))
    expect(spec.profileId).toBe('market-state')
    expect(spec.promptVersion).toBe('market-state-v1')
    expect(spec.skillVersion).toBe('market-state-skill-v1')
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.sections.map(section => section.id)).toEqual(['guide', 'profile', 'questions', 'slices'])
    expect(spec.systemRules).toEqual(MARKET_STATE_PROMPT_SYSTEM_RULES)
    expect(spec.outputContract).toBe(MARKET_STATE_OUTPUT_CONTRACT_EXTENSION)
    expect(spec.readableNames?.metric?.['price-return-15m']?.['zh-CN']).toBe('15 分钟价格收益')

    const contract = JSON.parse(spec.outputContract ?? '{}') as Record<string, unknown>
    expect(contract).toHaveProperty('divergences')
    expect(contract).toHaveProperty('analysisDirectionKeys')
    expect(contract).not.toHaveProperty('conclusion')
    expect(contract).not.toHaveProperty('knownFacts')
    expect(contract).not.toHaveProperty('evidenceRefs')
    expect(spec.systemRules?.some(rule => rule.includes('共享硬规则'))).toBe(false)
  })

  it.each(input.cases.map(c => [c.id, c] as const))('%s：user 载荷逐字节相等，能力交的旧领域规则逐字有序、平台剩余行已列清', async (_id, c) => {
    const pre = preMessages[c.id]!
    const post = await buildPostMessages(c)
    expect(post).toHaveLength(2)
    expect(post[0]!.role).toBe('system')
    expect(post[1]!.role).toBe('user')
    // 1) user 载荷：切前/切后逐字节相等。
    expect(String(post[1]!.content)).toBe(pre[1]!.content)
    expect(comparison.cases[c.id]?.userPayloadByteEqual).toBe(true)
    // 2) 能力 systemRules：与切前 system 里对应旧行逐字相等、顺序一致（§4.1.15 原文照搬、不改写、不删词）。
    const spec = await buildMarketStatePrompt(promptContext(c))
    const rules = spec.systemRules ?? []
    const preLines = pre[0]!.content.split('\n')
    expect(rules).toEqual(comparison.cases[c.id]?.capabilityRuleLines)
    const ruleSet = new Set(rules)
    const ruleLineIndices = preLines.map((line, index) => ruleSet.has(line) ? index : -1).filter(index => index >= 0)
    expect(ruleLineIndices).toEqual(comparison.cases[c.id]?.capabilityRuleLineIndices)
    expect(ruleLineIndices.length).toBe(rules.length)
    // 3) 平台侧剩余行：切前 system 里不由能力规则/sections 提供的非空行，逐行列出以便平台侧补齐。
    const sectionLines = new Set(spec.sections.flatMap(section => section.text.split('\n')))
    const remaining = preLines.filter(line => line.trim() !== '' && !ruleSet.has(line) && !sectionLines.has(line))
    expect(remaining.length).toBe(comparison.cases[c.id]?.remainingPlatformLineCount)
    expect(remaining).toEqual(comparison.cases[c.id]?.remainingPlatformLines)
  })

  it('旧领域规则原文：三条带领域名的规则已补进 systemRules（原文照搬、位置与切前一致）', async () => {
    const rules = MARKET_STATE_PROMPT_SYSTEM_RULES
    expect(rules.some(rule => rule.startsWith('**权衡的形状是引用**'))).toBe(true)
    expect(rules.some(rule => rule.startsWith('nextCatalysts 每条若指向'))).toBe(true)
    expect(rules.some(rule => rule.startsWith('分析顺序必须是'))).toBe(true)
    for (const c of input.cases) {
      const spec = await buildMarketStatePrompt(promptContext(c))
      expect(spec.systemRules).toEqual(rules)
    }
  })
})

describe('market-watch S2 golden：validateOutput 逐项对拍', () => {
  it.each(input.cases.map(c => [c.id, c] as const))('%s：接受/拒绝与 errorCode/rule/detail/输出逐项相等', async (_id, c) => {
    for (const rawCase of input.rawOutputs) {
      const pre = preValidate[c.id]?.[rawCase.id]
      expect(pre, rawCase.id).toBeDefined()
      const post = await validateMarketStateOutput({
        ...promptContext(c),
        snapshot: c.snapshot,
        output: JSON.parse(rawCase.raw)
      } as unknown as AnalysisValidateContext)
      if (pre!.ok) {
        expect(post.ok, rawCase.id).toBe(true)
        if (post.ok) {
          expect(post.output, rawCase.id).toEqual(pre!.value)
          expect(post.redactions ?? [], rawCase.id).toEqual(pre!.redactions ?? [])
          expect(post.notApplicable ?? [], rawCase.id).toEqual(pre!.notApplicable ?? [])
        }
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

  it('settleContent 透传到平台校验：第二次校验把内容规则记为 contentNotes 并保留结果', async () => {
    const c = input.cases.find(item => item.id === 'market-state-intraday')!
    const rawCase = input.rawOutputs.find(item => item.id === 'content:trigger-leg-missing')!
    const post = await validateMarketStateOutput({
      ...promptContext(c),
      snapshot: c.snapshot,
      output: JSON.parse(rawCase.raw),
      settleContent: true
    } as unknown as AnalysisValidateContext)
    expect(post.ok).toBe(true)
    if (post.ok) {
      expect(post.contentNotes?.some(note => note.rule === 'analysis-market-state-without-trigger-leg')).toBe(true)
    }
  })

  it('领域判据覆盖背离与触发腿：intraday 缺腿拒绝、weekly 无腿不适用、旁证都通过', () => {
    const intraday = preValidate['market-state-intraday']!
    const weekly = preValidate['market-state-weekly']!
    expect(intraday['content:trigger-leg-missing']).toMatchObject({
      ok: false, errorCode: 'analysis-missing-evidence',
      rule: 'analysis-market-state-without-trigger-leg', detail: 'trigger-leg:btc'
    })
    expect(intraday['content:divergence-contradiction']).toMatchObject({
      ok: false, rule: 'divergence-contradiction'
    })
    expect(weekly['content:trigger-leg-missing']).toMatchObject({ ok: true })
    expect(intraday.valid).toMatchObject({ ok: true })
    expect(intraday['content:unsafe-url']).toMatchObject({ ok: true })
  })
})

describe('market-watch S2 golden：buildSnapshot 字段与哈希', () => {
  it('同读入下与产品旧快照字段相等，能力快照字段/哈希与 golden 相等', async () => {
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
    const queryCrossAssetSnapshot = async () => undefined
    configureMarketWatchAnalysisPorts({
      now: () => AS_OF_SNAP,
      idFactory: () => 'mi-es-golden-1',
      schemaVersion: 3,
      policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
      reads: {
        queryCrossAssetSnapshot,
        queryMacroMarketSnapshot: () => macroSnapshot,
        queryMarketCalendarMonth: () => calendarUnavailable as never,
        queryMarketDivergence: async () => ({ state: 'unavailable' }) as never
      }
    })
    const snapshot = await buildMarketStateSnapshot({
      run: { eventGroupId: 'mi-eg-golden', triggerKey: 'signal.market-state.sharp-move-btc', analysisKind: 'market' } as never,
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

describe('market-watch S2 golden：落库/推送/工作记录基线', () => {
  it('周档补写的预测行与能力周档预测函数同输入一致，任务与推送基线仍在', () => {
    const weekly = preRecords['market-state-weekly']!
    const committed = (weekly.committed as readonly { summary: Record<string, unknown>; predictions: readonly unknown[] }[])
    expect(committed).toHaveLength(1)
    const summary = committed[0]!.summary
    const weeklyCase = input.cases.find(c => c.id === 'market-state-weekly')!
    const createdAt = '2026-12-21T00:02:00.000Z'
    const outcome = weeklyRegimePredictionOf({
      summary: summary as never,
      run: weeklyCase.run as never,
      dueAt: nextWeeklyRegimeDueAt(createdAt, 'Asia/Shanghai') ?? '',
      regime: 'risk-off',
      createdAt,
      idFactory: () => 'golden-4'
    })
    expect(outcome.kind).toBe('created')
    if (outcome.kind === 'created') expect(committed[0]!.predictions).toEqual([outcome.prediction])

    for (const id of ['market-state-intraday', 'market-state-weekly']) {
      const record = preRecords[id]!
      const notices = record.notifyNotices as readonly Record<string, unknown>[]
      expect(notices).toHaveLength(1)
      expect(notices[0]).toMatchObject({
        runId: 'mi-ar-golden-1',
        moduleId: 'market-state',
        sourceAgentId: 'zodiac-rat',
        cutoff: '2026-12-21T00:00:00.000Z',
        conclusionDirection: 'bullish',
        occurredAt: '2026-12-21T00:02:00.000Z'
      })
      expect((record.pushOutcomeRecords as readonly unknown[])[0]).toMatchObject({ state: 'pushed' })
      const workRecord = record.workRecord as Record<string, unknown>
      expect(workRecord).toMatchObject({
        actorKey: 'zodiac-rat',
        workKey: 'run:mi-ar-golden-1',
        detailRef: { runId: 'mi-ar-golden-1' },
        payload: { summary: '变化：15 分钟价格收益 +0.81%；BTC 这一拍放量上行，美元同步回落' }
      })
    }
    expect((preRecords['market-state-intraday']!.workRecord as Record<string, unknown>).titleParams)
      .toEqual({ object: 'BTC 急动' })
  })
})
