import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { setCandidateMediaPort } from './candidateMedia'
import { registerPostCandidateSourceReadPort } from '../contracts/candidateSourcePort'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import {
  handleDecidePostCandidate,
  handleGetPostCandidate,
  handleListPostCandidateContext,
  handleReadPostCandidate,
  handleRetryPostCandidate,
  handleSubmitPostCandidate,
  handleReviewPostCandidateTimeliness
} from './toolHandlers'

const NOW = 30_000_000_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store }
}

function claim(database: DatabaseSync, id: string, sessionId: string): void {
  database.prepare(`update we_media_candidate set gate_session_id = ?, gate_claimed_at = ?, gate_attempts = gate_attempts + 1 where id = ?`)
    .run(sessionId, NOW, id)
}

afterEach(() => {
  setCandidateToolPort(undefined)
  setCandidateMediaPort(undefined)
  registerPostCandidateSourceReadPort(undefined)
})

describe('S3 agent 工具 handler（submit/get/read/decide/retry）', () => {
  it('未接线：工具返回 candidates-not-wired，不落库', async () => {
    setCandidateToolPort(undefined)
    await expect(handleSubmitPostCandidate({ pool: 'material', contentKind: 'text', text: 'x' })).resolves.toEqual({ ok: false, reason: 'candidates-not-wired' })
    await expect(handleGetPostCandidate({ candidateId: 'c1' })).resolves.toEqual({ ok: false, reason: 'candidates-not-wired' })
    await expect(handleReadPostCandidate({ candidateId: 'c1', gateSessionId: 's' })).resolves.toEqual({ ok: false, reason: 'candidates-not-wired' })
    await expect(handleDecidePostCandidate({ candidateId: 'c1', sessionId: 's', outcome: 'failed', reason: 'x' })).resolves.toEqual({ ok: false, reason: 'candidates-not-wired' })
  })

  it('submit_post_candidate：记录提交方/来源/用户原话，返回候选 id + pending_gate；幂等重试同一条', async () => {
    const { database } = seeded()
    const input = {
      pool: 'material', contentKind: 'text', text: '申猴给巳蛇的素材正文',
      sourceKind: 'news', sourceRef: 'news-1', sourceLabel: '新闻标题',
      userRequest: '用户原话：别写太猛', idempotencyKey: 'tool-idem-1',
      submittedBy: 'intelligence', submittedByLabel: '申猴'
    }
    const result = await handleSubmitPostCandidate(input) as Record<string, unknown>
    expect(result).toMatchObject({ ok: true, status: 'pending_gate', idempotent: false })
    const candidateId = String(result.candidateId)
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(1)
    const again = await handleSubmitPostCandidate(input) as Record<string, unknown>
    expect(again).toMatchObject({ ok: true, candidateId, idempotent: true })

    const detail = await handleGetPostCandidate({ candidateId }) as { ok: true; candidate: Record<string, unknown> }
    expect(detail.ok).toBe(true)
    expect(detail.candidate).toMatchObject({
      id: candidateId, status: 'pending_gate', providerKind: 'agent', providerId: 'intelligence',
      providerLabel: '申猴', sourceKind: 'news', sourceRef: 'news-1', userRequest: '用户原话：别写太猛'
    })
    expect(detail.candidate.decisions).toMatchObject([{ kind: 'submit', decidedByKind: 'agent' }])
  })

  it('submit 校验：坏 pool/空文本/缺来源形状拒绝；媒体端口未接线时 imageUrl 落 image_state=failed（候选仍存在）', async () => {
    const { database, store } = seeded()
    await expect(handleSubmitPostCandidate({ pool: 'other', contentKind: 'text', text: 'x' })).resolves.toMatchObject({ ok: false, reason: 'invalid-shape' })
    await expect(handleSubmitPostCandidate({ pool: 'view', contentKind: 'text', text: '   ' })).resolves.toMatchObject({ ok: false, reason: 'invalid-shape' })
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(0)
    const image = await handleSubmitPostCandidate({ pool: 'material', contentKind: 'image', imageUrl: 'https://example.com/a.png', text: '' }, { agentId: 'intelligence' })
    expect(image).toMatchObject({ ok: true, status: 'pending_gate', imageState: 'failed', imageError: 'image-channel-not-wired' })
    const id = String((image as { candidateId: string }).candidateId)
    expect(store.candidateDetail(id)).toMatchObject({ imageState: 'failed', imageError: 'image-channel-not-wired', status: 'pending_gate' })
  })

  it('read_post_candidate：返回候选原文/来源/用户要求与可读边界（不返回图片字节/base64；链/图未接读取如实 unavailable）', async () => {
    const { database } = seeded()
    const submitted = await handleSubmitPostCandidate({
      pool: 'view', contentKind: 'link', url: 'https://example.com/post', text: '观点原句',
      title: '链接标题', sourceKind: 'external', sourceLabel: '原站点', userRequest: '用户原话',
      submittedBy: 'intelligence'
    }) as { candidateId: string }
    claim(database, submitted.candidateId, 'sess-read')
    await expect(handleReadPostCandidate({ candidateId: submitted.candidateId })).resolves.toMatchObject({ ok: false, reason: 'invalid-shape' })
    await expect(handleReadPostCandidate({ candidateId: submitted.candidateId, gateSessionId: 'other' }))
      .resolves.toMatchObject({ ok: false, reason: 'session-mismatch' })
    const read = await handleReadPostCandidate({ candidateId: submitted.candidateId, gateSessionId: 'sess-read' }) as Record<string, unknown>
    expect(read).toMatchObject({ ok: true, candidate: { id: submitted.candidateId, text: '观点原句', title: '链接标题', url: 'https://example.com/post', sourceLabel: '原站点', userRequest: '用户原话' }, read: { text: 'available', link: { state: 'unavailable', reason: 'link-read-not-wired' }, image: { state: 'none' } } })
    expect(JSON.stringify(read)).not.toContain('base64')
    await expect(handleReadPostCandidate({ candidateId: 'missing', gateSessionId: 'sess-read' })).resolves.toEqual({ ok: false, reason: 'not-found' })
  })

  it('P1 初读合并：read_post_candidate 返回 context（池/在编/已发同题线索 + hotTopics），与 list_post_candidate_context 同源同形；旧 list 工具仍兼容', async () => {
    const { database, store } = seeded()
    const other = await handleSubmitPostCandidate({
      pool: 'material', contentKind: 'text', text: '池内同题素材', submittedBy: 'intelligence'
    }) as { candidateId: string }
    claim(database, other.candidateId, 'sess-p1-other')
    await expect(handleDecidePostCandidate({
      candidateId: other.candidateId, gateSessionId: 'sess-p1-other', outcome: 'accept', canWrite: 'writable',
      validityKind: 'none', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }
    })).resolves.toMatchObject({ ok: true, status: 'pooled' })
    store.createPost({ id: 'post-p1-published', originKind: 'reader', state: 'published', now: NOW - 1_000 })
    store.appendVersion({
      postId: 'post-p1-published', version: 1, title: '已发同题帖', bodyJson: '[]', bodyText: '已发正文',
      contentHash: 'h-p1', origin: 'writer', editor: 'writer', now: NOW - 1_000
    })
    const target = await handleSubmitPostCandidate({
      pool: 'material', contentKind: 'text', text: 'P1 初读候选正文', submittedBy: 'intelligence'
    }) as { candidateId: string }
    claim(database, target.candidateId, 'sess-p1')
    registerPostCandidateSourceReadPort({
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
      readHotTopicBoard: async () => ({
        state: 'available', capturedAt: '2026-12-25T00:00:00.000Z', stale: false,
        items: [{ slug: 'slug-p1', topicTag: '#p1', topicUrl: 'https://x/p1', rank: 1 }]
      })
    } as never)
    const read = await handleReadPostCandidate({ candidateId: target.candidateId, gateSessionId: 'sess-p1' }) as {
      ok: true; candidate: { id: string }; context: Record<string, unknown>
    }
    expect(read.ok).toBe(true)
    expect(read.candidate.id).toBe(target.candidateId)
    expect(read.context).toMatchObject({
      ok: true, mode: 'gate', self: { id: target.candidateId },
      hotTopics: { state: 'available', items: [{ slug: 'slug-p1' }] }
    })
    const sections = read.context.sections as { pool?: { items: Array<{ id: string }> }; published?: { items: Array<{ postId: string }> } }
    expect(sections.pool?.items.map((item) => item.id)).toContain(other.candidateId)
    expect(sections.published?.items.map((item) => item.postId)).toContain('post-p1-published')
    // 旧 list 工具仍兼容，且与 read.context 同源同形
    const list = await handleListPostCandidateContext({ candidateId: target.candidateId, gateSessionId: 'sess-p1' })
    expect(read.context).toEqual(list)
  })

  it('P1 翻页保留：read 的某个 section 带 nextCursor 时，旧 list 带同一 section+cursor 才能拿到后续页', async () => {
    const { database, store } = seeded()
    // 已发超过一页（默认 50）：read 返回 published 第一页 + nextCursor。
    for (let index = 0; index < 55; index += 1) {
      const id = `post-page-${String(index)}`
      store.createPost({ id, originKind: 'reader', state: 'published', now: NOW - 10_000 + index })
      store.appendVersion({
        postId: id, version: 1, title: `已发同题帖 ${String(index)}`, bodyJson: '[]', bodyText: '已发正文',
        contentHash: `h-page-${String(index)}`, origin: 'writer', editor: 'writer', now: NOW - 10_000 + index
      })
    }
    const target = await handleSubmitPostCandidate({
      pool: 'material', contentKind: 'text', text: '翻页候选正文', submittedBy: 'intelligence'
    }) as { candidateId: string }
    claim(database, target.candidateId, 'sess-page')
    const read = await handleReadPostCandidate({ candidateId: target.candidateId, gateSessionId: 'sess-page' }) as {
      ok: true; context: { sections: { published?: { items: Array<{ postId: string }>; total: number; nextCursor?: string }; pool?: { nextCursor?: string }; active?: { nextCursor?: string } } }
    }
    expect(read.ok).toBe(true)
    const first = read.context.sections.published!
    expect(first.total).toBe(55)
    expect(first.items).toHaveLength(50)
    expect(first.nextCursor).toBeDefined()
    expect(read.context.sections.pool?.nextCursor).toBeUndefined()
    expect(read.context.sections.active?.nextCursor).toBeUndefined()

    const page2 = await handleListPostCandidateContext({
      candidateId: target.candidateId, gateSessionId: 'sess-page',
      section: 'published', cursor: first.nextCursor
    }) as { ok: true; sections: { published?: { items: Array<{ postId: string }>; total: number; nextCursor?: string } } }
    expect(page2.ok).toBe(true)
    expect(page2.sections.published?.items).toHaveLength(5)
    expect(page2.sections.published?.total).toBe(55)
    expect(page2.sections.published?.nextCursor).toBeUndefined()
  })

  it('decide_post_candidate：会话匹配、accept/reject/failed 形状与落库；署名固定 zodiac-snake；冲突返回已有状态', async () => {
    const { database, store } = seeded()
    const submitView = await handleSubmitPostCandidate({ pool: 'view', contentKind: 'text', text: '观点', sourceKind: 'user', sourceLabel: '用户' }, { agentId: 'intelligence' }) as { candidateId: string }
    const id = submitView.candidateId
    claim(database, id, 'sess-1')
    await expect(handleDecidePostCandidate({
      candidateId: id, gateSessionId: 'sess-1', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable', validityKind: 'duration', validityHours: 24, reason: '可写'
    }, { agentId: 'zodiac-snake' })).resolves.toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(store.candidateDetail(id)).toMatchObject({ status: 'pooled', validityKind: 'duration', validityHours: 12, validityState: 'ok' })
    expect(store.candidateDetail(id)?.recentDecision).toMatchObject({ kind: 'gate', decidedBy: 'zodiac-snake', outcome: 'accept' })
    await expect(handleDecidePostCandidate({
      candidateId: id, gateSessionId: 'sess-1', outcome: 'accept', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'writable', validityKind: 'none'
    })).resolves.toEqual({ ok: true, status: 'pooled', idempotent: true })

    const rejectSubmit = await handleSubmitPostCandidate({ pool: 'material', contentKind: 'text', text: '不收素材' }, { agentId: 'intelligence' }) as { candidateId: string }
    claim(database, rejectSubmit.candidateId, 'sess-2')
    await expect(handleDecidePostCandidate({
      candidateId: rejectSubmit.candidateId, gateSessionId: 'sess-2', outcome: 'reject', score: { money: 2, figure: 2, drama: 2, timing: 1, evidence: 2, audience: 5 }, canWrite: 'unwritable', validityKind: 'none', reason: '不值'
    })).resolves.toEqual({ ok: true, status: 'rejected' })
    expect(store.candidateDetail(rejectSubmit.candidateId)?.validityState).toBe('not_stored')

    const failedSubmit = await handleSubmitPostCandidate({ pool: 'material', contentKind: 'text', text: '判定未成素材' }, { agentId: 'intelligence' }) as { candidateId: string }
    claim(database, failedSubmit.candidateId, 'sess-3')
    await expect(handleDecidePostCandidate({
      candidateId: failedSubmit.candidateId, gateSessionId: 'sess-3', outcome: 'failed', reason: '读不到图'
    })).resolves.toEqual({ ok: true, status: 'gate_failed' })
    await expect(handleRetryPostCandidate({ candidateId: failedSubmit.candidateId, reason: '重试' })).resolves.toEqual({ ok: true, status: 'pending_gate' })
    expect(store.candidateDetail(failedSubmit.candidateId)?.recentDecision).toMatchObject({
      kind: 'retry', decidedByKind: 'system', decidedBy: 'system'
    })
  })

  it('retry 归属按调用方声明：名册能解析记显示名（agent），解析不到原样记声明值并审计；无声明记 system', async () => {
    const { database, store } = seeded()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const submit = await handleSubmitPostCandidate({
        pool: 'material', contentKind: 'text', text: '重试归属素材', submittedBy: 'zodiac-monkey'
      }) as { candidateId: string }
      const id = submit.candidateId
      claim(database, id, 'sess-retry-1')
      await handleDecidePostCandidate({ candidateId: id, gateSessionId: 'sess-retry-1', outcome: 'failed', reason: '未成' })
      await expect(handleRetryPostCandidate({ candidateId: id, submittedBy: 'zodiac-monkey', reason: '再试' }))
        .resolves.toEqual({ ok: true, status: 'pending_gate' })
      expect(store.candidateDetail(id)?.recentDecision).toMatchObject({
        kind: 'retry', decidedByKind: 'agent', decidedBy: '申猴 · 情报黑市'
      })
      expect(warn).not.toHaveBeenCalledWith('post-candidate-provider-unresolved', expect.anything())

      claim(database, id, 'sess-retry-2')
      await handleDecidePostCandidate({ candidateId: id, gateSessionId: 'sess-retry-2', outcome: 'failed', reason: '仍未成' })
      await expect(handleRetryPostCandidate({
        candidateId: id, submittedBy: 'mystery-agent', submittedByLabel: '夜猫'
      })).resolves.toEqual({ ok: true, status: 'pending_gate' })
      expect(store.candidateDetail(id)?.recentDecision).toMatchObject({
        kind: 'retry', decidedByKind: 'agent', decidedBy: '夜猫'
      })
      expect(warn).toHaveBeenCalledWith('post-candidate-provider-unresolved', expect.objectContaining({
        submittedBy: 'mystery-agent', submittedByLabel: '夜猫', candidateId: id
      }))
    } finally {
      warn.mockRestore()
    }
  })

  it('提交方：按名册解析显示名；解析不到原样记声明值并写 post-candidate-provider-unresolved 审计日志', async () => {
    const { store } = seeded()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const resolved = await handleSubmitPostCandidate({
        pool: 'material', contentKind: 'text', text: '申猴投递', submittedBy: 'zodiac-monkey', submittedByLabel: '随便写的称呼'
      }) as { candidateId: string }
      expect(store.candidateDetail(resolved.candidateId)).toMatchObject({
        providerId: 'zodiac-monkey', providerLabel: '申猴 · 情报黑市'
      })
      expect(warn).not.toHaveBeenCalledWith('post-candidate-provider-unresolved', expect.anything())

      const unresolved = await handleSubmitPostCandidate({
        pool: 'material', contentKind: 'text', text: '陌生人投递', submittedBy: 'mystery-agent', submittedByLabel: '夜猫'
      }) as { candidateId: string }
      expect(store.candidateDetail(unresolved.candidateId)).toMatchObject({
        providerId: 'mystery-agent', providerLabel: '夜猫'
      })
      expect(warn).toHaveBeenCalledWith('post-candidate-provider-unresolved', expect.objectContaining({
        submittedBy: 'mystery-agent', submittedByLabel: '夜猫', candidateId: unresolved.candidateId
      }))
    } finally {
      warn.mockRestore()
    }
  })
})

