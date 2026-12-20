import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import type { EvidenceSnapshot } from '@capabilities/briefing/browser'

import {
  buildMacroResearchPrompt,
  MACRO_RESEARCH_OUTPUT_CONTRACT,
  MACRO_RESEARCH_PROMPT_SYSTEM_RULES,
  validateMacroResearchOutput
} from './macroBase'
import { ustRatesProfile } from './ustRatesProfile'

/**
 * S2（§4.1.15）切前 golden 夹具。
 *
 * 夹具由产品切前路径实跑落盘（`lineFor('market')` 的 buildMessages / validate / persist，
 * 结论推送走产品 notifier、落库摘要/预测/时间轴走产品 recordBuilders、辰龙殿记录走
 * `dragonWorkLogContentOf` / `recordDragonHallEntry`），不是手写。本用例把能力侧已交付的
 * `base.buildPrompt` 形状、`validateOutput` 逐项结果与快照哈希钉在夹具上；messages 与
 * records 是 S2 切换时与平台渲染层/钩子输出对拍的基线。
 */
const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

const snapshot = read<EvidenceSnapshot & { facts: readonly unknown[] }>('snapshot.json')
const runFixture = read<{
  run: Readonly<Record<string, unknown>>
  proseLanguage: 'zh-CN' | 'en-US'
  profileId: string
  significanceSignals: readonly unknown[]
}>('run.json')
const messagesFixture = read<readonly Readonly<{ role: string; content: string }>[]>('messages.json')
const validateFixture = read<{
  validRaw: string
  accepted: { ok: boolean; value?: unknown; errorCode?: string; rule?: string; detail?: string }
  rejectedPercentageRaw: string
  rejectedPercentage: { ok: boolean; value?: unknown; errorCode?: string; rule?: string; detail?: string }
  rejectedShapeRaw: string
  rejectedShape: { ok: boolean; value?: unknown; errorCode?: string; rule?: string; detail?: string }
  repairableRejections: readonly string[]
}>('validateOutput.json')
const recordsFixture = read<{
  committed: {
    summary: Readonly<{ id: string; schemaVersion: number; analysisRunId: string; eventGroupId: string; version: number; conclusion: Readonly<{ direction: string; summary: string }> }>
    predictions: readonly Readonly<{ id: string; summaryId: string }>[]
    timeline: Readonly<{ id: string; kind: string; status: string; summaryRef: string; analysisRunId: string }>
  }
  push: Readonly<{
    notice: Readonly<Record<string, unknown>> | null
    request: Readonly<{ eventTypeId: string; rendered: Readonly<Record<string, Readonly<{ title: string; body: string }>>> }> | null
    outcome: Readonly<{ state: string }> | null
  }>
  workRecord: Readonly<{
    hallEntries: readonly Readonly<{ entry: Readonly<Record<string, unknown>> }>[]
    workLogContent: Readonly<{ payload: Readonly<{ summary: string }> }> | null
  }>
}>('records.json')
const indexFixture = read<{
  snapshotHash: string
  snapshotHashRecomputed: string
}>('index.json')

const runContext = (): AnalysisRunContext => ({
  run: runFixture.run as never,
  now: '2026-09-25T08:30:00.000Z',
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => runFixture.proseLanguage
})

