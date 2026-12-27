/**
 * 辰龙 ust-rates 档可选 postCard 问端到端：真实对话循环 → dialogueRecordOf → 摘要带 postCard
 * → recordAnalysisPostCard 钩子写候选（provider=zodiac-dragon）；不送 / 空 / 失败不产卡且分析成功。
 */
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { ustRatesProfile } from '@capabilities/macro-research'
import {
  createCandidateToolPort, createPublishBoardStore, setCandidateToolPort, submitInternalCandidate
} from '@capabilities/we-media'
import { runSessionDialogueForProfile } from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { dialogueRecordOf } from './analysisSessionDialogueRecord'
import { marketRuntimeLine } from './marketRuntimeLine'

const CARD = '实际利率高位、政策路径偏紧，对 BTC/ETH 与美股偏空，管到下次 FOMC；10 年期 4.99%（截至 12-24 16:37，FRED），失效条件：10 年期回到 4.90% 下方。'
const ANSWERS = {
  conclusion: '利率高位、政策偏紧，对风险资产偏空，置信度中，管到下次 FOMC。',
  why: '10 年期 4.99%、实际利率 2.86%，政策概率升至 88%。',
  pricing: '下次会议加息 25bp 概率 88%，较 24 小时前 +1pp。',
  invalidation: '若 10 年期收益率回到 4.90% 下方则推翻。',
  plan: '先看下一个 CPI。\n建议：降低久期风险资产敞口。\n避免：追高长久期资产。\n数据截至：2026-12-27 12:00 GMT+8'
} as const

const run = {
  id: 'mi-ar-dragon-postcard',
  eventGroupId: 'eg-dragon-postcard',
  triggerKey: 'signal.ust-rates.curve-shift',
  queuedAt: '2026-12-27T00:00:00.000Z',
  analysisKind: 'market',
  analysisPhase: 'analysis',
  moduleId: 'ust-rates',
  triggerEventKey: null
} as never

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => 1_800_000_000_000)
  setCandidateToolPort(createCandidateToolPort(store))
  return database
}

function makeDeps(hook: (input: Readonly<{ run: never; summary: Record<string, unknown> }>) => void) {
  const commit = vi.fn()
  const deps = {
    repository: {
      getEventGroup: () => ({ currentSummaryId: null }),
      commitSuccessfulAnalysis: commit,
      latestSummaryVersion: () => 0,
      recordPushOutcome: vi.fn(),
      triggerReasonOf: () => undefined
    },
    snapshot: { asOf: '2026-12-27T00:00:00.000Z', facts: [], evidenceRefs: [] },
    now: '2026-12-27T00:00:00.000Z',
    idFactory: () => 'id-dragon-postcard',
    recordAnalysisPostCard: hook,
    logPushDiagnostic: vi.fn()
  }
  return { deps: deps as never, commit }
}

async function dialogueWith(postCardReply: Readonly<{ ok: true; text: string } | Readonly<{ ok: false; errorCode: string }>>) {
  const answers = [ANSWERS.conclusion, ANSWERS.why, ANSWERS.pricing, ANSWERS.invalidation, ANSWERS.plan]
  let index = 0
  const outcome = await runSessionDialogueForProfile({
    runId: 'mi-ar-dragon-postcard',
    asOf: '2026-12-27T00:00:00.000Z',
    profile: ustRatesProfile,
    facts: [],
    evidenceRefs: [],
    language: 'zh-CN',
    signal: undefined,
    directionTerms: ['偏多', '偏空', '震荡'],
    metricName: () => undefined,
    now: () => '2026-12-27T00:00:00.000Z',
    timeoutMs: 30_000,
    invokeText: async () => {
      if (index < answers.length) return { ok: true, text: answers[index++]! }
      index += 1
      return postCardReply
    }
  })
  expect(outcome.kind).toBe('ok')
  if (outcome.kind !== 'ok') throw new Error('dialogue failed')
  return dialogueRecordOf({ dialogue: outcome as never, profile: ustRatesProfile })
}

