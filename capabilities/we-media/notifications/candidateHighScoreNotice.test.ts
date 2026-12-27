import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createCandidateToolPort, type CandidateToolPort } from '../candidates/candidateToolPorts'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { WE_MEDIA_NOTIFICATION_EVENT_IDS, WE_MEDIA_PRODUCT_ID } from '../contracts/weMediaIdentity'
import {
  CANDIDATE_HIGH_SCORE_HEADLINE_MAX_CHARS,
  CANDIDATE_HIGH_SCORE_THRESHOLD,
  candidateHighScoreHeadlineOf,
  candidateHighScoreNoticeOf,
  candidateHighScoreSourceOf,
  type CandidateHighScoreNotificationDraft
} from './candidateHighScoreNotice'
import { weMediaNotificationEvents } from './events'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const SCORE_85 = { audience: 5, hook: 3, wallet: 2, timing: 2, source: 3, writable: 3 } as const
const SCORE_84 = { audience: 4, hook: 3, wallet: 3, timing: 2, source: 2, writable: 3 } as const

const flush = async (): Promise<void> => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve()
}

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function pending(
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  overrides: Readonly<Record<string, unknown>> = {}
): { id: string; session: string } {
  const submitted = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `高分候选 ${key}`,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: `news:${key}`, sourceLabel: 'Binance Square', idempotencyKey: key,
    eventAt: state.now - HOUR,
    ...overrides
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const session = `sess-${key}`
  const claimed = store.claimNextPendingGate(session)
  if (claimed?.candidate.id !== submitted.candidate.id) throw new Error(`claim failed ${key}`)
  return { id: submitted.candidate.id, session }
}

