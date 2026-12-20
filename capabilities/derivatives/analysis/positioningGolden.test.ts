import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import type { EvidenceSnapshot } from '@capabilities/briefing/browser'

import {
  buildPositioningPrompt,
  POSITIONING_OUTPUT_CONTRACT,
  validatePositioningOutput
} from './positioningBase'
import { positioningProfile } from './positioningProfile'

/**
 * S2 第一身份（`derivatives / market / open-interest`）的切前 golden 夹具（§4.1.15）。
 *
 * 夹具由产品切前路径实跑落盘（`analysisModelPrompt.buildAnalysisMessages` /
 * `analysisOutputValidator.validateAnalysisModelOutput` / `frozenEvidenceForRun` /
 * `marketAnalysisLine.persist`，推送走结论请求构造、work record 走 `recordDragonHallEntry` /
 * `analysisWorkLogContentOfRun`），不是手写。本用例钉住快照哈希、buildPrompt 形状、
 * validateOutput 逐项结果与落库/推送/work record 基线；messages 是切换时与平台渲染层对拍的基线。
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
  cases: readonly Readonly<{ name: string; raw: string; verdict: Readonly<Record<string, unknown>> }>[]
}>('validateOutput.json')
const recordsFixture = read<{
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
    hallEntries: readonly Readonly<{ entry: Readonly<Record<string, unknown>>; attempt?: number }>[]
    workLogContent: Readonly<{ titleParams?: Readonly<Record<string, string>>; payload?: Readonly<Record<string, unknown>> }> | null
  }>
}>('records.json')
const indexFixture = read<{
  snapshotHash: string
  snapshotHashRecomputed: string
}>('index.json')

const runContext = (): AnalysisRunContext => ({
  run: runFixture.run as never,
  now: String(runFixture.run.queuedAt),
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => runFixture.proseLanguage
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

  it('messages 夹具是切前实跑产物，含本次导读与完整输出契约', () => {
    expect(messagesFixture).toHaveLength(2)
    expect(messagesFixture[0]?.role).toBe('system')
    expect(messagesFixture[1]?.role).toBe('user')
    expect(messagesFixture[0]?.content).toContain('本次导读（06-positioning@1）')
    expect(messagesFixture[0]?.content).toContain('持仓与费率组合态')
    expect(messagesFixture[0]?.content).toContain('字段结构如下')
  })

  it('base.buildPrompt 交档位/版本/导读/题面/切片/领域规则/词表，outputContract 仅领域扩展', async () => {
    const spec = await buildPositioningPrompt(runContext())
    expect(spec.profileId).toBe(positioningProfile.id)
    expect(spec.promptVersion).toBe('06-positioning@1')
    expect(spec.skillVersion).toBe('positioning-skill-v1')
    expect(spec.outputSchemaVersion).toBe(3)
    // 旧领域规则 8 段逐字照搬切前 golden（旧 system 第 62/71/74/75/76/77/78/79 行），顺序不变；
    // 不带领域词的共享规则与共享骨架不复制进能力 systemRules（仍归平台渲染层）。
    const oldSystem = messagesFixture[0]!.content.split('\n')
    const oldDomainRules = [62, 71, 74, 75, 76, 77, 78, 79].map(lineNumber => oldSystem[lineNumber - 1]!)
    const positions = oldDomainRules.map(rule => (spec.systemRules ?? []).indexOf(rule))
    expect(positions.every(position => position >= 0)).toBe(true)
    expect([...positions].sort((left, right) => left - right)).toEqual(positions)
    expect(spec.systemRules).toHaveLength(oldDomainRules.length)
    expect(spec.systemRules?.join('\n')).toContain('持仓与费率组合态')
    expect(spec.systemRules?.join('\n')).not.toContain('共享硬规则')
    expect(spec.readableNames?.metric?.['funding-rate-percent']?.['zh-CN']).toBe('资金费率')
    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections).sort()).toEqual(['guide', 'profile', 'questions', 'slices'])
    expect(sections.guide).toContain('永续持仓')
    expect(sections.profile).toContain('positioning')
    expect(spec.outputContract).toBe(POSITIONING_OUTPUT_CONTRACT)
    expect(spec.outputContract).toContain('领域扩展')
    expect(spec.outputContract).not.toContain('"knownFacts"')
    expect(spec.outputContract).not.toContain('"transmissionHypotheses"')
    expect(spec.outputContract).not.toContain('"evidenceRefs"')
  })

  it('validateOutput 与切前产品结果逐项相等（合格、非法 JSON、形状拒收、引用不一致）', async () => {
    for (const item of validateFixture.cases) {
      let verdict: unknown
      try {
        const output = JSON.parse(item.raw) as unknown
        verdict = await validatePositioningOutput({
          ...runContext(),
          snapshot,
          output
        } as never)
      } catch (error) {
        // 与 createHooksAnalysisRunDriver 对非法 JSON 的映射同形（平台在能力 validate 之前就接住）。
        verdict = error instanceof SyntaxError
          ? { ok: false, errorCode: 'analysis-invalid-json', detailCode: 'analysis-invalid-json' }
          : { ok: false, errorCode: 'analysis-invalid-output-schema', detailCode: error instanceof Error ? error.message : String(error) }
      }
      expect(verdict, item.name).toEqual(item.verdict)
    }
  })

  it('落库 summary/predictions/timeline、推送与 work record 夹具齐全（切前基线）', () => {
    expect(recordsFixture.committed.runId).toBe(String(runFixture.run.id))
    expect(recordsFixture.committed.summary).toMatchObject({
      id: 'mi-as-golden-1', schemaVersion: 3, analysisRunId: runFixture.run.id, eventGroupId: runFixture.run.eventGroupId, version: 1
    })
    expect(recordsFixture.committed.predictions).toHaveLength(1)
    expect(recordsFixture.committed.predictions[0]?.summaryId).toBe(recordsFixture.committed.summary.id)
    expect(recordsFixture.committed.timeline).toMatchObject({
      id: 'mi-tl-golden-3', kind: 'analysis', status: 'published',
      summaryRef: recordsFixture.committed.summary.id, analysisRunId: runFixture.run.id
    })
    expect(recordsFixture.push.notice).toMatchObject({ runId: runFixture.run.id, triggerKey: runFixture.run.triggerKey })
    expect(recordsFixture.push.request?.eventTypeId).toBe('market-intelligence.analysis.conclusion')
    expect(recordsFixture.push.request?.rendered['zh-CN']?.title).toContain('戌狗')
    expect(recordsFixture.push.request?.rendered['zh-CN']?.body).toBe(recordsFixture.committed.summary.conclusion.summary)
    expect(recordsFixture.push.outcome?.state).toBe('pushed')
    expect(recordsFixture.workRecord.hallEntries).toHaveLength(1)
    expect(recordsFixture.workRecord.hallEntries[0]?.entry).toMatchObject({
      actor: 'dragon', kind: 'release-interpretation', detailTable: 'mi_analysis_summaries', detailId: recordsFixture.committed.summary.id
    })
    expect(recordsFixture.workRecord.workLogContent?.titleParams?.object).toContain('BTC 永续')
    expect(String(recordsFixture.workRecord.workLogContent?.payload?.summary)).toContain('24 小时持仓在减')
  })
})
