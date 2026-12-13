import { describe, expect, it } from 'vitest'

import { selfTestMembersOf } from './bypassEmbedSelfTestMembers'

/**
 * 自测成员从宿主 state 取（用户 2026-12-12）：前两只可用成员；少了就报清楚，不硬编码兜底。
 * 2026-12-13 增加**选择位**：能不能当成员由产品侧判（启用 + 空闲），平台只负责「读名单、按顺序取前两只」。
 */
const state = (bots: unknown[]): { bots: unknown[] } => ({ bots })

const all = (usable: readonly { id: string; name: string }[]) => usable

describe('测试群能力：成员从宿主 state 取', () => {
  it('取前两只可用成员，跳过 hidden / deleted / 没名字的', () => {
    const result = selfTestMembersOf(state([
      { id: 'b0', name: '白鳞 · 选题', hidden: true },
      { id: 'b1', name: '青鳞 · 快讯' },
      { id: 'b2', name: '墨鳞 · 深度', deleted: true },
      { id: 'b3', name: '金鳞 · 盘口' },
      { id: 'b4', name: '无名' }
    ]), { select: all })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.members.map((member) => member.name)).toEqual(['青鳞 · 快讯', '金鳞 · 盘口'])
  })

  it('可用成员不足两只 → 具名原因，不建群', () => {
    expect(selfTestMembersOf(state([{ id: 'b1', name: '青鳞 · 快讯' }]), { select: all })).toMatchObject({
      ok: false, code: 'members-insufficient'
    })
    expect(selfTestMembersOf(state([]), { select: all })).toMatchObject({ ok: false, code: 'members-insufficient' })
  })

  it('state 读不到（没有 bots）→ state-unreadable，不许拿硬编码名字兜底', () => {
    expect(selfTestMembersOf(null)).toMatchObject({ ok: false, code: 'state-unreadable' })
    expect(selfTestMembersOf({})).toMatchObject({ ok: false, code: 'state-unreadable' })
    expect(selfTestMembersOf({ bots: 'nope' })).toMatchObject({ ok: false, code: 'state-unreadable' })
  })

  it('没有选择位（产品侧没注册）→ 报「挑不到」，不退回「任意两只」', () => {
    const result = selfTestMembersOf(state([{ id: 'b1', name: '午马 · 复盘台' }, { id: 'b2', name: '亥猪 · 交易厅' }]))
    expect(result).toMatchObject({ ok: false, code: 'no-idle-eligible' })
    if (result.ok) return
    expect(result.detail).toContain('没有空闲的已启用角色')
  })

  it('选择位只挑出一只 → no-idle-eligible，如实说合格几只', () => {
    const result = selfTestMembersOf(
      state([{ id: 'b1', name: '卯兔 · 日报社' }, { id: 'b2', name: '酉鸡 · 开盘钟楼' }]),
      { select: (usable) => usable.slice(0, 1) }
    )
    expect(result).toMatchObject({ ok: false, code: 'no-idle-eligible' })
    if (result.ok) return
    expect(result.detail).toContain('合格 1 只')
  })

  it('选择位返回名单外的成员（想绕过 hidden/deleted）不算数', () => {
    const result = selfTestMembersOf(
      state([
        { id: 'b1', name: '卯兔 · 日报社' },
        { id: 'b2', name: '酉鸡 · 开盘钟楼' },
        { id: 'b3', name: '亥猪 · 交易厅', hidden: true }
      ]),
      { select: () => [{ id: 'b1', name: '卯兔 · 日报社' }, { id: 'b3', name: '亥猪 · 交易厅' }] }
    )
    expect(result).toMatchObject({ ok: false, code: 'no-idle-eligible' })
  })
})
