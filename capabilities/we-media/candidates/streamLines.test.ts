import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { publishChannelPostCore, setPublishChannelPostPorts, setPublishChannelPostRecordHook } from '@platform/channels/publishChannelPostCore'
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { recordPostRevisionDelivery, type PostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { setCandidateJobPort } from './candidateJobPorts'
import { startCandidateOrder } from './candidateOrderStart'
import { registerPostAgentDirectory, registerPostRecordReader, weMediaRoleRows } from '@capabilities/we-media'
import { appendPostOutcomeStreamLineOf, streamNewStepsOf } from '../workflow/postGenerationStepStream'
import { appendReadyPushStreamLineOf, appendSendStreamLineOf } from './streamLines'
import { wirePostBoard } from '../entry/wirePostBoard'
import { runCandidateExpiryJob } from './candidateExpiryJob'

const SCORE = { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 } as const
registerPostAgentDirectory(weMediaRoleRows.map((role) => ({
  agentId: role.agentId, title: role.title, en: role.en, zh: role.zh, emoji: role.emoji
})))

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => Date.now())
  setCandidateToolPort(createCandidateToolPort(store))
  setCandidateJobPort({
    enqueueGate: async () => undefined,
    hasInFlightGate: () => false,
    hasPendingGate: () => false,
    claimNextGate: () => null,
    failGate: () => false,
    sweepGateTimeouts: () => ({ requeued: 0, failed: 0 }),
    expireCandidates: () => 0,
    pendingScoreCandidates: () => [],
    hasUnscoredCandidates: () => false,
    activeScoreBatch: () => undefined,
    createScoreBatch: () => undefined,
    discardScoreBatch: () => undefined,
    pendingTimelinessCandidates: () => [],
    hasPendingTimelinessCandidates: () => false,
    activeTimelinessBatch: () => undefined,
    createTimelinessBatch: () => undefined,
    discardTimelinessBatch: () => undefined
  })
  return { database, store }
}

