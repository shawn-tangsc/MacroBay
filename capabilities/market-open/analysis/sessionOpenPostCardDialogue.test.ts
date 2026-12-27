/**
 * 酉鸡旧盘口对话档（session-open）观点卡端到端：真实五问 + postCard 问走对话循环 →
 * `dialogueRecordOf` 产出 `value.postCard` → `marketRuntimeLine.persist` 落摘要并调
 * `recordAnalysisPostCard` → `submitInternalCandidate` 写出 pool=view / source_kind=analysis
 * 的候选（provider=zodiac-rooster）。
 *
 * 答「不送」/ 空 / postCard 问失败都不产生观点卡，五问正文照旧成功落库。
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
import { MARKET_OPEN_ROOSTER_AGENT_ID, marketOpenAgentRoles } from '../agents/roles'
import { sessionOpenProfile } from './sessionOpenProfile'

const AS_OF = '2026-12-27T00:00:00.000Z'
const PREVIOUS = '过去 8 小时 BTC 涨 1.2%，比 ETH 强。'
const JUDGEMENT = '资金费率转正、持仓在加，短线买盘在推。'
const EXPECTATION = '后面 8 小时偏震荡，等确认。'
const PLAN = '别追第一根。\n建议：等回踩确认再分批\n避免：在第一根放量里追'
const CHIP = '方向：震荡'
const CARD = 'BTC 短线偏多，管到下一次资金费率结算；跌破 88,000 且持仓转减就重看。'

const fact = (metric: string, value: number | string, unit: string | null, subject = 'BTC', asOf = AS_OF): SessionDialogueEngineFact => ({
  metric, value, unit, subject, observedAt: asOf, asOf,
  sourceLabel: '来源', factId: `f-${metric}-${subject}`, evidenceRefId: `e-${metric}-${subject}`
})

const FACTS: readonly SessionDialogueEngineFact[] = [
  fact('price-return-8h', 1.2, 'percent', 'BTC'),
  fact('funding-rate-percent', 0.01, 'percent', 'BTC'),
  fact('scheduled-at', '2026-12-27T12:00:00.000Z', 'UTC', 'CPI'),
  fact('scheduled-date', '2026-12-27', 'date', 'CPI'),
  fact('event-name', 'US CPI', null, 'CPI'),
  fact('importance', 'high', null, 'CPI')
]

const ROOSTER = marketOpenAgentRoles.find(role => role.agentId === MARKET_OPEN_ROOSTER_AGENT_ID)!
const ROOSTER_TITLE = ROOSTER.title

const run = {
  id: 'mi-ar-session-open-postcard',
  eventGroupId: 'eg-session-open-postcard',
  triggerKey: 'schedule.asia.open',
  queuedAt: AS_OF,
  analysisKind: 'market',
  analysisPhase: 'analysis',
  moduleId: null,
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
    idFactory: () => 'id-session-open-postcard',
    recordAnalysisPostCard: hook,
    logPushDiagnostic: vi.fn()
  }
  return { deps: deps as never, commit }
}

async function dialogueWith(postCardReply: Readonly<{ ok: true; text: string } | Readonly<{ ok: false; errorCode: string }>>) {
  const answers = [PREVIOUS, JUDGEMENT, EXPECTATION, PLAN, CHIP]
  let index = 0
  const outcome = await runSessionDialogueForProfile({
    runId: 'mi-ar-session-open-postcard',
    asOf: AS_OF,
    profile: sessionOpenProfile,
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
  return dialogueRecordOf({ dialogue: outcome as never, profile: sessionOpenProfile })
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
      sourceLabel: ROOSTER_TITLE,
      providerId: MARKET_OPEN_ROOSTER_AGENT_ID,
      providerLabel: ROOSTER_TITLE,
      ...(Number.isFinite(at) ? { sourcePublishedAt: at, eventAt: at } : {})
    })
    expect(result.ok).toBe(true)
  }
}

afterEach(() => {
  setCandidateToolPort(undefined)
})

describe('酉鸡会话档观点卡端到端：五问 + postCard → 摘要 → 候选池', () => {
  it('回答了观点卡正文：摘要带 postCard、五问照旧、写口被调、候选池落一条 analysis 候选（zodiac-rooster）', async () => {
    const database = seeded()
    const record = await dialogueWith({ ok: true, text: CARD })
    expect(record.value.postCard).toEqual({ text: CARD })
    expect(record.value.conclusion.summary).toBeTruthy()
    expect((record.value.sessionTrace as readonly { questionId: string }[]).some(entry => entry.questionId === 'postCard')).toBe(false)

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
      provider_id: 'zodiac-rooster',
      provider_label: ROOSTER_TITLE,
      source_ref: 'analysis-run:mi-ar-session-open-postcard',
      source_label: ROOSTER_TITLE,
      text: CARD,
      status: 'pending_gate'
    })
  })

  it('回答「不送」：无 postCard、写口不调、不落候选，分析仍成功落库', async () => {
    const database = seeded()
    const record = await dialogueWith({ ok: true, text: '不送' })
    expect(Object.hasOwn(record.value, 'postCard')).toBe(false)
    expect(record.value.conclusion.summary).toBeTruthy()

    const recorded = { calls: 0 }
    const { deps, commit } = makeDeps(writeHook(recorded))
    await marketRuntimeLine.persist(run, record.value as never, deps)

    expect(commit).toHaveBeenCalledTimes(1)
    expect(recorded.calls).toBe(0)
    const count = database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }
    expect(Number(count.n)).toBe(0)
  })

  it('postCard 问空答：无 postCard、写口不调、不落候选，分析仍成功落库', async () => {
    const database = seeded()
    const record = await dialogueWith({ ok: true, text: '   ' })
    expect(Object.hasOwn(record.value, 'postCard')).toBe(false)
    expect(record.value.conclusion.summary).toBeTruthy()

    const recorded = { calls: 0 }
    const { deps, commit } = makeDeps(writeHook(recorded))
    await marketRuntimeLine.persist(run, record.value as never, deps)

    expect(commit).toHaveBeenCalledTimes(1)
    expect(recorded.calls).toBe(0)
    const count = database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }
    expect(Number(count.n)).toBe(0)
  })

  it('postCard 问调用失败：无 postCard、五问照旧成功、写口不调、不落候选', async () => {
    const database = seeded()
    const record = await dialogueWith({ ok: false, errorCode: 'provider-error' })
    expect(Object.hasOwn(record.value, 'postCard')).toBe(false)
    expect(record.value.conclusion.summary).toContain('别追第一根')

    const recorded = { calls: 0 }
    const { deps, commit } = makeDeps(writeHook(recorded))
    await marketRuntimeLine.persist(run, record.value as never, deps)

    expect(commit).toHaveBeenCalledTimes(1)
    expect(recorded.calls).toBe(0)
    const count = database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }
    expect(Number(count.n)).toBe(0)
  })
})