describe('§9.16 decide 的可选 timingUntil 入参', () => {
  it('ISO 时刻解析落库并进 decision 快照；形状错拒绝且不改状态', async () => {
    const { database, store } = seeded()
    const submit = await handleSubmitPostCandidate({ pool: 'material', contentKind: 'text', text: '时效窗口素材' }) as { candidateId: string }
    claim(database, submit.candidateId, 'sess-tu')
    const iso = new Date(NOW + 3_600_000).toISOString()
    await expect(handleDecidePostCandidate({
      candidateId: submit.candidateId, gateSessionId: 'sess-tu', outcome: 'accept', canWrite: 'writable', validityKind: 'none',
      score: { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 }, timingUntil: iso
    })).resolves.toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(store.candidateDetail(submit.candidateId)?.score).toMatchObject({
      timingBase: 3, timingUntil: Date.parse(iso), timingState: 'static'
    })

    const bad = await handleSubmitPostCandidate({ pool: 'material', contentKind: 'text', text: '坏窗口素材' }) as { candidateId: string }
    claim(database, bad.candidateId, 'sess-tu-bad')
    await expect(handleDecidePostCandidate({
      candidateId: bad.candidateId, gateSessionId: 'sess-tu-bad', outcome: 'accept', canWrite: 'writable', validityKind: 'none',
      score: { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 }, timingUntil: 'not-a-time'
    })).resolves.toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'timingUntil' })
    expect(store.candidateDetail(bad.candidateId)?.status).toBe('pending_gate')
  })
})


