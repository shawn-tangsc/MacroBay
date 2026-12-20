import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'

import {
  CAPITAL_OUTPUT_CONTRACT,
  buildCapitalPrompt
} from './capitalBase'
import { validateCapitalOutput } from './capitalValidation'
import { capitalProfile } from './capitalProfile'
import { fundsLedgerProfileTexts } from './profileTexts'
import { capitalWorkRecordOf } from './capitalWorkRecordWriter'
import { capitalWorkLogContentOfRun } from './capitalWorkLogContentOfRun'

/**
 * S2 切前 golden 夹具（§4.1.15，资金面第 3 位）。
 *
 * 夹具由产品切前路径实跑落盘（`analysisModelPrompt.buildAnalysisMessages` /
 * `analysisOutputValidator.validateAnalysisModelOutput` / `marketAnalysisLine.persist` /
 * 结论推送 notifier / `capitalWorkLogContentOfRun` / `capitalWorkRecordOf`），不是手写。
 * 本用例把能力侧 `base.buildPrompt` 形状、`validateOutput` 逐项结果、快照哈希与落库/推送/工作
 * 记录基线钉在夹具上；messages 是切换时与平台渲染层对拍的基线。
 */
const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

type CaseMeta = Readonly<{
  id: string
  moduleId: string
  triggerKey: string
  guideFile: keyof typeof fundsLedgerProfileTexts
  profileId: string
}>
type RunFixture = Readonly<{
  run: Readonly<Record<string, unknown>>
  proseLanguage: 'zh-CN' | 'en-US'
  profileId: string
  significanceSignals: readonly unknown[]
}>
type ValidationFixture = Readonly<{
  cases: readonly Readonly<{
    name: string
    raw: string
    verdict: Readonly<{
      ok: boolean
      value?: unknown
      redactions?: readonly unknown[]
      notApplicable?: readonly unknown[]
      errorCode?: string
      rule?: string
      detail?: string
    }>
  }>[]
}>
type RecordsFixture = Readonly<{
  committed: {
    runId: string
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
    workLogContent: Readonly<{ titleParams: Readonly<Record<string, string>>; payload: Readonly<{ summary: string }> }> | null
    capitalRecord: Readonly<Record<string, unknown>>
  }>
}>

const indexFixture = read<{
  snapshotHash: string
  snapshotHashRecomputed: string
  cases: readonly CaseMeta[]
}>('index.json')
const snapshot = read<{
  id: string
  snapshotHash: string
  profileId: string
  asOf: string
  dataCutoff: string
  facts: readonly Record<string, unknown>[]
  evidenceRefs: readonly Record<string, unknown>[]
  missingDomains: readonly string[]
  caveats: readonly string[]
}>('snapshot.json')

const runContextOf = (fixture: RunFixture): AnalysisRunContext => ({
  run: fixture.run as never,
  now: '2026-12-20T00:00:00.000Z',
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => fixture.proseLanguage
})

