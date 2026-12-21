import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'
import { forgetGroupTaskRoomsForTest, setGroupTaskRooms } from '@platform/ai/agent/capabilities/groupTask'
import {
  forgetReportedFinishesForTest,
  setFinishStateProbe
} from '@platform/ai/agent/capabilities/postGeneration'
import type { HostRoomClient } from '@platform/ai/agent/capabilities/rooms'
import { createAddGroupMembersTool } from '@platform/desktop/main/mcp/tools/addGroupMembersTool'
import { createAskBotPlatformTool } from '@platform/desktop/main/mcp/tools/askBotPlatformTool'
import { createReportFinishedTool } from '@platform/desktop/main/mcp/tools/reportFinishedTool'

import { createWorkLogStore, type WorkLogStore } from '@platform/agent-hall'
import { createGroupWithProbes } from '@platform/ai/agent/capabilities/group'

/**
 * 小道童（`chief`）日常动作接入统一工作记录（§9.10 必补③）：
 * 真实入口触发一次后殿上出现 chief 的对应行；失败带原因码。
 */

let database: DatabaseSync | undefined
let store: WorkLogStore | undefined
afterEach(() => {
  forgetGroupTaskRoomsForTest()
  forgetReportedFinishesForTest()
  setFinishStateProbe(null)
  database?.close()
  database = undefined
  store = undefined
})

function freshStore(): WorkLogStore {
  database = new DatabaseSync(':memory:')
  store = createWorkLogStore(database)
  return store
}

function roomsWith(input: Readonly<{ roomFound?: boolean; bots?: readonly { id: string; name: string }[] }> = {}): HostRoomClient {
  return {
    createRoom: async () => ({ ok: true, value: { roomId: 'r-new', name: 'x' } }),
    updateRoom: async (payload) => ({ ok: true, value: { roomId: payload.roomId, name: 'x', notice: '' } }),
    roomIdByName: async () => input.roomFound === false
      ? { ok: false, reason: 'not-found' }
      : { ok: true, value: 'room-1' },
    postMessage: async () => ({ ok: true, value: null }),
    progress: async () => ({ ok: true, value: [] }),
    readState: async () => ({ ok: true, value: { bots: [...(input.bots ?? [])] } }),
    addMembers: async (payload) => ({ ok: true, value: { roomId: payload.roomId, name: 'x' } })
  }
}