describe('§9.16 get_post_candidate 读口当前分', () => {
  it('详情 score 用当前分（同一当时热点榜）：热点掉榜当前时效归 0', async () => {
    const { database, store } = seeded()
    const submit = await handleSubmitPostCandidate({
      pool: 'material', contentKind: 'text', text: '热点掉榜素材', sourceKind: 'analysis', sourceRef: 'square-hot-topic:slug-off'
    }) as { candidateId: string }
    claim(database, submit.candidateId, 'sess-hot')
    await expect(handleDecidePostCandidate({
      candidateId: submit.candidateId, gateSessionId: 'sess-hot', outcome: 'accept', canWrite: 'writable', validityKind: 'none',
      score: { money: 3, figure: 3, drama: 3, timing: 3, evidence: 3, audience: 5 }
    })).resolves.toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    registerPostCandidateSourceReadPort({
      readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
      readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
      readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
      readHotTopicBoard: async () => ({
        state: 'available', capturedAt: '2026-12-25T00:00:00.000Z', stale: false,
        items: [{ slug: 'slug-on', topicTag: '#on', topicUrl: 'https://x/on', rank: 1 }]
      })
    } as never)
    const detail = await handleGetPostCandidate({ candidateId: submit.candidateId }) as { ok: true; candidate: { score?: Record<string, unknown> } }
    expect(detail.ok).toBe(true)
    expect(detail.candidate.score).toMatchObject({ total: 85, timing: 0, timingBase: 3, timingState: 'off-board' })
    expect(store.candidateDetail(submit.candidateId)?.scoreFresh).toBe(true)
  })
})


