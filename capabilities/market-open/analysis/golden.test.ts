import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import type { AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { analysisProfileTexts } from '@capabilities/briefing/browser'

import { sessionOpenRowContent } from '../records/sessionOpenRowContent'
import {
  MARKET_OPEN_OUTPUT_CONTRACT,
  MARKET_OPEN_PROMPT_SYSTEM_RULES,
  buildSessionOpenPrompt,
} from './sessionOpenBase'
import { analysisSessionPromptRules } from './sessionOpenContext'
import { validateSessionOpenOutput } from './sessionOpenValidate'
import {
  buildSessionOpenSnapshot,
  configureMarketOpenRuntime
} from './sessionOpenSnapshot'
import {
  MARKET_OPEN_GOLDEN_AS_OF,
  MARKET_OPEN_GOLDEN_PROSE_LANGUAGE,
  marketOpenGoldenRun,
  marketOpenGoldenRuntime
} from './__fixtures__/golden/sessionOpenGoldenFixture'
import { sessionOpenProfile } from './sessionOpenProfile'

/**
 * S2（§4.1.15）切前 golden 夹具。
 *
 * 夹具由切前实跑落盘（`capabilities/market-open/analysis/__fixtures__/golden/`，生成脚本不留仓库）：
 * - `snapshot.json`：能力 `buildSessionOpenSnapshot` 在固定读数夹具上的实跑输出；
 * - `run.json` / `messages.json`：产品切前 `marketAnalysisLine.buildMessages` 的结构化消息；
 * - `validateOutput.json`：产品切前 `marketAnalysisLine.validate` 的逐项 verdict；
 * - `records.json`：产品切前 `marketAnalysisLine.persist` + 结论 notifier 的落库/推送基线，
 *   以及酉鸡成功行的 `sessionOpenRowContent` 内容。
 *
 * 本用例把能力侧已交付的 `buildSnapshot` / `buildPrompt` / `validateOutput` 钉在夹具上；
 * `messages.json` 与 `records.json` 是 S2 切换时与平台渲染层/产品落库对拍的基线。
 */
const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

const snapshotFixture = read<{
  id: string
  snapshotHash: string
  profileId: string
  asOf: string
  dataCutoff: string
  facts: readonly Record<string, unknown>[]
  missingDomains: readonly string[]
  caveats: readonly string[]
  evidenceRefs: readonly Record<string, unknown>[]
}>('snapshot.json')
const runFixture = read<{
  run: typeof marketOpenGoldenRun & { snapshotHash: string }
  proseLanguage: 'zh-CN' | 'en-US'
  profileId: string
  significanceSignals: readonly unknown[]
}>('run.json')
const messagesFixture = read<readonly Readonly<{ role: string; content: string }>[]>('messages.json')
const validateFixture = read<Record<string, Readonly<{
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
}>>>('validateOutput.json')
const recordsFixture = read<{
  committed: {
    summary: Readonly<{ id: string; schemaVersion: number; analysisRunId: string; eventGroupId: string; version: number; conclusion: Readonly<{ summary: string }> }>
    predictions: readonly Readonly<{ id: string; summaryId: string }>[]
    timeline: Readonly<{ id: string; kind: string; status: string; summaryRef: string; analysisRunId: string }>
  }
  push: Readonly<{
    notice: Readonly<Record<string, unknown>> | null
    request: Readonly<{ eventTypeId: string; rendered: Readonly<Record<string, Readonly<{ title: string; body: string }>>> }> | null
    outcome: Readonly<{ state: string }> | null
    recordedOutcome: Readonly<{ runId: string; state: string; recordedAt: string }> | null
  }>
  workRecord: Readonly<{ actorKey: string; rowContent: Readonly<{ payload: Readonly<Record<string, unknown>> }> | undefined }>
}>('records.json')
const indexFixture = read<{ snapshotHash: string; snapshotHashRecomputed: string }>('index.json')

const runContext = (): Parameters<typeof buildSessionOpenPrompt>[0] => ({
  run: runFixture.run,
  now: MARKET_OPEN_GOLDEN_AS_OF,
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => MARKET_OPEN_GOLDEN_PROSE_LANGUAGE
})

afterEach(() => configureMarketOpenRuntime(undefined))

describe('S2 切前 golden 夹具（§4.1.15）', () => {
  it('buildSnapshot：固定读数夹具下与 golden 逐字段相等，哈希走平台口径', async () => {
    configureMarketOpenRuntime(marketOpenGoldenRuntime())
    const snapshot = await buildSessionOpenSnapshot(runContext())
    expect(snapshot).toEqual(snapshotFixture)
    expect(indexFixture.snapshotHash).toBe(indexFixture.snapshotHashRecomputed)
    expect(snapshot.snapshotHash).toBe(snapshotFixture.snapshotHash)
    expect(buildAnalysisSnapshotHash({
      profileId: snapshot.profileId,
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff,
      facts: snapshot.facts,
      missingDomains: snapshot.missingDomains,
      caveats: snapshot.caveats,
      evidenceRefs: snapshot.evidenceRefs
    })).toBe(snapshot.snapshotHash)
  })

  it('messages 夹具是切前实跑产物，含本次导读、盘口五问与冻结载荷里的 session 段', () => {
    expect(messagesFixture).toHaveLength(2)
    expect(messagesFixture[0]?.role).toBe('system')
    expect(messagesFixture[1]?.role).toBe('user')
    expect(messagesFixture[0]?.content).toContain('本次导读（09-session-open@1）')
    expect(messagesFixture[0]?.content).toContain('定时盘口')
    expect(messagesFixture[0]?.content).toContain('session 段只是待检验的先验')
    const payload = JSON.parse(messagesFixture[1]!.content) as { session?: { open?: string; delayed?: boolean } }
    expect(payload.session?.open).toBe('亚洲盘开盘（本机 08:00）')
    expect(payload.session?.delayed).toBe(true)
  })

  it('base.buildPrompt：导读/档位/题面/切片四段、领域规则与领域契约扩展；不重复整份 schema', async () => {
    const spec = await buildSessionOpenPrompt(runContext())
    expect(spec.profileId).toBe(sessionOpenProfile.id)
    expect(spec.promptVersion).toBe('09-session-open@1')
    expect(spec.skillVersion).toBe('session-open-skill-v1')
    expect(spec.outputSchemaVersion).toBe(3)
    expect(spec.systemRules).toEqual([...MARKET_OPEN_PROMPT_SYSTEM_RULES, analysisSessionPromptRules])
    const oldSystemLines = messagesFixture[0]!.content.split('\n')
    const ruleLineIndexes = (spec.systemRules ?? []).map(rule => oldSystemLines.indexOf(rule))
    expect(ruleLineIndexes).toHaveLength(6)
    expect(ruleLineIndexes.every(index => index >= 0)).toBe(true)
    expect(new Set(ruleLineIndexes).size).toBe(6)
    expect([...ruleLineIndexes].sort((left, right) => left - right)).toEqual(ruleLineIndexes)
    expect(spec.readableNames?.term?.['asia']?.['zh-CN']).toBe('亚洲盘')
    expect(spec.outputContract).toBe(MARKET_OPEN_OUTPUT_CONTRACT)
    expect(spec.outputContract).toContain('领域扩展')
    expect(spec.outputContract).not.toContain('"knownFacts"')
    expect(spec.outputContract).not.toContain('"transmissionHypotheses"')
    expect(spec.outputContract).not.toContain('"evidenceRefs"')

    const sections = Object.fromEntries((spec.sections ?? []).map(section => [section.id, section.text]))
    expect(Object.keys(sections)).toEqual(['guide', 'profile', 'questions', 'slices'])
    expect(sections.guide).toBe(analysisProfileTexts['09-session-open.md'])
    expect(sections.questions).toContain('过去 8 小时这一盘是怎么走的')
    expect(sections.slices).toContain('price-return-8h')
    expect(sections.slices).toContain('scheduled-at')
    expect(sections.profile).toContain('档位：session-open')
    expect(sections).not.toHaveProperty('session')
  })

  it('validateOutput 与切前产品结果逐项相等（合格、缺省动作、半段动作、查询出处、引用、形状）', async () => {
    for (const [name, entry] of Object.entries(validateFixture)) {
      const result = await validateSessionOpenOutput({
        ...runContext(),
        snapshot: snapshotFixture,
        output: JSON.parse(entry.raw)
      } as AnalysisValidateContext)
      const expected = entry.verdict
      if (expected.ok) {
        expect(result.ok, name).toBe(true)
        if (result.ok) {
          expect(result.output, name).toEqual(expected.value)
          expect(result.redactions ?? [], name).toEqual(expected.redactions ?? [])
          expect(result.notApplicable ?? [], name).toEqual(expected.notApplicable ?? [])
        }
      } else {
        expect(result, name).toMatchObject({
          ok: false,
          errorCode: expected.errorCode,
          ...(expected.rule === undefined ? {} : { rule: expected.rule }),
          ...(expected.detail === undefined ? {} : { detail: expected.detail })
        })
      }
    }
    expect(validateFixture.missingSessionPlan?.verdict.ok).toBe(true)
    expect(validateFixture.halfSessionPlan?.verdict).toMatchObject({ ok: false, rule: 'shape:sessionPlan' })
    expect(validateFixture.prosePercentage?.verdict).toMatchObject({ ok: false, rule: 'prose-number-citation' })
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
    expect(recordsFixture.push.recordedOutcome).toMatchObject({
      runId: 'mi-ar-golden-1', state: 'pushed', recordedAt: '2026-12-20T00:10:00.000Z'
    })
    expect(recordsFixture.push.request?.rendered['zh-CN']?.title).toBe('🐔 酉鸡 · 开盘钟楼')
    expect(recordsFixture.push.notice?.summary).toContain(recordsFixture.committed.summary.conclusion.summary)
    expect(recordsFixture.push.request?.rendered['zh-CN']?.body).toContain('过去 8 小时')
    expect(recordsFixture.workRecord.actorKey).toBe('zodiac-rooster')
    expect(recordsFixture.workRecord.rowContent?.payload).toMatchObject({
      session: 'asia', queuedAt: '2026-12-20T00:09:00.000Z'
    })
    expect(recordsFixture.workRecord.rowContent?.payload.summary).toContain('过去 8 小时')

    const db = new DatabaseSync(':memory:')
    db.exec('create table mi_analysis_summaries (analysis_run_id text, version integer, payload_json text)')
    db.prepare('insert into mi_analysis_summaries (analysis_run_id, version, payload_json) values (?,?,?)')
      .run(recordsFixture.committed.summary.analysisRunId, recordsFixture.committed.summary.version, JSON.stringify(recordsFixture.committed.summary))
    const row = sessionOpenRowContent(db, {
      runId: recordsFixture.committed.summary.analysisRunId,
      triggerKey: runFixture.run.triggerKey,
      queuedAt: runFixture.run.queuedAt
    })
    expect(row).toEqual(recordsFixture.workRecord.rowContent)
  })
})