function pending(store: ReturnType<typeof createPublishBoardStore>, key: string, title = `标题-${key}`): { id: string; session: string } {
  const submitted = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`, title,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'analysis', sourceRef: `topic:${key}`, sourceLabel: key, idempotencyKey: `key-${key}`
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const session = `sess-${key}`
  store.claimNextPendingGate(session)
  return { id: submitted.candidate.id, session }
}

function pooled(store: ReturnType<typeof createPublishBoardStore>, key: string, title = `标题-${key}`): string {
  const { id, session } = pending(store, key, title)
  expect(store.decideCandidate({
    candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable', validityKind: 'none', score: SCORE
  })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
  return id
}

const dirs: string[] = []
afterEach(() => {
  setCandidateToolPort(undefined)
  setCandidateJobPort(undefined)
  setPublishChannelPostPorts(null as never)
  setPublishChannelPostRecordHook(null)
  resetHallStreamForTests()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('§9.18 we-media 动作入流水', () => {
  it('§9.40 成稿推手机与发送确认各写真实动作流水：失败/无通道标红，不复用发布·已发出', () => {
    resetHallStreamForTests()
    appendReadyPushStreamLineOf({ title: '成稿标题', state: 'sent' })
    appendReadyPushStreamLineOf({ title: '成稿标题二', state: 'failed', reason: 'channel-down' })
    appendReadyPushStreamLineOf({ title: '成稿标题三', state: 'no-channel' })
    appendSendStreamLineOf({ title: '成稿标题' })
    const lines = readHallLines()
    const texts = lines.map((line) => line.text)
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 推送手机：成稿标题 已推送手机')
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 推送手机：成稿标题二 没推到手机：channel-down')
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 推送手机：成稿标题三 没推到手机：没有启用的通道')
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 发送：成稿标题 已发')
    expect(lines.find((line) => line.text.includes('channel-down'))?.parts?.some((part) => part.kind === 'failure')).toBe(true)
    expect(lines.find((line) => line.text.includes('没有启用的通道'))?.parts?.some((part) => part.kind === 'failure')).toBe(true)
    expect(lines.find((line) => line.text.includes('已推送手机'))?.parts?.some((part) => part.kind === 'failure')).toBe(false)
    expect(lines.find((line) => line.text.includes('发送：'))?.parts?.some((part) => part.kind === 'failure')).toBe(false)
    expect(texts.some((text) => text.includes('发布：') || text.includes('已发出'))).toBe(false)
  })

  it('初评/补评分/重评/时效复评：每动作一行、真实执行者 zodiac-snake、角色色与分段', () => {
    const { database, store } = seeded()
    const port = createCandidateToolPort(store)
    const accepted = pending(store, 'g1', 'PCE 数据')
    expect(port.decideCandidate({
      candidateId: accepted.id, sessionId: accepted.session, outcome: 'accept', canWrite: 'writable',
      validityKind: 'none', score: SCORE
    })).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    const rejected = pending(store, 'g2', '不收素材')
    port.decideCandidate({
      candidateId: rejected.id, sessionId: rejected.session, outcome: 'reject', canWrite: 'unwritable',
      validityKind: 'none', reason: '不写', score: SCORE
    })
    const failed = pending(store, 'g3', '读不到素材')
    port.decideCandidate({
      candidateId: failed.id, sessionId: failed.session, outcome: 'failed', reason: '读不到'
    })

    // 补评分：候选清分后走批次交分（工具端口包装 → 批次汇总一行）。
    const scored = pooled(store, 's1', '待补评')
    database.prepare(
      `update we_media_candidate
          set score_total = null, score_money = null, score_figure = null, score_drama = null,
              score_audience = null, score_timing = null, score_timing_until = null, score_evidence = null,
              scored_at = null, score_content_hash = null, score_version = null, score_origin = null
        where id = ?`
    ).run(scored)
    const contentHash = String((database.prepare('select content_hash from we_media_candidate where id = ?').get(scored) as { content_hash: string }).content_hash)
    store.createScoreBatch({
      batchId: 'score-stream-1', items: [{ candidateId: scored, contentHash }],
      createdAt: Date.now(), expiresAt: Date.now() + 30 * 60_000
    })
    expect(port.scoreCandidatesByBatch({
      batchId: 'score-stream-1', scores: [{ candidateId: scored, score: SCORE }]
    })).toEqual({ ok: true, batchId: 'score-stream-1', scored: 1 })

    const recheck = pooled(store, 'r1', '旧标题')
    const timeliness = pooled(store, 't1', '旧实际值')
    port.enrichCandidate({ idempotencyKey: 'key-r1', title: '新标题', text: '新正文内容' })
    const tHash = String((database.prepare('select content_hash from we_media_candidate where id = ?').get(timeliness) as { content_hash: string }).content_hash)
    store.createTimelinessBatch({
      batchId: 'timeliness-stream-1', items: [{ candidateId: timeliness, contentHash: tHash }],
      createdAt: Date.now(), expiresAt: Date.now() + 30 * 60_000
    })
    expect(port.reviewCandidatesByBatch({
      batchId: 'timeliness-stream-1',
      verdicts: [{ candidateId: timeliness, action: 'expire', reason: '已公布实际值超过 3 小时' }]
    })).toMatchObject({ ok: true, expired: 1 })

    const lines = readHallLines()
    const texts = lines.map((line) => line.text)
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 初评：PCE 数据 可写 69 分')
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 初评：不收素材 不写')
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 初评：读不到素材 判定未成')
    expect(lines.find((line) => line.text.includes('判定未成'))?.parts?.some((part) => part.kind === 'failure')).toBe(true)
    expect(lines.find((line) => line.text.includes('不收素材'))?.parts?.some((part) => part.kind === 'failure')).toBe(false)
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 补评分：1 条已交分')
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 重评：新标题 内容变化，重新初评')
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 时效复评：移出 旧实际值')
    expect(lines.every((line) => line.actorKey === 'zodiac-snake')).toBe(true)
    expect(lines.every((line) => line.roleColor === 'green')).toBe(true)
    expect(lines.every((line) => line.parts !== undefined && line.parts.map((part) => part.text).join('') === line.text)).toBe(true)
    expect(texts.some((text) => text.includes('候选 '))).toBe(false)
    void recheck
  })

  it('起单：按分/右键/频道各一行（真实执行者巳蛇）', async () => {
    const { store } = seeded()
    const port = createCandidateToolPort(store)
    const id = pooled(store, 'start1', '起单标题')
    const picked = port.pickCandidateDirect({ candidateId: id, reason: 'user-button-score' })
    if (!picked.ok) throw new Error(picked.reason)
    const runner: PostGenerationRunner = (request) => {
      request?.onStart?.('postgen:stream-start@t')
      return new Promise(() => {})
    }
    const started = await startCandidateOrder({
      port, candidates: [{ ...picked.candidate, role: 'primary' }], rollback: () => undefined, runner, trigger: 'score'
    })
    expect(started.ok).toBe(true)
    expect(readHallLines().map((line) => line.text)).toContain('巳蛇 · 新闻编辑部 · 起单：起单标题（按分）')
    expect(readHallLines()[0]?.actorKey).toBe('zodiac-snake')
  })

  it('9 棒每步按真实执行者一行、同一步不重复、redo 重交再写；终态一行', () => {
    const workflow = { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' }
    const run = (at: string): GroupTaskRun => ({
      workKey: 'postgen:steps@t', workflow, roomId: 'r', roomName: 'r', ok: true, detail: '', seconds: 1,
      nudges: 0, redos: 0, stuckAt: null,
      steps: [
        { at, actor: '巳蛇 · 新闻编辑部', name: '初判', data: '初判：能，可写', ms: 1, index: 0 },
        { at, actor: '苍鳞 · 素材', name: '素材单', data: '素材单：事实句', ms: 1, index: 1 },
        { at, actor: '墨鳞 · 观点评论', name: '三候选', data: '三候选：一', ms: 1, index: 2 },
        { at, actor: '墨鳞 · 观点评论', name: '正文', data: '正文内容', ms: 1, index: 6 },
        { at, actor: '巳蛇 · 新闻编辑部', name: '终审', data: '结论：过', ms: 1, index: 8 }
      ]
    }) as unknown as GroupTaskRun
    const first = run('2026-12-25T00:00:00.000Z')
    streamNewStepsOf(first)
    streamNewStepsOf(first)
    const lines = readHallLines()
    expect(lines).toHaveLength(5)
    expect(lines.map((line) => line.actorKey)).toEqual([
      'zodiac-snake', 'publish-material-canglin', 'publish-writer-molin', 'publish-writer-molin', 'zodiac-snake'
    ])
    expect(lines[0]?.text).toContain('初判：能')
    expect(lines[4]?.text).toContain('终审：过')
    // redo 重交：新 at → 同一棒再写一次。
    streamNewStepsOf(run('2026-12-25T00:05:00.000Z'))
    expect(readHallLines()).toHaveLength(10)
    appendPostOutcomeStreamLineOf({ title: '一单标题', status: 'failed' })
    const outcomeLine = readHallLines().at(-1)
    expect(outcomeLine?.text).toBe('巳蛇 · 新闻编辑部 · 生成结果：一单标题 失败')
    expect(outcomeLine?.parts?.some((part) => part.kind === 'failure')).toBe(true)
  })

  it('初评幂等重放只写一行、不重复请求 gate', () => {
    const { store } = seeded()
    let gateRequests = 0
    setCandidateJobPort({
      enqueueGate: async () => { gateRequests += 1 },
      // 模拟还有其它 pending：判完这条仍应入队下一次（有 pending 才入队）。
      hasPendingGate: () => true
    } as never)
    const port = createCandidateToolPort(store)
    const item = pending(store, 'idem1', '幂等候选')
    const input = {
      candidateId: item.id, sessionId: item.session, outcome: 'accept' as const,
      canWrite: 'writable' as const, validityKind: 'none' as const, score: SCORE
    }
    expect(port.decideCandidate(input)).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(port.decideCandidate(input)).toEqual({ ok: true, status: 'pooled', idempotent: true })
    expect(readHallLines().filter((line) => line.text.includes('初评'))).toHaveLength(1)
    expect(gateRequests).toBe(1)
  })

  it('改稿发布/失败各写一行：已发出/没发出去带原因，失败段标红', () => {
    const workKey = 'postgen:revise@t'
    const rows: Array<Record<string, unknown>> = [{
      workKey, revision: 43, actorKey: 'zodiac-snake', eventKind: 'work', status: 'succeeded',
      occurredAt: '2026-12-25T00:00:00.000Z', recordedAt: '2026-12-25T00:00:00.000Z',
      titleKey: 'k', titleParams: {}, detailRef: {},
      payload: {
        post: { title: '改稿标题', body: '改后正文' },
        revise: { version: 43 },
        reviseChannel: { conversationKey: 'conv-1' }
      }
    }]
    const store = {
      detail: () => ({ items: [...rows] }),
      appendWorkLog: (entry: Record<string, unknown>) => { rows.push(entry); return entry }
    }
    registerPostRecordReader({ workLog: store as never })
    recordPostRevisionDelivery(workKey, 'sent')
    const sentLine = readHallLines().find((line) => line.text.includes('改稿：'))
    expect(sentLine?.text).toBe('巳蛇 · 新闻编辑部 · 改稿：改稿标题 已发出')
    expect(sentLine?.actorKey).toBe('zodiac-snake')
    expect(sentLine?.parts?.some((part) => part.kind === 'failure')).toBe(false)

    resetHallStreamForTests()
    recordPostRevisionDelivery(workKey, 'failed', 'channel-down')
    const failedLine = readHallLines().find((line) => line.text.includes('改稿：'))
    expect(failedLine?.text).toBe('巳蛇 · 新闻编辑部 · 改稿：改稿标题 没发出去：channel-down')
    expect(failedLine?.parts?.some((part) => part.kind === 'failure')).toBe(true)
  })
})

describe('§9.18 发布/到期 routine 流水', () => {
  it('发布 recordHook 四值都写一行（成功/失败/无通道），失败段标红', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'we-media-stream-publish-'))
    dirs.push(dataDir)
    wirePostBoard({
      workLog: { appendWorkLog: () => 0, detail: () => ({ items: [] }), list: () => ({ items: [] }) } as never,
      dataDir,
      log: () => undefined
    })
    setPublishChannelPostPorts({ deliver: async () => ({ status: 'sent' as const, at: 1_000 }) })
    await publishChannelPostCore({ requestKey: 'postgen:pub1@t', text: '发布标题一\n\n正文' })
    setPublishChannelPostPorts({ deliver: async () => ({ status: 'failed' as const, at: 1_000 }) })
    await publishChannelPostCore({ requestKey: 'postgen:pub2@t', text: '发布标题二\n\n正文' })
    setPublishChannelPostPorts({ deliver: async () => ({ status: 'no-channel' as const, at: 1_000 }) })
    await publishChannelPostCore({ requestKey: 'postgen:pub3@t', text: '发布标题三\n\n正文' })
    const lines = readHallLines()
    const texts = lines.map((line) => line.text)
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 发布：发布标题一 已发出')
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 发布：发布标题二 没发出去：通道没发出去')
    expect(texts).toContain('巳蛇 · 新闻编辑部 · 发布：发布标题三 没发出去：没有启用的通道')
    expect(lines.find((line) => line.text.includes('发布标题二'))?.parts?.some((part) => part.kind === 'failure')).toBe(true)
    expect(lines.every((line) => line.actorKey === 'zodiac-snake')).toBe(true)
  })

  it('到期移出批次写一行 routine 灰行（0 条不写）', async () => {
    const log = { log: async () => undefined } as never
    await runCandidateExpiryJob(log, {
      port: {
        expireCandidates: () => 2,
        sweepGateTimeouts: () => ({ requeued: 0, failed: 0 }),
        hasPendingGate: () => false,
        hasInFlightGate: () => false,
        enqueueGate: async () => undefined,
        activeScoreBatch: () => undefined,
        hasUnscoredCandidates: () => false,
        activeTimelinessBatch: () => undefined,
        hasPendingTimelinessCandidates: () => false
      } as never
    })
    const lines = readHallLines()
    expect(lines.map((line) => line.text)).toContain('巳蛇 · 新闻编辑部 · 到期移出：2 条')
    expect(lines[0]?.routine).toBe(true)
    resetHallStreamForTests()
    await runCandidateExpiryJob(log, {
      port: {
        expireCandidates: () => 0,
        sweepGateTimeouts: () => ({ requeued: 0, failed: 0 }),
        hasPendingGate: () => false,
        hasInFlightGate: () => false,
        enqueueGate: async () => undefined,
        activeScoreBatch: () => undefined,
        hasUnscoredCandidates: () => false,
        activeTimelinessBatch: () => undefined,
        hasPendingTimelinessCandidates: () => false
      } as never
    })
    expect(readHallLines()).toHaveLength(0)
  })
})
