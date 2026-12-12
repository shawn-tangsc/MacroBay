import { describe, expect, it } from 'vitest'

import { selfTestMembersOf } from './bypassEmbedSelfTestMembers'

/** 自测成员从宿主 state 取（用户 2026-12-12）：前两只可用成员；少了就报清楚，不硬编码兜底。 */
const state = (bots: unknown[]): { bots: unknown[] } => ({ bots })

describe('测试群能力：成员从宿主 state 取', () => {
  it('取前两只可用成员，跳过 hidden / deleted / 没名字的', () => {
    const result = selfTestMembersOf(state([
      { id: 'b0', name: '白鳞 · 选题', hidden: true },
      { id: 'b1', name: '青鳞 · 快讯' },
      { id: 'b2', name: '墨鳞 · 深度', deleted: true },
      { id: 'b3', name: '金鳞 · 盘口' },
      { id: 'b4', name: '无名' }
    ]))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.members.map((member) => member.name)).toEqual(['青鳞 · 快讯', '金鳞 · 盘口'])
  })

  it('可用成员不足两只 → 具名原因，不建群', () => {
    expect(selfTestMembersOf(state([{ id: 'b1', name: '青鳞 · 快讯' }]))).toMatchObject({
      ok: false, code: 'members-insufficient'
    })
    expect(selfTestMembersOf(state([]))).toMatchObject({ ok: false, code: 'members-insufficient' })
  })

  it('state 读不到（没有 bots）→ state-unreadable，不许拿硬编码名字兜底', () => {
    expect(selfTestMembersOf(null)).toMatchObject({ ok: false, code: 'state-unreadable' })
    expect(selfTestMembersOf({})).toMatchObject({ ok: false, code: 'state-unreadable' })
    expect(selfTestMembersOf({ bots: 'nope' })).toMatchObject({ ok: false, code: 'state-unreadable' })
  })
})