describe('chief 日常动作留痕（真实入口）', () => {
  it('add_group_members 成功：start → finish 一条链，actor=chief，折叠后殿上一条', async () => {
    const logStore = freshStore()
    setGroupTaskRooms(roomsWith({ bots: [{ id: 'bot-molin', name: '墨鳞 · 观点评论' }] }))
    const tool = createAddGroupMembersTool({ now: () => 1000 })
    const result = await tool.call({ room: '发稿·测试群', members: ['墨鳞 · 观点评论'] })
    expect((result as { isError?: boolean }).isError).not.toBe(true)
    const workKey = 'chief:add-members:发稿·测试群:1000'
    const chain = logStore.detail(workKey)
    expect(chain.items.map((item) => item.status)).toEqual(['running', 'succeeded'])
    expect(chain.items.every((item) => item.actorKey === 'chief')).toBe(true)
    // 固定角色写入不带 token / handoff：列表隐藏它们不会让今日用量与连线静默变小。
    expect(chain.items.every((item) => item.tokens === undefined && item.handoffTo === undefined && item.acceptedFrom === undefined)).toBe(true)
    expect(chain.items.at(-1)?.titleKey).toBe('workLog.hall.chiefAddMembers')
    expect(chain.items.at(-1)?.payload).toMatchObject({ roomName: '发稿·测试群' })
    expect(logStore.list({ reportableOnly: false, includeUnproductive: true }).items.filter((item) => item.actorKey === 'chief')).toHaveLength(1)
  })

  it('add_group_members 失败：终态 failed 带原因码 unknown-room', async () => {
    const logStore = freshStore()
    setGroupTaskRooms(roomsWith({ roomFound: false }))
    const tool = createAddGroupMembersTool({ now: () => 2000 })
    await tool.call({ room: '发稿·找不着的群', members: ['墨鳞 · 观点评论'] })
    const chain = logStore.detail('chief:add-members:发稿·找不着的群:2000')
    expect(chain.items.map((item) => item.status)).toEqual(['running', 'failed'])
    expect(chain.items.at(-1)?.payload).toMatchObject({ reason: 'unknown-room' })
  })

  it('report_finished 兜底收口：真实工具入口写一条 chief 的 succeeded', async () => {
    const logStore = freshStore()
    setFinishStateProbe(() => 'none')
    const tool = createReportFinishedTool({
      orders: () => [],
      fallback: () => ({ ok: true, order: 'postgen:群@t', duplicate: false })
    })
    await tool.call({ status: 'succeeded', detail: '完', room: '群', body: '正文' })
    const chain = logStore.detail('chief:fallback:群')
    expect(chain.items.map((item) => item.status)).toEqual(['running', 'succeeded'])
    expect(chain.items.at(-1)?.actorKey).toBe('chief')
    expect(chain.items.at(-1)?.titleKey).toBe('workLog.hall.chiefFallbackFinish')
  })

  it('ask_bot 工具调用（派活）：失败也落一条 chief 的 failed 并带原因码', async () => {
    const logStore = freshStore()
    const tool = createAskBotPlatformTool({ log: () => undefined })
    const result = await tool.call({ botName: '申猴 · 情报黑市', goal: '看一下', workflow: 'not-a-workflow', requestKey: 'ask-1' })
    expect(result.isError).toBe(true)
    const chain = logStore.detail('chief:dispatch:ask-1')
    expect(chain.items.map((item) => item.status)).toEqual(['running', 'failed'])
    expect(chain.items.at(-1)?.actorKey).toBe('chief')
    expect(chain.items.at(-1)?.titleKey).toBe('workLog.hall.chiefDispatch')
    expect(chain.items.at(-1)?.payload).toMatchObject({ target: '申猴 · 情报黑市', workflow: 'not-a-workflow' })
    expect(chain.items.at(-1)?.payload?.reason).toEqual(expect.any(String))
  })

  it('开群（createGroupWithProbes 请求主理人）：成功写群名，失败带原因', async () => {
    const logStore = freshStore()
    const ok = await createGroupWithProbes({
      hostName: '小道童一卦',
      goal: '建群',
      requestKey: 'chief-open-1',
      askOther: async () => ({ ok: true, status: 'ok', text: 'GROUP:发稿·测试群' }),
      deadline: async (work) => ({ ok: true, value: await work }),
      overBudget: () => false,
      log: () => undefined
    })
    expect(ok.name).toBe('发稿·测试群')
    expect(logStore.detail('chief:open-group:chief-open-1').items.map((item) => item.status)).toEqual(['running', 'succeeded'])
    expect(logStore.detail('chief:open-group:chief-open-1').items.at(-1)?.payload).toMatchObject({ roomName: '发稿·测试群' })

    const failed = await createGroupWithProbes({
      hostName: '小道童一卦',
      goal: '建群',
      requestKey: 'chief-open-2',
      askOther: async () => ({ ok: false, code: 'bot-not-found' }),
      deadline: async (work) => ({ ok: true, value: await work }),
      overBudget: () => false,
      log: () => undefined
    })
    expect(failed.name).toBeUndefined()
    expect(logStore.detail('chief:open-group:chief-open-2').items.map((item) => item.status)).toEqual(['running', 'failed'])
    expect(logStore.detail('chief:open-group:chief-open-2').items.at(-1)?.payload).toMatchObject({ reason: 'bot-not-found' })
  })
})
