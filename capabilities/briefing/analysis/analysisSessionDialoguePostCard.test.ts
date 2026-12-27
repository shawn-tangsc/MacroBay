/**
 * 对话档观点卡端到端：对话模型答 `postCard` 问 → dialogueRecordOf 产出 value.postCard
 * → marketRuntimeLine.persist 落摘要并调 recordAnalysisPostCard
 * → submitInternalCandidate 写出 pool=view / source_kind=analysis 的候选（provider=zodiac-dog）。
 *
 * 走的是真实对话循环与真实候选写口（内存 SQLite），不是直接调 validator。
 */
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { SessionProfile } from '@capabilities/shared-contracts'
import {
  createCandidateToolPort,
  createPublishBoardStore,
  setCandidateToolPort,
  submitInternalCandidate
} from '@capabilities/we-media'
import { runSessionDialogueForProfile } from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { dialogueRecordOf } from './analysisSessionDialogueRecord'
import { marketRuntimeLine } from './marketRuntimeLine'

const profile: SessionProfile = {
  id: 'positioning',
  questions: [
    { id: 'reasoning', zh: '仓位在说什么', en: 'What the positioning says', shape: 'prose', fatal: true, metrics: [] },
    { id: 'invalidation', zh: '最近的风险在哪', en: 'Where the nearest risk is', shape: 'prose', fatal: true, metrics: [] },
    { id: 'report', zh: '写给客户的一段话', en: 'The note for the reader', shape: 'prose', fatal: true, metrics: [] },
    { id: 'postCard', zh: '要不要写成观点卡', en: 'Should this become a view card', shape: 'prose', fatal: false, metrics: [] }
  ],
  narrative: { labels: 'positioning', sections: [{ key: 'report', from: ['report'] }] },
  summaryFrom: 'report'
}

const REPORT = 'BTC 下方强平带贴着现价，有单的先降杠杆；跌破 46800 再重看。'
const CARD = 'BTC 下方强平带贴着现价，先降杠杆、收紧止损；跌破 46800 且 24 小时持仓转减就再重看。'

const run = {
  id: 'mi-ar-dog-postcard',
  eventGroupId: 'eg-dog-postcard',
  triggerKey: 'signal.open-interest.liq-band-near',
  queuedAt: '2026-12-27T00:00:00.000Z',
  analysisKind: 'market',
  analysisPhase: 'analysis',
  moduleId: 'open-interest',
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
  const recordPushOutcome = vi.fn()
  const deps = {
    repository: {
      getEventGroup: () => ({ currentSummaryId: null }),
      commitSuccessfulAnalysis: commit,
      latestSummaryVersion: () => 0,
      recordPushOutcome,
      triggerReasonOf: () => undefined
    },
    snapshot: { asOf: '2026-12-27T00:00:00.000Z', facts: [], evidenceRefs: [] },
    now: '2026-12-27T00:00:00.000Z',
    idFactory: () => 'id-dog-postcard',
    recordAnalysisPostCard: hook,
    logPushDiagnostic: vi.fn()
  }
  return { deps: deps as never, commit }
}

async function dialogueWith(postCardReply: Readonly<{ ok: true; text: string } | Readonly<{ ok: false; errorCode: string }>>) {
  const answers = ['BTC/ETH 都是新多，费率 93 分位。', '下方强平带与密集带。', REPORT]
  let index = 0
  const outcome = await runSessionDialogueForProfile({
    runId: 'mi-ar-dog-postcard',
    asOf: '2026-12-27T00:00:00.000Z',
    profile,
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
  return dialogueRecordOf({ dialogue: outcome as never, profile })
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
      sourceLabel: '戌狗 · 合约赌坊',
      providerId: 'zodiac-dog',
      providerLabel: '戌狗 · 合约赌坊',
      sourcePublishedAt: Date.parse(String(summary.createdAt)),
      eventAt: Date.parse(String(summary.createdAt))
    })
    expect(result.ok).toBe(true)
  }
}

afterEach(() => {
  setCandidateToolPort(undefined)
})

describe('对话档观点卡端到端：模型回答 → 摘要 → 候选池', () => {
  it('答了观点卡正文：摘要带 postCard、写口被调、候选池落一条 analysis 候选（zodiac-dog）', async () => {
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
      provider_id: 'zodiac-dog',
      provider_label: '戌狗 · 合约赌坊',
      source_ref: 'analysis-run:mi-ar-dog-postcard',
      source_label: '戌狗 · 合约赌坊',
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

  it('观点卡问调用失败：无 postCard、写口不调、不落候选，分析仍成功落库', async () => {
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
