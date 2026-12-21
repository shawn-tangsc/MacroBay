import { describe, expect, it } from 'vitest'

import { findStaleWorkRows, shouldCheckStaleWork, staleWorkGoalOf } from '@capabilities/we-media'

const NOW = Date.parse('2026-12-12T06:00:00Z')

function item(workKey: string, status: string, occurredAt: string): Record<string, unknown> {
  return {
    seq: 1, workKey, revision: 2, actorKey: 'zodiac-snake', moduleId: null, eventKind: 'work',
    status, titleKey: 't', titleParams: {}, occurredAt, recordedAt: occurredAt,
    bodyState: 'ok', detailRef: {}
  }
}

function workLog(items: Array<Record<string, unknown>>): never {
  return { list: () => ({ items, page: { hasMore: false } }) } as never
}

function board(input: { post?: { groupName?: string } | null; sent?: boolean }): never {
  return {
    getPost: () => input.post ?? null,
    recentAttempts: () => (input.sent === true ? [{ postId: 'post-stale', result: 'sent' }] : [])
  } as never
}

describe('死账清单：产品读账，按事实交给人补终态（2026-12-12）', () => {
  it('① running 超 30 分钟＋账本有投递 → sent「已发出」，不许写失败', () => {
    const rows = findStaleWorkRows({
      workLog: workLog([item('askbot:post-stale', 'running', '2026-12-12T05:18:00.000Z')]),
      board: board({ post: { groupName: '发稿·x 05:18' }, sent: true }),
      now: NOW
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ fact: 'sent' })
    expect(rows[0]!.summary).toContain('已发出')
    expect(rows[0]!.evidenceRef).toContain('sent')
  })

  it('② running 超 30 分钟＋只有稿没投递 → draft「没发出去，稿在群里 <群名>」', () => {
    const rows = findStaleWorkRows({
      workLog: workLog([item('askbot:post-stale', 'running', '2026-12-12T05:18:00.000Z')]),
      board: board({ post: { groupName: '发稿·x 05:18' } }),
      now: NOW
    })
    expect(rows[0]).toMatchObject({ fact: 'draft' })
    expect(rows[0]!.summary).toContain('没发出去')
    expect(rows[0]!.summary).toContain('发稿·x 05:18')
  })

  it('③ 没有超 30 分钟的 running 行 → 返回空（触发点据此不调用）', () => {
    expect(findStaleWorkRows({
      workLog: workLog([item('askbot:post-fresh', 'running', '2026-12-12T05:50:00.000Z')]),
      board: board({}),
      now: NOW
    })).toEqual([])
    expect(findStaleWorkRows({
      workLog: workLog([item('askbot:post-done', 'succeeded', '2026-12-12T04:00:00.000Z')]),
      board: board({}),
      now: NOW
    })).toEqual([])
  })

  it('交给祖师爷的一问：带事实与证据，只让它调 update_work_status', () => {
    const rows = findStaleWorkRows({
      workLog: workLog([item('askbot:post-stale', 'running', '2026-12-12T05:18:00.000Z')]),
      board: board({ post: {}, sent: true }),
      now: NOW
    })
    const goal = staleWorkGoalOf(rows)
    expect(goal).toContain('askbot:post-stale')
    expect(goal).toContain('update_work_status')
    expect(goal).toContain('只补终态，不重发、不催单')
  })

  it('检查间隔：上一次检查在 1 小时内就不再查', () => {
    expect(shouldCheckStaleWork(undefined, NOW)).toBe(true)
    expect(shouldCheckStaleWork(NOW - 60 * 60 * 1000 - 1, NOW)).toBe(true)
    expect(shouldCheckStaleWork(NOW - 60 * 1000, NOW)).toBe(false)
  })
})