describe('§9.48.3 高分通知事件声明与纯构建器', () => {
  it('事件声明：completed / bodyVariants[material,view] / channel / occurrence / dedupe candidate-high-score:{candidateId} / 不穿免打扰；id 常量唯一', () => {
    expect(WE_MEDIA_PRODUCT_ID).toBe('market-intelligence')
    expect(WE_MEDIA_NOTIFICATION_EVENT_IDS.candidateHighScore).toBe('market-intelligence.we-media.candidate-high-score')
    const event = weMediaNotificationEvents.find((entry) => entry.id === WE_MEDIA_NOTIFICATION_EVENT_IDS.candidateHighScore)
    expect(event).toBeDefined()
    expect(event).toMatchObject({
      id: 'market-intelligence.we-media.candidate-high-score',
      category: 'completed',
      requiresUserAction: false,
      requestedDisruptionLevels: ['channel'],
      dedupeKeyTemplate: 'candidate-high-score:{candidateId}',
      dedupeUnit: 'occurrence',
      requestedBypassQuietHours: false
    })
    expect(event?.bodyKeyByVariant).toEqual({
      material: 'notification.event.market-intelligence.we-media.candidate-high-score.body.material',
      view: 'notification.event.market-intelligence.we-media.candidate-high-score.body.view'
    })
    expect(CANDIDATE_HIGH_SCORE_THRESHOLD).toBe(85)
  })

  it('构建：素材/观点两 variant；参数 score/headline/source/why；dedupeVars candidateId；不传 eventTypeId/producerId/deliver/namespace', () => {
    const material = candidateHighScoreNoticeOf({
      candidateId: 'cand-1', pool: 'material', score: 85, title: '某条高分素材',
      text: '正文', sourceLabel: 'Binance Square', providerLabel: '申猴', why: '有明确未来预期',
      occurredAt: '2026-12-27T00:00:00.000Z'
    })
    expect(material).toEqual({
      ok: true,
      draft: {
        dedupeVars: { builder: 'template', vars: { candidateId: 'cand-1' } },
        bodyVariant: 'material',
        bodyParams: { score: '85', headline: '某条高分素材', source: 'Binance Square', why: '有明确未来预期' },
        actions: [],
        occurredAt: '2026-12-27T00:00:00.000Z'
      }
    })
    if (!material.ok) return
    expect('eventTypeId' in material.draft).toBe(false)
    expect('producerId' in material.draft).toBe(false)
    expect('deliver' in material.draft).toBe(false)
    expect('namespace' in material.draft).toBe(false)

    const view = candidateHighScoreNoticeOf({
      candidateId: 'cand-2', pool: 'view', score: 90, text: '第一行观点',
      sourceLabel: '   ', providerLabel: '戌狗 · 合约赌坊', why: '变化明确',
      occurredAt: '2026-12-27T00:00:01.000Z'
    })
    expect(view).toMatchObject({
      ok: true,
      draft: {
        bodyVariant: 'view',
        bodyParams: { score: '90', headline: '第一行观点', source: '戌狗 · 合约赌坊', why: '变化明确' }
      }
    })
  })

  it('headline：标题优先、无标题取首行、去 Markdown/换行并截断 ≤120；source 只取 sourceLabel 否则 providerLabel', () => {
    const long = `${'甲'.repeat(130)}\n乙`
    const headline = candidateHighScoreHeadlineOf({ title: `**${long}**`, text: '忽略' })!
    expect(Array.from(headline)).toHaveLength(CANDIDATE_HIGH_SCORE_HEADLINE_MAX_CHARS)
    expect(headline.endsWith('…')).toBe(true)
    expect(headline).not.toContain('**')
    expect(headline).not.toContain('\n')
    expect(candidateHighScoreHeadlineOf({ text: '## **首句**\n第二行' })).toBe('首句')
    expect(candidateHighScoreHeadlineOf({ title: '   ', text: '\n> [标题](https://example.com/a)\n正文' })).toBe('标题')
    expect(candidateHighScoreHeadlineOf({ text: '   ' })).toBeUndefined()
    expect(candidateHighScoreSourceOf({ sourceLabel: '来源A', providerLabel: '提供方B' })).toBe('来源A')
    expect(candidateHighScoreSourceOf({ sourceLabel: ' ', providerLabel: '提供方B' })).toBe('提供方B')
    expect(candidateHighScoreSourceOf({ sourceLabel: ' ', providerLabel: ' ' })).toBeUndefined()
  })

  it('缺 score/why/headline/source 返回具名 skip；84 不推；85 含', () => {
    const base = {
      candidateId: 'cand-skip', pool: 'material' as const, score: 86, title: '标题',
      text: '正文', sourceLabel: '来源', providerLabel: '提供方', why: '真实理由',
      occurredAt: '2026-12-27T00:00:00.000Z'
    }
    expect(candidateHighScoreNoticeOf({ ...base, score: undefined })).toEqual({ ok: false, reason: 'score-unavailable' })
    expect(candidateHighScoreNoticeOf({ ...base, score: 84 })).toEqual({ ok: false, reason: 'below-threshold' })
    expect(candidateHighScoreNoticeOf({ ...base, score: 85 })).toMatchObject({ ok: true })
    expect(candidateHighScoreNoticeOf({ ...base, why: '  ' })).toEqual({ ok: false, reason: 'why-unavailable' })
    expect(candidateHighScoreNoticeOf({ ...base, title: '', text: ' ' })).toEqual({ ok: false, reason: 'headline-unavailable' })
    expect(candidateHighScoreNoticeOf({ ...base, sourceLabel: '', providerLabel: '' })).toEqual({ ok: false, reason: 'source-unavailable' })
    expect(candidateHighScoreNoticeOf({ ...base, pool: 'other' })).toEqual({ ok: false, reason: 'pool-unavailable' })
  })
})

