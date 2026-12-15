/**
 * 建群成员解析的守卫（2026-12-14 真机两次教训）。
 *
 * 第一次：角色改名后「成员不在宿主里：墨鳞 · 观点评论」——按显示名判，名字漂了就找不到。
 * 第二次：改成按 id 判，但送的是**产品内部 agentId**，宿主 createRoom 不认 →
 * 「A group chat needs at least two Bots」。
 *
 * 所以这里的判据只有一条：**上送的一律是宿主 id**。
 * ① 宿主 bots[].id 与业务给的 id 同一套 → 直接用；② 宿主换了一套 id、只有名字对得上 → 按名字取宿主 id；
 * ③ 宿主里没有 bots 列表 → 有 id 就照送（老行为）；④ 都不中 → 报「成员不在宿主里」。
 */
import { describe, expect, it } from 'vitest'

import type { HostRoomClient } from './bypassEmbedHostRooms.ts'
import { resolveMemberIds } from './bypassEmbedGroupTaskMembers.ts'

const roomsWith = (bots: readonly { id: string; name: string }[] | null): HostRoomClient => ({
  createRoom: async () => ({ ok: true, value: { roomId: 'r', name: 'x' } }),
  updateRoom: async (input) => ({ ok: true, value: { roomId: input.roomId, name: 'x', notice: '' } }),
  roomIdByName: async () => ({ ok: true, value: null }),
  postMessage: async () => ({ ok: true, value: null }),
  progress: async () => ({ ok: true, value: [] }),
  readState: async () => ({ ok: true, value: bots === null ? {} : { bots: [...bots] } })
})

const members = [
  { id: 'zodiac-snake', name: '巳蛇 · 新闻编辑部' },
  { id: 'publish-writer-molin', name: '墨鳞 · 观点评论' }
] as const

describe('建群成员解析：上送的必须是宿主 id', () => {
  it('① 宿主 id 与产品 agentId 同一套 → 解析成功，原样上送', async () => {
    const result = await resolveMemberIds(roomsWith([...members]), members)
    expect(result).toMatchObject({ ok: true })
    if (result.ok) expect(result.members.map((member) => member.id)).toEqual(['zodiac-snake', 'publish-writer-molin'])
  })

  it('② 宿主是另一套 id、只有名字对得上 → 取宿主 id（产品 agentId 不上送）', async () => {
    const rooms = roomsWith([
      { id: 'bot-snake-01', name: '巳蛇 · 新闻编辑部' },
      { id: 'bot-molin-02', name: '墨鳞 · 观点评论' }
    ])
    const result = await resolveMemberIds(rooms, members)
    expect(result).toMatchObject({ ok: true })
    if (result.ok) expect(result.members.map((member) => member.id)).toEqual(['bot-snake-01', 'bot-molin-02'])
  })

  it('③ 名字与 id 都对不上 → 报「成员不在宿主里：<名字>」，不去建群', async () => {
    const result = await resolveMemberIds(roomsWith([{ id: 'bot-other', name: '别的人' }]), members)
    expect(result).toMatchObject({ ok: false, detail: '成员不在宿主里：巳蛇 · 新闻编辑部' })
  })

  it('④ 宿主里根本没有 bots 列表 → 有 id 就照送（老行为，无从校验）', async () => {
    const result = await resolveMemberIds(roomsWith(null), members)
    expect(result).toMatchObject({ ok: true })
    if (result.ok) expect(result.members).toHaveLength(2)
  })

  it('⑤ 只给名字、宿主认得其名 → 补成宿主 id（名字漂了就对不上，如实报）', async () => {
    const named = [{ id: '', name: '墨鳞 · 观点评论' }] as const
    const hit = await resolveMemberIds(roomsWith([{ id: 'bot-molin-02', name: '墨鳞 · 观点评论' }]), named)
    expect(hit).toMatchObject({ ok: true })
    if (hit.ok) expect(hit.members[0]!.id).toBe('bot-molin-02')
    const miss = await resolveMemberIds(roomsWith([{ id: 'bot-old', name: '墨鳞 · 深度' }]), named)
    expect(miss).toMatchObject({ ok: false, detail: '成员不在宿主里：墨鳞 · 观点评论' })
  })
})