describe('§9.17 review_post_candidate_timeliness 工具 handler', () => {
  it('转发 scoreBatchId 与 verdicts 到复评写口；缺 scoreBatchId 报形状错', async () => {
    const { database, store } = seeded()
    const submit = await handleSubmitPostCandidate({ pool: 'material', contentKind: 'text', text: '待复评素材' }) as { candidateId: string }
    claim(database, submit.candidateId, 'sess-timeliness')
    await handleDecidePostCandidate({
      candidateId: submit.candidateId, gateSessionId: 'sess-timeliness', outcome: 'accept', canWrite: 'writable', validityKind: 'none',
      score: { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 }
    })
    const contentHash = String((database.prepare('select content_hash from we_media_candidate where id = ?').get(submit.candidateId) as { content_hash: string }).content_hash)
    store.createTimelinessBatch({
      batchId: 'timeliness-tool-1', items: [{ candidateId: submit.candidateId, contentHash }],
      createdAt: NOW, expiresAt: NOW + 30 * 60_000
    })
    await expect(handleReviewPostCandidateTimeliness({ scoreBatchId: 'timeliness-tool-1', verdicts: [] }))
      .resolves.toMatchObject({ ok: false, reason: 'verdicts-mismatch' })
    await expect(handleReviewPostCandidateTimeliness({
      scoreBatchId: 'timeliness-tool-1',
      verdicts: [{ candidateId: submit.candidateId, action: 'expire', reason: '已公布实际值超过 3 小时' }]
    })).resolves.toEqual({ ok: true, batchId: 'timeliness-tool-1', expired: 1, kept: 0 })
    expect(store.candidateDetail(submit.candidateId)?.status).toBe('expired')
    await expect(handleReviewPostCandidateTimeliness({ verdicts: [] }))
      .resolves.toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'scoreBatchId' })
  })
})