describe('S2 切前 golden 夹具（§4.1.15）', () => {
  it('快照字段哈希：夹具快照的哈希与平台口径一致', () => {
    expect(indexFixture.snapshotHash).toBe(indexFixture.snapshotHashRecomputed)
    expect(snapshot.snapshotHash).toBe(indexFixture.snapshotHash)
    expect(buildAnalysisSnapshotHash({
      profileId: snapshot.profileId,
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff,
      facts: snapshot.facts as never,
      missingDomains: snapshot.missingDomains,
      caveats: snapshot.caveats,
      evidenceRefs: snapshot.evidenceRefs
    })).toBe(snapshot.snapshotHash)
  })

  it('messages 夹具是切前实跑产物，含本次导读与完整输出契约', () => {
    expect(messagesFixture).toHaveLength(2)
    expect(messagesFixture[0]?.role).toBe('system')
    expect(messagesFixture[1]?.role).toBe('user')
    expect(messagesFixture[0]?.content).toContain('本次导读（02-ust-rates-policy-path@1）')
    expect(messagesFixture[0]?.content).toContain('政策与市场定价')
  })

  it('base.buildPrompt 交档位/版本/导读/题面/切片/领域规则/词表，outputContract 仅领域扩展', async () => {
    const spec = await buildMacroResearchPrompt(runContext())
    expect(spec.profileId).toBe(ustRatesProfile.id)
    expect(spec.promptVersion).toBe('02-ust-rates-policy-path@1')
    expect(spec.skillVersion).toBe('macro-event-analysis-skill-v1')
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.systemRules?.length).toBeGreaterThan(0)
    expect(spec.readableNames?.metric?.['us-10y-yield']?.['zh-CN']).toBe('美债 10 年期收益率')
    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections).sort()).toEqual(['guide', 'profile', 'questions', 'slices'])
    expect(sections.guide).toContain('国债与利率路径')
    expect(spec.outputContract).toBe(MACRO_RESEARCH_OUTPUT_CONTRACT)
    expect(spec.outputContract).toContain('领域扩展')
    expect(spec.outputContract).not.toContain('"knownFacts"')
    expect(spec.outputContract).not.toContain('"transmissionHypotheses"')
    expect(spec.outputContract).not.toContain('"evidenceRefs"')
  })

  it('旧领域规则逐行照搬切前 messages.json 的 system 行，并保持原拼接顺序', async () => {
    const spec = await buildMacroResearchPrompt(runContext())
    const preSystemLines = messagesFixture[0]!.content.split('\n')
    expect(MACRO_RESEARCH_PROMPT_SYSTEM_RULES).toHaveLength(8)
    for (const rule of MACRO_RESEARCH_PROMPT_SYSTEM_RULES) {
      expect(preSystemLines).toContain(rule)
    }
    const indexes = MACRO_RESEARCH_PROMPT_SYSTEM_RULES.map(rule => preSystemLines.indexOf(rule))
    expect(indexes).toEqual([...indexes].sort((left, right) => left - right))
    expect(spec.systemRules).toEqual(MACRO_RESEARCH_PROMPT_SYSTEM_RULES)
  })

  it('validateOutput 与切前产品结果逐项相等（合格、领域拒收、形状拒收）', async () => {
    const cases = [
      [validateFixture.validRaw, validateFixture.accepted],
      [validateFixture.rejectedPercentageRaw, validateFixture.rejectedPercentage],
      [validateFixture.rejectedShapeRaw, validateFixture.rejectedShape]
    ] as const
    for (const [raw, expected] of cases) {
      const verdict = await validateMacroResearchOutput({
        ...runContext(),
        snapshot,
        output: JSON.parse(raw)
      })
      expect(verdict.ok).toBe(expected.ok)
      if (!verdict.ok) {
        expect(verdict.errorCode).toBe(expected.errorCode)
        expect(verdict.rule).toBe(expected.rule)
        expect(verdict.detail).toBe(expected.detail)
        expect(verdict.detailCode).toBe(expected.detail ?? expected.rule ?? expected.errorCode)
      } else {
        expect(verdict.output).toEqual(expected.value)
      }
    }
    expect(validateFixture.repairableRejections).toContain('analysis-missing-evidence')
  })

  it('落库 summary/predictions/timeline、推送与 work record 夹具齐全（切前基线）', () => {
    expect(recordsFixture.committed.summary.id).toBe('mi-as-golden-1')
    expect(recordsFixture.committed.summary.schemaVersion).toBe(3)
    expect(recordsFixture.committed.summary.analysisRunId).toBe('mi-ar-golden-1')
    expect(recordsFixture.committed.predictions).toHaveLength(1)
    expect(recordsFixture.committed.predictions[0]?.summaryId).toBe(recordsFixture.committed.summary.id)
    expect(recordsFixture.committed.timeline).toMatchObject({
      id: 'mi-tl-golden-3', kind: 'analysis', status: 'published',
      summaryRef: recordsFixture.committed.summary.id, analysisRunId: 'mi-ar-golden-1'
    })
    expect(recordsFixture.push.outcome?.state).toBe('pushed')
    expect(recordsFixture.push.request?.rendered['zh-CN']?.title).toContain('辰龙')
    expect(recordsFixture.push.request?.rendered['zh-CN']?.body).toBe(recordsFixture.committed.summary.conclusion.summary)
    expect(recordsFixture.workRecord.hallEntries).toHaveLength(1)
    expect(recordsFixture.workRecord.hallEntries[0]?.entry).toMatchObject({
      actor: 'dragon', kind: 'release-interpretation', detailTable: 'mi_analysis_summaries',
      detailId: recordsFixture.committed.summary.id
    })
    expect(recordsFixture.workRecord.workLogContent?.payload.summary).toContain(recordsFixture.committed.summary.conclusion.summary)
  })
})
