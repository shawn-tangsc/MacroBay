import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { wirePostBoard } from './wirePostBoard'
import { currentCandidateToolPort, setCandidateToolPort } from '../candidates/candidateToolPorts'
import type { CandidateHighScoreNotificationDraft } from '../notifications/candidateHighScoreNotice'

const dirs: string[] = []
afterEach(() => {
  setCandidateToolPort(undefined)
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('we-media 启动装配对账', () => {
  it('wirePostBoard 打开帖子库时收口空壳 writing，并保留有内容的 writing 与其它状态', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'we-media-sweep-'))
    dirs.push(dataDir)
    const path = join(dataDir, 'publish-board.sqlite')
    const seed = createPublishBoardStore(openSqliteDatabase(path), () => 1_000)
    seed.openPost({ id: 'postgen:empty', at: 1_000 })
    seed.openPost({ id: 'postgen:has-body', at: 1_000 })
    seed.fillOpenedVersion({
      postId: 'postgen:has-body', version: 1, title: '', bodyJson: JSON.stringify({ paragraphs: ['有内容'] }),
      bodyText: '有内容', contentHash: 'h', origin: 'writer', editor: 'writer'
    })
    seed.openPost({ id: 'postgen:published', at: 1_000 })
    seed.setPostState('postgen:published', 'published', 1_100)

    const events: Array<Readonly<{ event: string; fields?: Record<string, unknown> }>> = []
    wirePostBoard({
      workLog: { appendWorkLog: () => 'written', detail: () => ({ items: [] }), list: () => ({ items: [] }) } as never,
      dataDir,
      log: (level, event, fields) => { events.push({ event, ...(fields === undefined ? {} : { fields }) }) }
    })

    const read = openSqliteDatabase(path)
    const stateOf = (id: string): string =>
      (read.prepare('select state from publish_post where id = ?').get(id) as { state: string }).state
    expect(stateOf('postgen:empty')).toBe('discarded')
    expect(stateOf('postgen:has-body')).toBe('writing')
    expect(stateOf('postgen:published')).toBe('published')
    read.close()
    expect(events.some((entry) => entry.event === 'we-media-empty-writing-discarded')).toBe(true)
  })

  it('§9.48.3 wirePostBoard 把高分通知端口接到 candidateToolPorts：首次 accept 入池 ≥85 分钟异步推一次', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'we-media-high-score-'))
    dirs.push(dataDir)
    const calls: CandidateHighScoreNotificationDraft[] = []
    wirePostBoard({
      workLog: { appendWorkLog: () => 'written', detail: () => ({ items: [] }), list: () => ({ items: [] }) } as never,
      dataDir,
      notifyCandidateHighScore: (draft) => { calls.push(draft) }
    })
    const port = currentCandidateToolPort()
    expect(port).toBeDefined()
    const submitted = port!.submitCandidate({
      pool: 'material', contentKind: 'text', text: '高分素材正文', title: '高分素材',
      sourceLabel: '来源', providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
      sourceKind: 'news', sourceRef: 'news:high-1', idempotencyKey: 'high-1'
    })
    if (!submitted.ok) throw new Error(submitted.detail)
    // 测试直连同一库占位（生产由 gate job 的 claimNextPendingGate 做）。
    const read = openSqliteDatabase(join(dataDir, 'publish-board.sqlite'))
    read.prepare("update we_media_candidate set gate_session_id = 'sess-wire', gate_claimed_at = ? where id = ?")
      .run(Date.now(), submitted.candidate.id)
    read.close()
    const decided = port!.decideCandidate({
      candidateId: submitted.candidate.id, sessionId: 'sess-wire', outcome: 'accept', canWrite: 'writable',
      validityKind: 'duration', validityHours: 12, reason: '有未来预期',
      score: { money: 2, figure: 3, drama: 3, timing: 2, evidence: 3, audience: 4 }
    })
    expect(decided).toMatchObject({ ok: true, status: 'pooled', firstGateDecision: true })
    expect(calls).toHaveLength(0)
    for (let index = 0; index < 8; index += 1) await Promise.resolve()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      dedupeVars: { builder: 'template', vars: { candidateId: submitted.candidate.id } },
      bodyVariant: 'material',
      bodyParams: { score: '85', headline: '高分素材', source: '来源', why: '有未来预期' }
    })
  })
})
