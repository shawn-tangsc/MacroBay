/**
 * 戌狗观点卡端到端（2026-12-27）：真实 `positioningProfile` 走一遍对话循环 →
 * `dialogueRecordOf` 产出 `value.postCard` → `marketRuntimeLine.persist` 落摘要并调
 * `recordAnalysisPostCard` → `submitInternalCandidate` 写出 pool=view / source_kind=analysis
 * 的候选（provider=zodiac-dog）。
 *
 * 走真实对话循环与真实候选写口（内存 SQLite）；「不送」/空答/观点卡问失败都不产生观点卡，
 * 分析仍成功落库。
 */
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createCandidateToolPort,
  createPublishBoardStore,
  setCandidateToolPort,
  submitInternalCandidate
} from '@capabilities/we-media'
import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import { runSessionDialogueForProfile, type SessionDialogueEngineFact } from '@platform/ai/analysis-run/run/sessionDialogueEngine'

import { dialogueRecordOf } from '../../briefing/analysis/analysisSessionDialogueRecord'
import { marketRuntimeLine } from '../../briefing/analysis/marketRuntimeLine'
import { DERIVATIVES_DOG_AGENT_ID, derivativesAgentDeclarations } from '../agents/roles'
import { positioningProfile } from './positioningProfile'

const AS_OF = '2026-12-27T00:00:00.000Z'
const REPORT = 'BTC、ETH 都是新多，费率 0.007514% 偏高——这波涨是杠杆撑起来的；别追多，有单的降杠杆。'
const CARD = 'BTC、ETH 都是新多，杠杆撑起来的涨；管到下一次 00:00 UTC 结算，跌破 46800 且 24 小时持仓转减就重看。'

const fact = (metric: string, value: number | string, unit: string | null, subject = 'BTC'): SessionDialogueEngineFact => ({
  metric, value, unit, subject, observedAt: AS_OF, asOf: AS_OF,
  sourceLabel: '来源', factId: `f-${metric}-${subject}`, evidenceRefId: `e-${metric}-${subject}`
})

const FACTS: readonly SessionDialogueEngineFact[] = [
  fact('open-interest-notional-usd', 5_254_000_000, 'USD', 'BTC'),
  fact('open-interest-change-24h-pct', 1.66, 'percent', 'BTC'),
  fact('open-interest-notional-usd', 3_927_000_000, 'USD', 'ETH'),
  fact('open-interest-change-24h-pct', 5.33, 'percent', 'ETH'),
  fact('funding-rate-percent', 0.007514, 'percent', 'BTC'),
  fact('funding-rate-percent', -0.000422, 'percent', 'ETH'),
  fact('price-return-24h', 3.7, 'percent', 'BTC'),
  fact('long-short-ratio-top-position', 1.6476, null, 'BTC'),
  fact('footprint-densest-low-usd', 44400, 'USD', 'BTC'),
  fact('footprint-densest-high-usd', 44700, 'USD', 'BTC'),
  fact('footprint-densest-share-percent', 12.5, 'percent', 'BTC'),
  fact('footprint-densest-distance-pct', 2.5, 'percent', 'BTC'),
  fact('liquidation-band-below-distance-pct', 2.1, 'percent', 'BTC'),
  fact('funding-next-settlement-at', '2026-12-27T08:00:00.000Z', 'UTC', 'BTC')
]

const DOG = derivativesAgentDeclarations.find(role => role.id === DERIVATIVES_DOG_AGENT_ID)!
const DOG_TITLE: string = DOG.displayTitle ?? '戌狗 · 合约赌坊'
const run = {
  id: 'mi-ar-positioning-postcard',
  eventGroupId: 'eg-positioning-postcard',
  triggerKey: 'signal.open-interest.liq-band-near',
  queuedAt: AS_OF,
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
    snapshot: { asOf: AS_OF, facts: [], evidenceRefs: [] },
    now: AS_OF,
    idFactory: () => 'id-positioning-postcard',
    recordAnalysisPostCard: hook,
    logPushDiagnostic: vi.fn()
  }
  return { deps: deps as never, commit }
}

