import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { setGroupTaskRooms, forgetGroupTaskRoomsForTest } from '@platform/ai/agent/capabilities/groupTask'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import {
  createPostGenerationRunner, postGenerationFallbackFinishPortOf, registerPostAgentDirectory,
  registerPostKickoffCopy, registerPostNewsReadPort, weMediaRoleRows
} from '@capabilities/we-media'
import { postNewsReadPort } from '@capabilities/intelligence'
import { newsInterpretationTemplateText } from '@capabilities/intelligence/browser'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { createCandidateToolPort, setCandidateToolPort, settleFailedPostOrderEffects } from '../candidates/candidateToolPorts'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})
registerPostAgentDirectory(weMediaRoleRows.map((role) => ({
  agentId: role.agentId, title: role.title, en: role.en, zh: role.zh, emoji: role.emoji
})))
registerPostNewsReadPort(postNewsReadPort)
registerPostKickoffCopy({
  receivedLine: newsInterpretationTemplateText.receivedLine['zh-CN'],
  sectionTitles: newsInterpretationTemplateText.sectionTitles['zh-CN']
})

const NOW = 80_000_000_000
const material = {
  itemId: 'news-1', title: '素材标题', body: '素材正文', publishedAt: '2026-12-26T00:00:00.000Z'
}
const BOTS = [
  { id: 'bot-canglin', name: '苍鳞 · 素材' },
  { id: 'bot-molin', name: '墨鳞 · 观点评论' },
  { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }
] as const

function seeded(validHours: number) {
  const db = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const board = createPublishBoardStore(db, () => state.now)
  state.now += 1_000
  const submitted = board.submitCandidate({
    pool: 'material', contentKind: 'text', text: '候选正文',
    providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: 'news-1', sourceLabel: '新闻', idempotencyKey: 'k'
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const candidateId = submitted.candidate.id
  board.claimNextPendingGate('sess')
  const decided = board.decideCandidate({
    candidateId, sessionId: 'sess', outcome: 'accept', canWrite: 'writable',
    validityKind: 'duration', validityHours: validHours, reason: '可写',
    score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }
  })
  if (!decided.ok) throw new Error(decided.reason)
  setCandidateToolPort(createCandidateToolPort(board))
  return { db, state, board, candidateId }
}

function attachPicked(board: ReturnType<typeof createPublishBoardStore>, db: DatabaseSync, workKey: string, candidateId: string, at: number): void {
  db.prepare("update we_media_candidate set status='picked', status_at=?, picked_post_id=? where id=?").run(at, workKey, candidateId)
  board.openPostForCandidate({ id: workKey, originRef: candidateId })
  board.attachPickedPost({ postId: workKey, candidateIds: [candidateId] })
}

afterEach(() => {
  forgetGroupTaskRoomsForTest()
  setCandidateToolPort(undefined)
})

describe('§9.42 自动失败终态副作用：关闭在编行并释放 picked 候选（一次幂等）', () => {
  it('自动 failed：writing→discarded、在编移出、picked 回池/过期；ready/published 不动；重复不二次副作用', async () => {
    const { db, state, board, candidateId } = seeded(24)
    const { db: workDb, store: workLog } = (() => {
      const d = new DatabaseSync(':memory:')
      return { db: d, store: createWorkLogStoreCore(d) }
    })()
    let workKey = ''
    const rooms = {
      createRoom: async (input: { name: string }) => ({ ok: true as const, value: { roomId: 'room-fail', name: input.name } }),
      updateRoom: async (input: { roomId: string; notice?: string }) => ({ ok: true as const, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }),
      postMessage: async () => ({ ok: true as const, value: null }),
      roomIdByName: async () => ({ ok: true as const, value: null }),
      readState: async () => ({ ok: true as const, value: { bots: BOTS.map((bot) => ({ ...bot })) } }),
      progress: async () => ({ ok: true as const, value: [] })
    }
    setGroupTaskRooms(rooms as never)
    // 另一个 ready 与 published 单不受失败副作用影响。
    board.openPost({ id: 'ready-post', at: NOW - 60_000 })
    expect(board.markPostReadyOf({ postId: 'ready-post', title: '有效成稿标题：谁做了什么，代价是什么', body: '稿'.repeat(220), at: NOW - 50_000 })).toBe('ready')
    board.openPost({ id: 'published-post', at: NOW - 60_000 })
    db.prepare("update publish_post set state='published' where id='published-post'").run()
    const runner = createPostGenerationRunner({
      workLog, dataDir: '/tmp/never-read', material,
      deadlineMs: 20, pollMs: 5, stallMs: 20, hardLimitSeconds: 1
    })
    const result = await runner({
      title: material.title, body: material.body, source: 'quoted', flowVersion: 'legacy-8',
      onStart: (key) => {
        workKey = key
        attachPicked(board, db, key, candidateId, state.now)
        // 失败发生在候选有效期后：回池那条未过期则 pooled；另造一条过期候选验证 expired。
      }
    })
    expect(result.ok).toBe(false)
    expect(workKey).toContain('postgen:')
    expect(board.getPost(workKey)?.state).toBe('discarded')
    expect(board.getPost('ready-post')?.state).toBe('ready')
    expect(board.getPost('published-post')?.state).toBe('published')
    expect(board.candidateDetail(candidateId)?.status).toBe('pooled')
    const decisions = db.prepare('select count(*) as n from we_media_candidate_decision').get() as { n: number }
    // 幂等：重复触发同一失败终态副作用，候选与决策数不二次增加。
    expect(settleFailedPostOrderEffects(workKey)).toBe(0)
    expect(settleFailedPostOrderEffects(workKey)).toBe(0)
    expect(board.getPost(workKey)?.state).toBe('discarded')
    expect((db.prepare('select count(*) as n from we_media_candidate_decision').get() as { n: number }).n).toBe(decisions.n)
    void state
    void workDb
  })

  it('失败时过期候选按现有规则 expired（不回 pooled）；兜底 failed 同样收口', async () => {
    const { db, state, board, candidateId } = seeded(1)
    const room = '巳蛇 · 生成帖子 · 过期候选测试 13:00:00'
    const at = NOW + 2 * 3_600_000
    const workKey = `postgen:${room}@${new Date(at).toISOString()}`
    state.now = NOW + 13 * 3_600_000
    attachPicked(board, db, workKey, candidateId, NOW)
    const { store: workLog } = (() => {
      const d = new DatabaseSync(':memory:')
      return { store: createWorkLogStoreCore(d) }
    })()
    const port = postGenerationFallbackFinishPortOf(workLog)
    const result = port({ roomName: room, status: 'failed', detail: '没成', body: '', bodySource: 'none', at })
    expect(result.ok).toBe(true)
    expect(board.getPost(workKey)?.state).toBe('discarded')
    expect(board.candidateDetail(candidateId)?.status).toBe('expired')
  })
})
