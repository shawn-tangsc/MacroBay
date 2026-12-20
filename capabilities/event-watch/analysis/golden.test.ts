import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext, AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import type { EvidenceSnapshot } from '@capabilities/briefing/browser'

import {
  buildCalendarEventPrompt,
  CALENDAR_EVENT_OUTPUT_CONTRACT,
  CALENDAR_EVENT_PROMPT_SYSTEM_RULES,
  CALENDAR_EVENT_PROMPT_VERSION,
  CALENDAR_EVENT_SKILL_VERSION
} from './calendarBase'
import { validateCalendarEventOutput } from './calendarValidate'

/**
 * S2（§4.1.15）切前 golden 夹具。
 *
 * 夹具由产品切前路径实跑落盘（`analysisModelPrompt` 的 buildAnalysisMessages / `analysisOutputValidator`
 * 的 validateAnalysisModelOutput / `frozenEvidenceForRun` / `marketAnalysisLine.persist`、
 * 结论 notifier、`runLogRowFor` 工作记录与 `recordDragonHallEntry` 落盘生成），不是手写。
 * 本用例把能力侧已交付的 `base.buildPrompt` 形状、`validateOutput` 逐项结果与快照哈希钉在夹具上；
 * messages 与 records 是 S2 切换时与平台渲染层/钩子输出对拍的基线。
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
  cases: readonly Readonly<{
    name: string
    raw: string
    verdict: Readonly<{
      ok: boolean
      output?: unknown
      redactions?: readonly unknown[]
      notApplicable?: readonly unknown[]
      errorCode?: string
      detailCode?: string
      rule?: string
      detail?: string
    }>
  }>[]
}>('validateOutput.json')
const recordsFixture = read<{
  committed: {
    runId: string
    summary: Readonly<{
      id: string
      schemaVersion: number
      analysisKind: string
      analysisRunId: string
      eventGroupId: string
      version: number
      conclusion: Readonly<{ direction: string; summary: string }>
    }>
    predictions: readonly Readonly<{ id: string; summaryId: string }>[]
    timeline: Readonly<{
      id: string
      kind: string
      status: string
      summaryRef: string
      analysisRunId: string
    }>
  }
  push: {
    notice: Readonly<Record<string, unknown>> | null
    request: Readonly<{
      eventTypeId: string
      sourceAgentId?: string
      rendered: Readonly<Record<string, Readonly<{ title: string; body: string }>>>
    }> | null
    outcome: Readonly<{ state: string }> | null
    diagnostics: readonly Readonly<{ marker: string }>[]
  }
  workRecord: {
    runLogRow: Readonly<Record<string, unknown>> | null
    hallEntries: readonly Readonly<{ entry: Readonly<Record<string, unknown>>; attempt: number }>[]
  }
}>('records.json')
const indexFixture = read<{
  snapshotHash: string
  snapshotHashRecomputed: string
}>('index.json')

const runContext = (): AnalysisRunContext => ({
  run: runFixture.run as never,
  now: runFixture.run.queuedAt as string,
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => runFixture.proseLanguage
})

describe('S2 切前 golden 夹具（§4.1.15，event-watch）', () => {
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
    expect(messagesFixture[0]?.content).toContain('本次导读（08-macro-calendar@1）')
    expect(messagesFixture[0]?.content).toContain('日历发布')
    expect(messagesFixture[1]?.content).toContain('"profileId":"crypto-market-analysis-v1"')
  })

  it('systemRules 四段旧领域规则逐字取自切前 golden system 行且保持原拼接顺序', async () => {
    const spec = await buildCalendarEventPrompt(runContext())
    const oldLines = messagesFixture[0]?.content.split('\n') ?? []
    const rules = spec.systemRules ?? []
    expect(rules).toHaveLength(4)
    const indexes = rules.map(rule => oldLines.indexOf(rule))
    expect(indexes.every(index => index >= 0), '每段都必须与切前 golden 行逐字相等').toBe(true)
    expect(indexes).toEqual([...indexes].sort((left, right) => left - right))
    expect(rules[0]).toMatch(/^\*\*权衡的形状是引用\*\*/)
    expect(rules[1]).toMatch(/^\*\*marketReaction 只写/)
    expect(rules[2]).toMatch(/^nextCatalysts 每条若指向/)
    expect(rules[3]).toMatch(/^分析顺序必须是/)
  })

  it('base.buildPrompt 交档位/版本/导读/题面/切片/领域规则/词表，outputContract 仅领域扩展', async () => {
    const spec = await buildCalendarEventPrompt(runContext())
    expect(spec.profileId).toBe('calendar-event')
    expect(spec.promptVersion).toBe(CALENDAR_EVENT_PROMPT_VERSION)
    expect(spec.skillVersion).toBe(CALENDAR_EVENT_SKILL_VERSION)
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.systemRules).toEqual(CALENDAR_EVENT_PROMPT_SYSTEM_RULES)
    expect(spec.systemRules).toHaveLength(4)
    expect(spec.readableNames?.metric?.['actual']?.['zh-CN']).toBe('实际值')
    expect(spec.readableNames?.eventName?.['cpi']?.['zh-CN']).toBe('消费者物价指数（CPI）')
    expect(spec.readableNames?.caveat?.['macro-calendar-unavailable']?.['zh-CN']).toBe('经济日历不可用')
    const sections = spec.sections ?? []
    expect(sections.map(section => section.id).sort()).toEqual(['guide', 'profile', 'questions', 'slices'])
    const byId = Object.fromEntries(sections.map(section => [section.id, section.text]))
    expect(byId.guide).toContain('日历发布')
    expect(byId.questions).toContain('这场发布是什么')
    expect(byId.slices).toContain('event-name')
    expect(byId.slices).toContain('policy-implied-probability')
    expect(spec.outputContract).toBe(CALENDAR_EVENT_OUTPUT_CONTRACT)
    expect(spec.outputContract).toContain('领域扩展')
    expect(spec.outputContract).toContain('calendarEventKey')
    expect(spec.outputContract).not.toContain('"knownFacts"')
    expect(spec.outputContract).not.toContain('"transmissionHypotheses"')
    expect(spec.outputContract).not.toContain('"conclusion"')
    expect(spec.outputContract).not.toContain('"evidenceRefs"')
  })

  it('validateOutput 与切前产品结果逐项相等（合格、缺发布读数、未知日历事件、形状拒收）', async () => {
    for (const item of validateFixture.cases) {
      const output = JSON.parse(item.raw) as unknown
      const verdict = await validateCalendarEventOutput({
        ...(runContext() as AnalysisValidateContext),
        snapshot,
        output
      } as AnalysisValidateContext)
      const expected = item.verdict
      if (expected.ok) {
        expect(verdict.ok, item.name).toBe(true)
        if (verdict.ok) {
          expect(verdict.output, item.name).toEqual(expected.output)
          expect(verdict.redactions ?? [], item.name).toEqual(expected.redactions ?? [])
          expect(verdict.notApplicable ?? [], item.name).toEqual(expected.notApplicable ?? [])
        }
      } else {
        expect(verdict, item.name).toMatchObject({
          ok: false,
          errorCode: expected.errorCode,
          ...(expected.rule === undefined ? {} : { rule: expected.rule }),
          ...(expected.detail === undefined ? {} : { detail: expected.detail })
        })
      }
    }
    expect(validateFixture.cases.map(item => [item.name, item.verdict.ok])).toEqual([
      ['accepted', true],
      ['missing-release-reading', false],
      ['unknown-calendar-event', false],
      ['shape-rejection', false]
    ])
  })

  it('落库 summary/predictions/timeline、推送与 work record 夹具齐全（切前基线）', () => {
    expect(recordsFixture.committed.runId).toBe('mi-ar-golden-1')
    expect(recordsFixture.committed.summary.id).toBe('mi-as-golden-1')
    expect(recordsFixture.committed.summary.schemaVersion).toBe(3)
    expect(recordsFixture.committed.summary.analysisKind).toBe('market')
    expect(recordsFixture.committed.summary.analysisRunId).toBe('mi-ar-golden-1')
    expect(recordsFixture.committed.predictions).toHaveLength(1)
    expect(recordsFixture.committed.predictions[0]?.summaryId).toBe(recordsFixture.committed.summary.id)
    expect(recordsFixture.committed.timeline).toMatchObject({
      id: 'mi-tl-golden-3', kind: 'analysis', status: 'published',
      summaryRef: recordsFixture.committed.summary.id, analysisRunId: 'mi-ar-golden-1'
    })
    expect(recordsFixture.push.notice).toMatchObject({
      runId: 'mi-ar-golden-1',
      triggerKey: 'signal.macro-calendar.release-initial',
      moduleId: 'macro-calendar',
      sourceAgentId: 'zodiac-ox',
      conclusionDirection: 'bearish'
    })
    expect(recordsFixture.push.outcome?.state).toBe('pushed')
    expect(recordsFixture.push.request?.eventTypeId).toBe('market-intelligence.analysis.conclusion')
    expect(recordsFixture.push.request?.sourceAgentId).toBe('zodiac-ox')
    expect(recordsFixture.push.request?.rendered['zh-CN']?.title).toContain('丑牛')
    expect(recordsFixture.push.request?.rendered['zh-CN']?.body)
      .toBe(recordsFixture.committed.summary.conclusion.summary)
    expect(recordsFixture.push.diagnostics.map(entry => entry.marker)).toContain('MI_ANALYSIS_CONCLUSION_PUSHED')
    expect(recordsFixture.workRecord.runLogRow).toMatchObject({
      actorKey: 'zodiac-ox',
      workKey: 'run:mi-ar-golden-1',
      moduleId: 'macro-calendar',
      detailRef: { runId: 'mi-ar-golden-1' }
    })
    expect(String(recordsFixture.workRecord.runLogRow?.titleKey)).toContain('ox')
    expect(recordsFixture.workRecord.hallEntries).toHaveLength(1)
    expect(recordsFixture.workRecord.hallEntries[0]?.entry).toMatchObject({
      actor: 'dragon', kind: 'release-interpretation', detailTable: 'mi_analysis_summaries',
      detailId: recordsFixture.committed.summary.id
    })
  })
})