async function dialogueWith(postCardReply: Readonly<{ ok: true; text: string } | Readonly<{ ok: false; errorCode: string }>>) {
  const answers = [
    'BTC、ETH 都是新多：持仓 24 小时 +1.66%，价格 24 小时 +3.7%，费率 0.007514% 偏高。',
    '最密带在 44,400–44,700；强平带是估算，下方距现价 2.1%；下一次结算 08:00 UTC。',
    REPORT
  ]
  let index = 0
  const outcome = await runSessionDialogueForProfile({
    runId: 'mi-ar-positioning-postcard',
    asOf: AS_OF,
    profile: positioningProfile,
    facts: FACTS,
    evidenceRefs: [],
    language: 'zh-CN',
    directionTerms: ANALYSIS_DIRECTION_TERMS,
    metricName: metric => metric,
    signal: undefined,
    now: () => AS_OF,
    timeoutMs: 30_000,
    invokeText: async () => {
      if (index < answers.length) return { ok: true as const, text: answers[index++]! }
      index += 1
      return postCardReply
    }
  })
  expect(outcome.kind).toBe('ok')
  if (outcome.kind !== 'ok') throw new Error('dialogue failed')
  return dialogueRecordOf({ dialogue: outcome as never, profile: positioningProfile })
}

function writeHook(recorded: { calls: number }): (input: Readonly<{ run: never; summary: Record<string, unknown> }>) => void {
  return ({ run: writtenRun, summary }) => {
    recorded.calls += 1
    const card = summary.postCard as Readonly<{ text: string }> | undefined
    if (card === undefined) return
    const at = Date.parse(String(summary.createdAt))
    const result = submitInternalCandidate({
      pool: 'view',
      text: card.text,
      sourceRef: `analysis-run:${(writtenRun as { id: string }).id}`,
      sourceLabel: DOG_TITLE,
      providerId: DERIVATIVES_DOG_AGENT_ID,
      providerLabel: DOG_TITLE,
      ...(Number.isFinite(at) ? { sourcePublishedAt: at, eventAt: at } : {})
    })
    expect(result.ok).toBe(true)
  }
}

afterEach(() => {
  setCandidateToolPort(undefined)
})

describe('戌狗观点卡端到端：模型回答 → 摘要 → 候选池', () => {
  it('答了观点卡正文：摘要带 postCard、写口被调、候选池落一条 analysis 候选（zodiac-dog）', async () => {
    const database = seeded()
    const record = await dialogueWith({ ok: true, text: CARD })
    expect(record.value.postCard).toEqual({ text: CARD })

    const recorded = { calls: 0 }
    const { deps, commit } = makeDeps(writeHook(recorded))
    await marketRuntimeLine.persist(run, record.value as never, deps)

    expect(commit).toHaveBeenCalledTimes(1)
    const written = commit.mock.calls[0]![0] as { summary: { postCard?: { text: string } } }
    expect(written.summary.postCard).toEqual({ text: CARD })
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
      provider_label: DOG_TITLE,
      source_ref: 'analysis-run:mi-ar-positioning-postcard',
      source_label: DOG_TITLE,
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

  it('观点卡问空答：无 postCard、写口不调、不落候选，分析仍成功落库', async () => {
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

  it('观点卡问调用失败：无 postCard、写口不调、不落候选，分析仍成功落库', async () => {
    const database = seeded()
    const record = await dialogueWith({ ok: false, errorCode: 'provider-error' })
    expect(Object.hasOwn(record.value, 'postCard')).toBe(false)
    expect(record.value.conclusion.summary).toContain('别追多')

    const recorded = { calls: 0 }
    const { deps, commit } = makeDeps(writeHook(recorded))
    await marketRuntimeLine.persist(run, record.value as never, deps)

    expect(commit).toHaveBeenCalledTimes(1)
    expect(recorded.calls).toBe(0)
    const count = database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }
    expect(Number(count.n)).toBe(0)
  })
})