describe('S2 切前 golden 夹具（§4.1.15）', () => {
  it('快照字段哈希：夹具快照哈希与平台口径一致', () => {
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

  it.each(indexFixture.cases.map(testCase => [testCase.id, testCase] as const))(
    '%s：messages 夹具是切前实跑产物，含对应导读与完整输出契约',
    (_id, testCase) => {
      const messages = read<readonly Readonly<{ role: string; content: string }>[]>(`${testCase.id}.messages.json`)
      expect(messages).toHaveLength(2)
      expect(messages[0]?.role).toBe('system')
      expect(messages[1]?.role).toBe('user')
      expect(messages[0]?.content).toContain(`本次导读（${testCase.profileId}）`)
      expect(messages[0]?.content).toContain(fundsLedgerProfileTexts[testCase.guideFile].split('\n')[0]!.slice(2))
      expect(messages[0]?.content).toContain('字段结构如下')
    }
  )

  it.each(indexFixture.cases.map(testCase => [testCase.id, testCase] as const))(
    '%s：base.buildPrompt 交导读/档位/版本/题面/切片/领域规则/词表，outputContract 仅领域扩展',
    async (_id, testCase) => {
      const fixture = read<RunFixture>(`${testCase.id}.run.json`)
      const spec = await buildCapitalPrompt(runContextOf(fixture))
      expect(spec.profileId).toBe(capitalProfile.id)
      expect(spec.promptVersion).toBe('capital-v1')
      expect(spec.skillVersion).toBe('funds-skill-v1')
      expect(spec.outputSchemaVersion).toBe(3)
      expect(spec.readableNames?.metric?.['etf-net-flow-20d-usd']?.['zh-CN']).toBe('ETF 20 日累计净流入')
      expect(spec.systemRules?.join('\n')).toContain('单日不算趋势')
      expect(spec.systemRules?.join('\n')).toContain('两条腿分开')
      expect(spec.systemRules?.some(rule => rule.includes('共享硬规则'))).toBe(false)
      // 旧领域规则 6 段逐字照搬切前 golden（旧 system 第 71/72/73/75/76/77 行），顺序不变。
      const oldSystem = read<readonly Readonly<{ role: string; content: string }>[]>(`${testCase.id}.messages.json`)[0]!.content.split('\n')
      const oldRules = [71, 72, 73, 75, 76, 77].map(lineNumber => oldSystem[lineNumber - 1]!)
      const positions = oldRules.map(rule => (spec.systemRules ?? []).indexOf(rule))
      expect(positions.every(position => position >= 0)).toBe(true)
      expect([...positions].sort((left, right) => left - right)).toEqual(positions)
      const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
      expect(Object.keys(sections).sort()).toEqual(['guide', 'profile', 'questions', 'slices'])
      expect(sections.guide).toBe(fundsLedgerProfileTexts[testCase.guideFile])
      expect(sections.profile).toContain('capital')
      expect(sections.questions).toContain('钱在进还是在出')
      expect(sections.questions).toContain('稳定币 7 日与 30 日变化')
      expect(sections.slices).toContain('etf-net-flow-3d-usd')
      expect(sections.slices).toContain('divergence-flows-price')
      expect(spec.outputContract).toBe(CAPITAL_OUTPUT_CONTRACT)
      expect(spec.outputContract).not.toContain('"knownFacts"')
      expect(spec.outputContract).not.toContain('"transmissionHypotheses"')
      expect(spec.outputContract).not.toContain('"evidenceRefs"')
      expect(spec.outputContract).toContain('divergences')
    }
  )

  it.each(indexFixture.cases.map(testCase => [testCase.id, testCase] as const))(
    '%s：validateOutput 与切前产品结果逐项相等（合格、形状拒收、引用缺失、非法 JSON）',
    async (_id, testCase) => {
      const fixture = read<RunFixture>(`${testCase.id}.run.json`)
      const validation = read<ValidationFixture>(`${testCase.id}.validateOutput.json`)
      const context = runContextOf(fixture)
      for (const item of validation.cases) {
        if (item.name === 'invalid-json') {
          // 能力 validate 拿的是已解析输出；非法 JSON 由平台驱动在进入能力前映射。
          expect(item.verdict).toMatchObject({ ok: false, errorCode: 'analysis-invalid-json' })
          continue
        }
        const verdict = await validateCapitalOutput({
          ...context,
          snapshot,
          output: JSON.parse(item.raw)
        } as never)
        if (item.verdict.ok) {
          expect(verdict.ok, item.name).toBe(true)
          if (verdict.ok) {
            expect(verdict.output, item.name).toEqual(item.verdict.value)
            expect(verdict.redactions ?? [], item.name).toEqual(item.verdict.redactions ?? [])
            expect(verdict.notApplicable ?? [], item.name).toEqual(item.verdict.notApplicable ?? [])
          }
        } else {
          expect(verdict, item.name).toMatchObject({
            ok: false,
            errorCode: item.verdict.errorCode,
            ...(item.verdict.rule === undefined ? {} : { rule: item.verdict.rule }),
            ...(item.verdict.detail === undefined ? {} : { detail: item.verdict.detail })
          })
        }
      }
    }
  )

  it.each(indexFixture.cases.map(testCase => [testCase.id, testCase] as const))(
    '%s：落库 summary/predictions/timeline、推送与 work record 基线',
    (_id, testCase) => {
      const fixture = read<RunFixture>(`${testCase.id}.run.json`)
      const records = read<RecordsFixture>(`${testCase.id}.records.json`)
      expect(records.committed.runId).toBe(String(fixture.run.id))
      expect(records.committed.summary).toMatchObject({
        id: 'mi-as-golden-1', schemaVersion: 3, analysisRunId: fixture.run.id,
        eventGroupId: fixture.run.eventGroupId, version: 1
      })
      expect(records.committed.predictions).toHaveLength(1)
      expect(records.committed.predictions[0]?.summaryId).toBe(records.committed.summary.id)
      expect(records.committed.timeline).toMatchObject({
        id: 'mi-tl-golden-3', kind: 'analysis', status: 'published',
        summaryRef: records.committed.summary.id, analysisRunId: fixture.run.id
      })
      expect(records.push.notice).toMatchObject({ runId: fixture.run.id, triggerKey: fixture.run.triggerKey })
      expect(records.push.request?.eventTypeId).toBe('market-intelligence.analysis.conclusion')
      expect(records.push.request?.rendered['zh-CN']?.title).toContain('未羊')
      expect(records.push.request?.rendered['zh-CN']?.body).toBe(records.committed.summary.conclusion.summary)
      expect(records.push.outcome?.state).toBe('pushed')

      const db = new DatabaseSync(':memory:')
      db.exec('create table mi_analysis_runs (id text primary key, trigger_key text, module_id text, snapshot_id text)')
      db.exec('create table mi_analysis_snapshots (id text primary key, facts_json text)')
      db.prepare('insert into mi_analysis_snapshots (id, facts_json) values (?, ?)').run(String(snapshot.id), JSON.stringify(snapshot.facts))
      db.prepare('insert into mi_analysis_runs (id, trigger_key, module_id, snapshot_id) values (?, ?, ?, ?)')
        .run(String(fixture.run.id), String(fixture.run.triggerKey), String(fixture.run.moduleId), String(snapshot.id))
      expect(capitalWorkLogContentOfRun(db, String(fixture.run.id))).toEqual(records.workRecord.workLogContent)
      const capitalRecord = capitalWorkRecordOf({
        runId: String(fixture.run.id),
        profileId: 'capital',
        triggerKey: String(fixture.run.triggerKey),
        asOf: '2026-12-20T00:00:00.000Z',
        modelCalls: 0,
        facts: snapshot.facts.map(fact => ({
          metric: String(fact.metric),
          value: typeof fact.value === 'number' ? fact.value : null,
          ...(fact.observedAt === undefined ? {} : { observedAt: String(fact.observedAt) })
        })),
        narrative: null
      }, { now: () => '2026-12-20T00:00:00.000Z' })
      expect(capitalRecord).toEqual(records.workRecord.capitalRecord)
    }
  )
})