function writeHook(recorded: { calls: number }): (input: Readonly<{ run: never; summary: Record<string, unknown> }>) => void {
  return ({ run: writtenRun, summary }) => {
    recorded.calls += 1
    const card = summary.postCard as Readonly<{ text: string }> | undefined
    if (card === undefined) return
    const result = submitInternalCandidate({
      pool: 'view',
      text: card.text,
      sourceRef: `analysis-run:${(writtenRun as { id: string }).id}`,
      sourceLabel: '辰龙 · 观潮利率观察',
      providerId: 'zodiac-dragon',
      providerLabel: '辰龙 · 观潮利率观察',
      sourcePublishedAt: Date.parse(String(summary.createdAt)),
      eventAt: Date.parse(String(summary.createdAt))
    })
    expect(result.ok).toBe(true)
  }
}

afterEach(() => {
  setCandidateToolPort(undefined)
})

describe('辰龙 ust-rates 档 postCard 问端到端', () => {
  it('答了观点卡正文：摘要带 postCard、写口被调、候选池落一条 analysis 候选（zodiac-dragon）', async () => {
    const database = seeded()
    const record = await dialogueWith({ ok: true, text: CARD })
    expect(record.value.postCard).toEqual({ text: CARD })

    const recorded = { calls: 0 }
    const { deps, commit } = makeDeps(writeHook(recorded))
    await marketRuntimeLine.persist(run, record.value as never, deps)

    expect(commit).toHaveBeenCalledTimes(1)
    const summary = commit.mock.calls[0]![0] as { summary: { postCard?: { text: string } } }
    expect(summary.summary.postCard).toEqual({ text: CARD })
    expect(recorded.calls).toBe(1)

    const rows = database.prepare(
      'select pool, content_kind, source_kind, provider_kind, provider_id, provider_label, source_ref, source_label, text, status from we_media_candidate'
    ).all() as readonly Record<string, unknown>[]
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      pool: 'view',
      content_kind: 'text',
      source_kind: 'analysis',
      provider_kind: 'agent',
      provider_id: 'zodiac-dragon',
      provider_label: '辰龙 · 观潮利率观察',
      source_ref: 'analysis-run:mi-ar-dragon-postcard',
      text: CARD,
      status: 'pending_gate'
    })
  })

  it('回答「不送」：无 postCard、写口不调、不落候选，分析仍成功落库', async () => {
    const database = seeded()
    const record = await dialogueWith({ ok: true, text: '不送' })
    expect(Object.hasOwn(record.value, 'postCard')).toBe(false)

    const recorded = { calls: 0 }
    const { deps, commit } = makeDeps(writeHook(recorded))
    await marketRuntimeLine.persist(run, record.value as never, deps)

    expect(commit).toHaveBeenCalledTimes(1)
    expect(recorded.calls).toBe(0)
    const count = database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }
    expect(Number(count.n)).toBe(0)
  })

  it('回答留空：无 postCard、写口不调、不落候选，分析仍成功落库', async () => {
    const database = seeded()
    const record = await dialogueWith({ ok: true, text: '   ' })
    expect(Object.hasOwn(record.value, 'postCard')).toBe(false)

    const recorded = { calls: 0 }
    const { deps, commit } = makeDeps(writeHook(recorded))
    await marketRuntimeLine.persist(run, record.value as never, deps)

    expect(commit).toHaveBeenCalledTimes(1)
    expect(recorded.calls).toBe(0)
    const count = database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }
    expect(Number(count.n)).toBe(0)
  })

  it('观点卡问调用失败：无 postCard、无缺口、写口不调、不落候选，分析仍成功落库', async () => {
    const database = seeded()
    const record = await dialogueWith({ ok: false, errorCode: 'provider-error' })
    expect(Object.hasOwn(record.value, 'postCard')).toBe(false)
    expect(record.value.conclusion.dataGaps).toEqual([])

    const recorded = { calls: 0 }
    const { deps, commit } = makeDeps(writeHook(recorded))
    await marketRuntimeLine.persist(run, record.value as never, deps)

    expect(commit).toHaveBeenCalledTimes(1)
    expect(recorded.calls).toBe(0)
    const count = database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }
    expect(Number(count.n)).toBe(0)
  })
})
