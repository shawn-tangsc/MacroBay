/**
 * `add_group_members` 的守卫（用户 2026-12-14：建群先只拉两只，初判后由小道童一卦把人加进来）。
 *
 * 判据：
 * 1. 群必须已存在（按名字找 roomId），找不到如实说「读不到这个群」，不新建；
 * 2. 名字 → **宿主 bot id**（产品 agentId 不上送），对不上就说清是哪个人；
 * 3. 加人失败把宿主原话带回来，不假装加过；
 * 4. 成功记一行 `group-task-members-added`。
 */
import { afterEach, describe, expect, it } from 'vitest'

import { forgetGroupTaskRoomsForTest, setGroupTaskRooms } from '@platform/ai/agent/frameworks/dsh/bypassEmbedGroupTaskRooms'
import type { HostRoomClient } from '@platform/ai/agent/frameworks/dsh/bypassEmbedHostRooms'
import { createAddGroupMembersTool } from './addGroupMembersTool'

const roomsWith = (overrides: Readonly<{
  bots?: readonly { id: string; name: string }[]
  roomId?: string | null
  addFails?: string
}> = {}): { client: HostRoomClient; added: string[][] } => {
  const added: string[][] = []
  const client: HostRoomClient = {
    createRoom: async () => ({ ok: true, value: { roomId: 'new-room', name: 'x' } }),
    updateRoom: async (input) => ({ ok: true, value: { roomId: input.roomId, name: 'x', notice: '' } }),
    roomIdByName: async () => ({ ok: true, value: overrides.roomId === undefined ? 'room-1' : overrides.roomId }),
    postMessage: async () => ({ ok: true, value: null }),
    progress: async () => ({ ok: true, value: [] }),
    readState: async () => ({ ok: true, value: { bots: [...(overrides.bots ?? [])] } }),
    addMembers: async (input) => {
      if (overrides.addFails !== undefined) return { ok: false, reason: overrides.addFails }
      added.push([...input.memberIds])
      return { ok: true, value: { roomId: input.roomId, name: 'x' } }
    }
  }
  return { client, added }
}

const textOf = (result: unknown): string => String((result as { content: Array<{ text: string }> }).content[0]?.text ?? '')

afterEach(() => { forgetGroupTaskRoomsForTest() })

describe('add_group_members', () => {
  it('按名字把宿主 id 加进群：上送的是宿主 id，成功记一行日志', async () => {
    const { client, added } = roomsWith({ bots: [{ id: 'bot-molin-02', name: '墨鳞 · 观点评论' }] })
    setGroupTaskRooms(client)
    const logs: string[] = []
    const tool = createAddGroupMembersTool({ log: (event) => { logs.push(event) } })
    const result = await tool.call({ room: '巳蛇 · 生成帖子 · 某新闻 04:00:00', members: ['墨鳞 · 观点评论'] })
    expect(textOf(result)).toContain('已加进群')
    expect(added).toEqual([['bot-molin-02']])
    expect(logs).toContain('group-task-members-added')
  })

  it('名字在宿主里找不到 → 如实说「成员不在宿主里：<名字>」，不发加人请求', async () => {
    const { client, added } = roomsWith({ bots: [{ id: 'bot-old', name: '墨鳞 · 深度' }] })
    setGroupTaskRooms(client)
    const tool = createAddGroupMembersTool()
    const result = await tool.call({ room: '某个群', members: ['墨鳞 · 观点评论'] })
    expect(textOf(result)).toContain('成员不在宿主里：墨鳞 · 观点评论')
    expect(added).toEqual([])
  })

  it('加人失败 → 回宿主原话，不假装加过', async () => {
    const { client } = roomsWith({
      bots: [{ id: 'bot-molin-02', name: '墨鳞 · 观点评论' }],
      addFails: 'bot-not-found: bot-molin-02'
    })
    setGroupTaskRooms(client)
    const tool = createAddGroupMembersTool()
    const result = await tool.call({ room: '某个群', members: ['墨鳞 · 观点评论'] })
    expect(textOf(result)).toContain('把人拉进群失败：bot-not-found: bot-molin-02')
  })

  it('群名找不回 roomId → 用给的值当 roomId（宿主自己的 id 也认），不新建群', async () => {
    const { client, added } = roomsWith({
      bots: [{ id: 'bot-molin-02', name: '墨鳞 · 观点评论' }],
      roomId: null
    })
    setGroupTaskRooms(client)
    const tool = createAddGroupMembersTool()
    await tool.call({ room: 'room-9', members: ['墨鳞 · 观点评论'] })
    expect(added).toEqual([['bot-molin-02']])
  })
})