describe('§9.48.3 首次高分入池触发（candidateToolPorts 异步 fire-and-forget）', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('首次 accept 入池 85 分 → 异步推一次（素材）；候选状态/分数不变；重复/幂等不推', async () => {
    const { store, state } = seeded()
    const calls: CandidateHighScoreNotificationDraft[] = []
    const port = createCandidateToolPort({
      ...store,
      notifyCandidateHighScore: (draft) => { calls.push(draft) }
    })
    const { id, session } = pending(store, state, 'high-material', { title: '标题', text: '正文', sourceLabel: '来源' })
    const result = port.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 12, score: SCORE_85, reason: '真实初评理由'
    })
    expect(result).toMatchObject({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(calls).toHaveLength(0) // 不阻塞 decide：先返回，微任务后推
    await flush()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      dedupeVars: { builder: 'template', vars: { candidateId: id } },
      bodyVariant: 'material',
      bodyParams: { score: '85', headline: '标题', source: '来源', why: '真实初评理由' },
      actions: []
    })
    expect(store.candidateDetail(id)).toMatchObject({ status: 'pooled', validityState: 'ok', score: { total: 85 } })
    // 幂等重放不推。
    expect(port.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 12, score: SCORE_85, reason: '真实初评理由'
    })).toEqual({ ok: true, status: 'pooled', idempotent: true })
    await flush()
    expect(calls).toHaveLength(1)
  })

  it('观点池 85 分同样推 view variant；来源缺 sourceLabel 用 providerLabel', async () => {
    const { store, state } = seeded()
    const calls: CandidateHighScoreNotificationDraft[] = []
    const port = createCandidateToolPort({
      ...store,
      notifyCandidateHighScore: (draft) => { calls.push(draft) }
    })
    const { id, session } = pending(store, state, 'high-view', {
      pool: 'view', providerId: 'zodiac-dog', providerLabel: '戌狗 · 合约赌坊',
      sourceKind: 'analysis', sourceRef: 'analysis-run:run-1', sourceLabel: undefined,
      text: '观点正文首句\n第二行'
    })
    expect(port.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 8, score: SCORE_85, reason: '观点为什么留'
    })).toMatchObject({ ok: true, status: 'pooled', firstGateDecision: true })
    await flush()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      bodyVariant: 'view',
      bodyParams: { score: '85', headline: '观点正文首句', source: '戌狗 · 合约赌坊', why: '观点为什么留' }
    })
  })

  it('84 分不推；dropped/reject/failed/幂等/无 firstGateDecision（重评重判）不推', async () => {
    const { database, store, state } = seeded()
    const calls: CandidateHighScoreNotificationDraft[] = []
    const port = createCandidateToolPort({
      ...store,
      notifyCandidateHighScore: (draft) => { calls.push(draft) }
    })
    const low = pending(store, state, 'low-84', { title: '低分', text: '正文' })
    expect(port.decideCandidate({
      candidateId: low.id, sessionId: low.session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 12, score: SCORE_84, reason: '低分理由'
    })).toMatchObject({ ok: true, status: 'pooled', firstGateDecision: true })
    await flush()
    expect(calls).toHaveLength(0)

    // 既有 gate 决定行后再次 accept（重判/重评）：firstGateDecision 不再带，不推。
    const again = pending(store, state, 'rejudge')
    expect(store.decideCandidate({
      candidateId: again.id, sessionId: again.session, outcome: 'failed', reason: '未成'
    }).ok).toBe(true)
    expect(store.retryCandidate({ candidateId: again.id, reason: '重试' }).ok).toBe(true)
    // retry 后 gate_session_id 已清；重新占用。
    store.claimNextPendingGate('sess-again-1')
    const detail = store.candidateDetail(again.id)
    expect(detail?.status).toBe('pending_gate')
    const sessionRow = database.prepare('select gate_session_id from we_media_candidate where id = ?').get(again.id) as { gate_session_id: string }
    expect(port.decideCandidate({
      candidateId: again.id, sessionId: sessionRow.gate_session_id, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 12, score: SCORE_85, reason: '重判理由'
    })).toMatchObject({ ok: true, status: 'pooled' })
    await flush()
    expect(calls).toHaveLength(0)

    // reject / failed 不推。
    const reject = pending(store, state, 'reject-high')
    expect(port.decideCandidate({
      candidateId: reject.id, sessionId: reject.session, outcome: 'reject', canWrite: 'unwritable',
      validityKind: 'none', score: SCORE_85, reason: '不收'
    })).toMatchObject({ ok: true, status: 'rejected' })
    const failed = pending(store, state, 'failed-high')
    expect(port.decideCandidate({
      candidateId: failed.id, sessionId: failed.session, outcome: 'failed', reason: '读不到'
    })).toMatchObject({ ok: true, status: 'gate_failed' })
    await flush()
    expect(calls).toHaveLength(0)
  })

  it('缺 why 不编造：记 candidate-high-score-skipped(why-unavailable) 不推；候选仍入池；推送失败/抛错只日志不改状态不重试', async () => {
    const { store, state } = seeded()
    const warns: string[] = []
    vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warns.push(args.map(String).join(' ')) })
    const calls: CandidateHighScoreNotificationDraft[] = []
    const port = createCandidateToolPort({
      ...store,
      notifyCandidateHighScore: (draft) => { calls.push(draft) }
    })
    const noWhy = pending(store, state, 'no-why', { title: '无理由候选', text: '正文' })
    expect(port.decideCandidate({
      candidateId: noWhy.id, sessionId: noWhy.session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 12, score: SCORE_85
    })).toMatchObject({ ok: true, status: 'pooled', firstGateDecision: true })
    await flush()
    expect(calls).toHaveLength(0)
    expect(warns.some((line) => line.includes('candidate-high-score-skipped') && line.includes('why-unavailable'))).toBe(true)
    expect(store.candidateDetail(noWhy.id)).toMatchObject({ status: 'pooled', score: { total: 85 } })

    // 推送抛错：不阻断入池、不改状态/分数、不重试。
    let attempts = 0
    const failingPort = createCandidateToolPort({
      ...store,
      notifyCandidateHighScore: () => {
        attempts += 1
        return Promise.reject(new Error('channel-down'))
      }
    })
    const failPush = pending(store, state, 'push-fail', { title: '推送失败候选', text: '正文' })
    expect(failingPort.decideCandidate({
      candidateId: failPush.id, sessionId: failPush.session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 12, score: SCORE_85, reason: '有理由'
    })).toMatchObject({ ok: true, status: 'pooled' })
    await flush()
    expect(attempts).toBe(1)
    expect(warns.some((line) => line.includes('candidate-high-score-submit-failed') && line.includes('channel-down'))).toBe(true)
    expect(store.candidateDetail(failPush.id)).toMatchObject({ status: 'pooled', validityState: 'ok', score: { total: 85 } })
  })

  it('30 条上限 dropped 不推（即使首次 accept 高分）', async () => {
    const calls: CandidateHighScoreNotificationDraft[] = []
    const fakeDetail = {
      id: 'cand-dropped', pool: 'material', title: '被挤出', text: '正文',
      sourceLabel: '来源', providerLabel: '提供方', validityReason: '理由', judgedAt: NOW,
      score: { total: 90 }, scoreFresh: true, decisions: [{ kind: 'gate', outcome: 'accept', scoreTotal: 90, reason: '理由' }]
    }
    const fakePort = {
      decideCandidate: () => ({ ok: true, status: 'discarded', poolAdmission: 'dropped', firstGateDecision: true }),
      candidateDetail: () => fakeDetail,
      submitCandidate: () => ({ ok: false, reason: 'invalid-shape', detail: 'unused' }),
      enrichCandidate: () => ({ ok: false, reason: 'not-found' }),
      discardCandidate: () => ({ ok: false, reason: 'not-found' }),
      retryCandidate: () => ({ ok: false, reason: 'not-found' }),
      candidateContext: () => ({ state: 'available', sections: {}, hotTopics: { state: 'unavailable' } }),
      gateStateOf: () => undefined,
      pickCandidateDirect: () => ({ ok: false, code: 'not-wired' }),
      selectAutoPickCandidates: () => [],
      autoPickSelection: () => ({ candidates: [], baseCount: 0 }),
      scoreCandidatesByBatch: () => ({ ok: false, reason: 'invalid-shape' }),
      reviewCandidatesByBatch: () => ({ ok: false, reason: 'invalid-shape' }),
      findChannelPoolCandidate: () => undefined,
      candidateGateConclusion: () => undefined,
      attachPickedPost: () => 0,
      openPostForCandidate: () => 'opened',
      releasePickedCandidatesByPost: () => 0,
      rollbackPick: () => 0,
      closePostWithoutPublish: () => 'updated',
      listActiveBloggerCandidateRefs: () => [],
      withdrawBloggerCandidates: () => [],
      listValueWithdrawnBloggerCandidateRefs: () => [],
      restoreBloggerCandidates: () => [],
      findBloggerGrowthAlertCandidate: () => undefined,
      hasBloggerGrowthAlert: () => false,
      recordBloggerGrowthAlert: () => false,
      pruneBloggerGrowthAlerts: () => 0,
      listHotTopicProofBackfillTargets: () => [],
      snapshotHotTopicProofBackfill: () => ({ candidates: [], decisions: [] }),
      notifyCandidateHighScore: (draft: CandidateHighScoreNotificationDraft) => { calls.push(draft) }
    } as unknown as CandidateToolPort
    const wrapped = createCandidateToolPort(fakePort)
    expect(wrapped.decideCandidate({
      candidateId: 'cand-dropped', sessionId: 'sess', outcome: 'accept', score: SCORE_85,
      validityKind: 'duration', validityHours: 12, reason: '理由'
    })).toMatchObject({ ok: true, status: 'discarded', poolAdmission: 'dropped' })
    await flush()
    expect(calls).toHaveLength(0)
  })
})
