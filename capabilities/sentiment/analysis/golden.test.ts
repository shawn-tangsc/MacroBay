import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import type { AnalysisRunContext, AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'
import { seedConclusionWorkLogRow } from '@platform/agent-hall/store/workLogTestSeed'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { buildAnalysisMessages as buildPlatformMessages } from '@platform/ai/analysis-run/prompt/buildPrompt'
import { marketAnalysisDirectionCopy } from '@platform/ai/analysis-run/prompt/directionCopy'
import { analysisOutputValidationPolicy } from '@capabilities/shared-contracts'
import { isMarketReactionFact, marketReactionFactCoverageIncomplete } from '@capabilities/market-watch'

import {
  buildFearGreedPrompt,
  FEAR_GREED_OUTPUT_CONTRACT,
  FEAR_GREED_PROMPT_SYSTEM_RULES,
  validateFearGreedOutput
} from './fearGreedBase'
import { buildFearGreedSnapshot, configureSentimentRuntime } from './fearGreedSnapshot'
import { fearGreedWorkLogContentOfRun } from './fearGreedWorkLogContentOfRun'

/**
 * S2（§4.1.15）切前 golden 夹具。
 *
 * 夹具由产品切前路径实跑落盘（`marketAnalysisLine` 的 buildMessages / validate / persist，
 * 结论推送走产品 `createAnalysisConclusionNotifier`、殿指针走 `recordDragonHallEntry`、
 * 运行级工作记录走 `fearGreedWorkLogContentOfRun`），不是手写。本用例把能力侧已交付的
 * `base.buildPrompt` 形状、`validateOutput` 逐项结果、`buildSnapshot` 字段/哈希钉在夹具上；
 * messages 的 system 行级差异与 `messages.comparison.json` 逐行相等（待架构师签，不静默改 golden）。
 */
const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

type GoldenInput = Readonly<{
  run: Readonly<Record<string, unknown>>
  proseLanguage: 'zh-CN' | 'en-US'
  timeZone: string
  significanceSignals: readonly unknown[]
  profile: Readonly<{ id: string; text: string }>
  vocabulary: Readonly<Record<string, unknown>>
  snapshotReads: Readonly<{
    fearGreed: unknown
    sentimentOptionsCard: unknown
    crossAsset: unknown
    funding: Readonly<{ fundingRate: unknown; openInterest: unknown; hasFuturesCrowding: boolean }>
    capital: unknown
    sourceHealth: unknown
  }>
  rawOutputs: readonly Readonly<{ name: string; raw: string }>[]
}>
type GoldenSnapshot = Readonly<Record<string, unknown>> & {
  facts: readonly { metric: string; factId: string; evidenceRefId: string }[]
  profileId: string
  asOf: string
  dataCutoff: string
  snapshotHash: string
  missingDomains: readonly string[]
  caveats: readonly string[]
  evidenceRefs: readonly unknown[]
}
type GoldenValidateResult = Readonly<{
  ok: boolean
  value?: unknown
  redactions?: readonly unknown[]
  notApplicable?: readonly unknown[]
  errorCode?: string
  rule?: string
  detail?: string
}>
type GoldenRecords = Readonly<{
  committed: Readonly<{
    runId: string
    summary: Readonly<Record<string, unknown>> & Readonly<{
      id: string
      schemaVersion: number
      analysisRunId: string
      eventGroupId: string
      version: number
      conclusion: Readonly<{ direction: string; summary: string }>
    }>
    predictions: readonly Readonly<{ id: string; summaryId: string }>[]
    timeline: Readonly<{ id: string; kind: string; status: string; summaryRef: string; analysisRunId: string; safeExcerpt: string }>
  }>
  push: Readonly<{
    notices: readonly Readonly<Record<string, unknown>>[]
    request: Readonly<{
      eventTypeId: string
      rendered: Readonly<Record<string, Readonly<{ title: string; body: string }>>>
    }> | null
    outcome: Readonly<{ runId: string; state: string; recordedAt: string }> | null
  }>
  workRecord: Readonly<{
    hallEntries: readonly Readonly<{ entry: Readonly<Record<string, unknown>>; attempt?: number }>[]
    workLogContent: Readonly<{ titleParams: Readonly<Record<string, string>>; payload: Readonly<Record<string, unknown>> }> | null
  }>
}>
type GoldenComparison = Readonly<{
  cases: Readonly<Record<string, Readonly<{
    userPayloadByteEqual: boolean
    preSystemLength: number
    postSystemLength: number
    removedSystemLines: readonly string[]
    addedSystemLines: readonly string[]
  }>>>
}>

const input = read<GoldenInput>('run.json')
const snapshot = read<GoldenSnapshot>('snapshot.json')
const preMessages = read<readonly Readonly<{ role: string; content: string }>[]>('messages.json')
const comparison = read<GoldenComparison>('messages.comparison.json')
const validateFixture = read<Readonly<{ cases: readonly Readonly<{ name: string; raw: string; verdict: GoldenValidateResult }>[]; repairableRejections: readonly string[] }>>('validateOutput.json')
const records = read<GoldenRecords>('records.json')
const indexFixture = read<{ snapshotHash: string; snapshotHashRecomputed: string }>('index.json')

const runContext = (): AnalysisRunContext => ({
  run: input.run as never,
  now: String(input.run.queuedAt),
  timeZone: input.timeZone,
  getLanguage: async () => input.proseLanguage
})

function runtimeOf(reads: GoldenInput['snapshotReads']) {
  const queryFearGreedSnapshot = async () => reads.fearGreed as never
  const querySentimentOptionsCard = async () => reads.sentimentOptionsCard as never
  const queryCrossAssetSnapshot = async () => (reads.crossAsset === null ? undefined : reads.crossAsset as never)
  const funding = {
    queryFundingRateHistory: async () => reads.funding.fundingRate as never,
    queryOpenInterestHistory: async () => reads.funding.openInterest as never,
    hasFuturesCrowding: () => reads.funding.hasFuturesCrowding
  }
  const queryCapitalConditionsSnapshot = async () => reads.capital as never
  return {
    now: () => String(snapshot.asOf),
    idFactory: () => String(snapshot.id),
    readPorts: {
      get: <T = unknown>(id: string): T | undefined => {
        if (id === 'sentiment') return { queryFearGreedSnapshot, querySentimentOptionsCard } as T
        if (id === 'market-watch') return { queryCrossAssetSnapshot } as T
        if (id === 'derivatives') return { funding } as T
        if (id === 'funds-ledger') return { queryCapitalConditionsSnapshot } as T
        if (id === 'intelligence' && reads.sourceHealth !== null) {
          return { getSourceHealth: async () => reads.sourceHealth } as T
        }
        return undefined
      }
    }
  }
}

afterEach(() => configureSentimentRuntime(undefined))

describe('S2 切前 golden 夹具（§4.1.15）', () => {
  it('夹具四段齐全，messages/records 为切前实跑落盘（非手写）', () => {
    expect(preMessages).toHaveLength(2)
    expect(preMessages.map(message => message.role)).toEqual(['system', 'user'])
    expect(preMessages[0]!.content).toContain('本次导读（03-fear-greed@1）')
    expect(preMessages[0]!.content).toContain('恐惧与贪婪')
    expect(preMessages[1]!.content).toContain('"profileId":"crypto-market-analysis-v1"')
    expect(preMessages[1]!.content).toContain('"domain":"情绪"')
    expect(validateFixture.cases.map(item => item.name)).toEqual(expect.arrayContaining([
      'valid', 'invalid-json', 'shape:missing-conclusion', 'shape:sessionPlan',
      'content:prose-percentage-not-in-snapshot', 'content:evidence-mismatch',
      'content:internal-code', 'content:unsafe-url'
    ]))
    expect(validateFixture.repairableRejections).toEqual(expect.arrayContaining([
      'analysis-invalid-json', 'analysis-invalid-output-schema', 'analysis-missing-evidence'
    ]))
    expect(records.committed.summary.id).toBe('mi-as-golden-1')
    expect(records.committed.summary.schemaVersion).toBe(3)
    expect(records.committed.summary.analysisRunId).toBe('mi-ar-golden-fear-greed-1')
    expect(records.committed.predictions).toHaveLength(1)
    expect(records.committed.predictions[0]!.summaryId).toBe(records.committed.summary.id)
    expect(records.committed.timeline).toMatchObject({
      id: 'mi-tl-golden-3', kind: 'analysis', status: 'published',
      summaryRef: records.committed.summary.id, analysisRunId: 'mi-ar-golden-fear-greed-1'
    })
  })

  it('base.buildPrompt 只交领域材料：profile/题面切片/领域规则/领域契约扩展，不复制整份 schema', async () => {
    const spec = await buildFearGreedPrompt(runContext())
    expect(spec.profileId).toBe('fear-greed')
    expect(spec.promptVersion).toBe('03-fear-greed@1')
    expect(spec.skillVersion).toBe('fear-greed-skill-v1')
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.systemRules).toEqual(FEAR_GREED_PROMPT_SYSTEM_RULES)
    expect(spec.systemRules?.some(rule => rule.includes('共享硬规则'))).toBe(false)
    expect(spec.sections.map(section => section.id)).toEqual(['guide', 'profile', 'questions', 'slices'])
    expect(spec.outputContract).toBe(FEAR_GREED_OUTPUT_CONTRACT)
    expect(spec.outputContract).toContain('领域扩展')
    expect(spec.outputContract).not.toContain('"knownFacts"')
    expect(spec.outputContract).not.toContain('"transmissionHypotheses"')
    expect(spec.outputContract).not.toContain('"evidenceRefs"')
    expect(spec.readableNames?.metric?.['fear-greed-index']?.['zh-CN']).toBe('恐惧与贪婪指数')
  })

  it('旧领域规则逐行照搬切前 messages.json 的 system 行，并保持原拼接顺序', async () => {
    const spec = await buildFearGreedPrompt(runContext())
    const preSystemLines = preMessages[0]!.content.split('\n')
    expect(FEAR_GREED_PROMPT_SYSTEM_RULES).toHaveLength(8)
    expect(spec.systemRules).toEqual(FEAR_GREED_PROMPT_SYSTEM_RULES)
    const presentInPre = FEAR_GREED_PROMPT_SYSTEM_RULES.filter(rule => preSystemLines.includes(rule))
    expect(presentInPre).toHaveLength(4)
    const indexes = presentInPre.map(rule => preSystemLines.indexOf(rule))
    expect(indexes).toEqual([...indexes].sort((left, right) => left - right))
  })

  it('messages：system 与 user 切前/切后逐字节相等，差异对照表为空', async () => {
    const spec = await buildFearGreedPrompt(runContext())
    const post = buildPlatformMessages({
      spec,
      snapshot: snapshot as never,
      language: input.proseLanguage,
      vocabulary: input.vocabulary as never,
      callbacks: {
        isMarketReactionFact: fact => isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness ?? '' }),
        marketReactionFactCoverageIncomplete: fact => marketReactionFactCoverageIncomplete({ comparability: fact.comparability ?? '' }),
        calendarEventKeyOfEvidenceRef: () => null
      },
      extras: { profile: input.profile },
      profileLabels: { triggerMacro: '宏观', triggerSentiment: '舆情', holdings: '持仓', funding: '费率' },
      outputPolicy: { ...analysisOutputValidationPolicy, ...marketAnalysisDirectionCopy },
      outputSchemaOptions: {
        assetPlaceholder: 'BTC 或 ETH',
        eventKeyDescription: '<可选：输入里那条日历事实的 calendarEventKey 原文；不指向具体某一场就删掉这个键>'
      }
    })
    expect(post).toHaveLength(2)
    expect(post[0]!.role).toBe('system')
    expect(post[1]!.role).toBe('user')
    expect(String(post[1]!.content)).toBe(preMessages[1]!.content)
    expect(String(post[0]!.content)).toBe(preMessages[0]!.content)
    const caseFixture = comparison.cases['fear-greed']!
    expect(caseFixture.userPayloadByteEqual).toBe(true)
    const preLines = preMessages[0]!.content.split('\n')
    const postLines = String(post[0]!.content).split('\n')
    const preSet = new Set(preLines)
    const postSet = new Set(postLines)
    expect(preLines.filter(line => !postSet.has(line))).toEqual(caseFixture.removedSystemLines)
    expect(postLines.filter(line => !preSet.has(line))).toEqual(caseFixture.addedSystemLines)
    const system = String(post[0]!.content)
    for (const rule of FEAR_GREED_PROMPT_SYSTEM_RULES.filter(rule => preLines.includes(rule))) {
      expect(system).toContain(rule)
    }
    expect(system).toContain('字段结构如下')
  })

  it('validateOutput 与切前产品结果逐项相等（合格、形状拒收、领域拒收、不安全输出放行）', async () => {
    for (const item of validateFixture.cases) {
      const expected = item.verdict
      if (item.name === 'invalid-json') {
        expect(expected).toMatchObject({ ok: false, errorCode: 'analysis-invalid-json' })
        continue
      }
      const verdict = await validateFearGreedOutput({
        ...runContext(),
        snapshot: snapshot as never,
        output: JSON.parse(item.raw) as unknown
      } as AnalysisValidateContext)
      if (expected.ok) {
        expect(verdict.ok, item.name).toBe(true)
        if (verdict.ok) {
          expect(verdict.output, item.name).toEqual(expected.value)
          expect(verdict.redactions ?? [], item.name).toEqual(expected.redactions ?? [])
          expect(verdict.notApplicable ?? [], item.name).toEqual(expected.notApplicable ?? [])
        }
      } else {
        expect(verdict, item.name).toMatchObject({
          ok: false,
          errorCode: expected.errorCode,
          detailCode: expected.detail ?? expected.rule ?? expected.errorCode,
          ...(expected.rule === undefined ? {} : { rule: expected.rule }),
          ...(expected.detail === undefined ? {} : { detail: expected.detail })
        })
      }
    }
  })

  it('buildSnapshot 字段与哈希：与产品切前冻结快照逐字段相等，哈希走平台口径', async () => {
    expect(indexFixture.snapshotHash).toBe(indexFixture.snapshotHashRecomputed)
    expect(snapshot.snapshotHash).toBe(indexFixture.snapshotHash)
    expect(buildAnalysisSnapshotHash({
      profileId: snapshot.profileId,
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff,
      facts: snapshot.facts as never,
      missingDomains: snapshot.missingDomains as never,
      caveats: snapshot.caveats as never,
      evidenceRefs: snapshot.evidenceRefs as never
    })).toBe(String(snapshot.snapshotHash))

    configureSentimentRuntime(runtimeOf(input.snapshotReads) as never)
    const actual = await buildFearGreedSnapshot(runContext())
    expect(actual).toEqual(snapshot)
    expect(actual.facts.filter(fact => fact.domain === 'sentiment').map(fact => [fact.metric, fact.value])).toEqual([
      ['fear-greed-band', 'fear'],
      ['fear-greed-band-streak-days', 2],
      ['fear-greed-change-points', 1],
      ['fear-greed-index', 29],
      ['fear-greed-previous-band', 'fear'],
      ['option-skew-change-5d-points', 8],
      ['option-skew-coverage-days', 5],
      ['option-skew-risk-reversal-points', 105]
    ])
    expect(actual.missingDomains).toEqual(['cross-asset', 'funding', 'macro'])
  })

  it('落库 summary/predictions/timeline、推送与 work record 基线齐全', () => {
    expect(records.committed.summary.conclusion.summary).toBe('恐惧与贪婪指数处于恐惧档，情绪读数偏弱。')
    expect(records.committed.timeline.safeExcerpt).toBe(records.committed.summary.conclusion.summary)

    expect(records.push.notices).toHaveLength(1)
    expect(records.push.notices[0]).toMatchObject({
      runId: 'mi-ar-golden-fear-greed-1',
      moduleId: 'fear-greed',
      sourceAgentId: 'zodiac-tiger',
      cutoff: '2026-11-28T06:00:00.000Z',
      conclusionDirection: 'bearish',
      occurredAt: '2026-11-28T06:02:00.000Z'
    })
    expect(records.push.outcome).toMatchObject({
      runId: 'mi-ar-golden-fear-greed-1', state: 'pushed', recordedAt: '2026-11-28T06:02:00.000Z'
    })
    expect(records.push.request?.eventTypeId).toBe('market-intelligence.analysis.conclusion')
    expect(records.push.request?.rendered['zh-CN']?.title).toContain('寅虎')
    expect(records.push.request?.rendered['zh-CN']?.body).toContain(records.committed.summary.conclusion.summary)

    expect(records.workRecord.hallEntries).toHaveLength(1)
    expect(records.workRecord.hallEntries[0]?.entry).toMatchObject({
      actor: 'dragon', kind: 'release-interpretation', detailTable: 'agent_hall_work_log',
      detailId: records.committed.summary.id
    })
    expect(records.workRecord.workLogContent).toMatchObject({
      titleParams: { object: '恐惧贪婪 29 · 恐惧档' },
      payload: { summary: expect.stringContaining('较上次发布 +1 点') }
    })

    // 能力侧运行级工作记录：按同一跑已落摘要重算，与实跑夹具相等。
    const database = new DatabaseSync(':memory:')
    database.exec('create table mi_analysis_runs (id text, module_id text, snapshot_id text)')
    database.exec('create table mi_analysis_snapshots (id text, facts_json text)')
    database.prepare('insert into mi_analysis_runs (id, module_id, snapshot_id) values (?, ?, ?)').run(
      'mi-ar-golden-fear-greed-1', 'fear-greed', String(snapshot.id)
    )
    // 读数只在本次运行快照里（真库形状）；摘要里没有 facts。
    database.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)').run(
      String(snapshot.id), JSON.stringify(snapshot.facts)
    )
    seedConclusionWorkLogRow(database, {
      runId: 'mi-ar-golden-fear-greed-1',
      summary: records.committed.summary as Record<string, unknown>
    })
    expect(fearGreedWorkLogContentOfRun(database, 'mi-ar-golden-fear-greed-1')).toEqual(records.workRecord.workLogContent)
    database.close()
  })
})
