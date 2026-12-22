/**
 * Owner: platform/desktop/main/composition。
 *
 * `add_group_members`：往**已有群**里加人（用户 2026-12-14：建群先只拉两只，初判交上去之后
 * 由巳蛇用 `delegate_work` 通知小道童一卦，把小道童一卦要把这一单需要的人拉进群）。
 *
 * 两条边界：
 * ```
 * ① 只加不建：群必须已经存在（按群名或 roomId 找）；找不到如实说「读不到这个群」，不新建。
 * ② 名字 → 宿主 bot id 的解析走既有那一处（resolveMemberIds），产品 agentId 不上送。
 * ```
 */
import type { McpServerTool } from '../../../../mcp/server'
import { groupTaskRooms } from '@platform/ai/agent/capabilities/groupTask'
import { resolveMemberIds } from '@platform/ai/agent/capabilities/groupTask'
import { beginChiefWorkLog } from '../../chiefWorkLog'

type LogFn = (event: string, fields?: Record<string, unknown>) => void

export const ADD_MEMBERS_NO_ROOM = '读不到这个群：按这个名字找不到已存在的群。把群名原样给我，我不新建群。'
export const ADD_MEMBERS_NOT_WIRED = '加人没接线：宿主的加人口没注册。'

export type AddGroupMembersToolDeps = Readonly<{ log?: LogFn; now?: () => number }>

export function createAddGroupMembersTool(deps: AddGroupMembersToolDeps = {}): McpServerTool {
  const log = deps.log
  const fail = (text: string, reason: string) => ({
    content: [{ type: 'text' as const, text }],
    structuredContent: { ok: false, reason },
    isError: true
  })
  return {
    name: 'add_group_members',
    description:
      '把指定的人拉进一个**已经存在的群**（建群时只拉了两个人，初判定了写手之后用它把苍鳞／墨鳞加进来）。'
      + 'room 传群名或 roomId；members 传完整显示名（如「墨鳞 · 观点评论」），不许写简称。'
      + '加不进去会把宿主原话带回来，不假装加过；它不建群。',
    inputSchema: {
      type: 'object',
      properties: {
        room: { type: 'string', description: '群名（与侧栏一字不差）或 roomId' },
        members: { type: 'array', items: { type: 'string' }, description: '要拉进来的完整显示名列表' }
      },
      required: ['room', 'members']
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { room?: unknown; members?: unknown }
      const room = typeof input.room === 'string' ? input.room.trim() : ''
      const names = Array.isArray(input.members)
        ? [...new Set(input.members.filter((name): name is string => typeof name === 'string').map((name) => name.trim()).filter((name) => name !== ''))]
        : []
      log?.('add-group-members-enter', { hasRoom: room !== '', members: names.length })
      if (room === '' || names.length === 0) return fail('要加谁、加到哪个群：两样都得给我（群名 + 完整显示名）。', 'missing-input')
      const action = beginChiefWorkLog({
        kind: 'addMembers',
        workKey: `chief:add-members:${room}:${(deps.now ?? Date.now)()}`,
        payload: { roomName: room },
        ...(log === undefined ? {} : { log })
      })
      const rooms = groupTaskRooms()
      if (rooms === undefined || rooms.addMembers === undefined) {
        log?.('add-group-members-not-wired', {})
        action.fail('not-wired')
        return fail(ADD_MEMBERS_NOT_WIRED, 'not-wired')
      }
      const found = await rooms.roomIdByName(room)
      const roomId = found.ok && found.value !== null ? found.value : room
      if (!found.ok) {
        action.fail('unknown-room')
        return fail(`读不到这个群：${found.reason}`, 'unknown-room')
      }
      // 名字 → 宿主 bot id：只按名字匹配（这里没有产品 agentId），对不上就如实说谁不在。
      const resolved = await resolveMemberIds(rooms, names.map((name) => ({ id: '', name })))
      if (!resolved.ok) {
        action.fail('unknown-member')
        return fail(resolved.detail, 'unknown-member')
      }
      const added = await rooms.addMembers({ roomId, memberIds: resolved.members.map((member) => member.id) })
      if (!added.ok) {
        log?.('add-group-members-failed', { reason: added.reason })
        action.fail('add-failed')
        return fail(`把人拉进群失败：${added.reason}`, 'add-failed')
      }
      log?.('group-task-members-added', { room, members: names })
      action.finish({ roomName: room })
      return {
        content: [{ type: 'text' as const, text: `已加进群：${names.join('、')}。` }],
        structuredContent: { ok: true, roomId, members: names }
      }
    }
  }
}
