/**
 * 框架无关能力门面：房间（会话房间）客户端的入口。
 *
 * 今天委托当前提供方（`frameworks/dsh`）；只做转发，不新增能力。
 */
import { requireAgentCapability } from './capabilityErrors'
import { resolveHostRoomIdByName as dshResolveHostRoomIdByName } from '../frameworks/dsh/dshHostRoomAccess'

export type { HostRoomClient, HostRoomProgressEntry } from '../frameworks/dsh/dshHostRooms'
export const resolveHostRoomIdByName: typeof dshResolveHostRoomIdByName = async (...args) => {
  requireAgentCapability('rooms')
  return await dshResolveHostRoomIdByName(...args)
}
