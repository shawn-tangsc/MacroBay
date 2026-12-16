/**
 * 框架无关能力门面：房间（会话房间）客户端的入口。
 *
 * 今天委托当前提供方（`frameworks/dsh`）；只做转发，不新增能力。
 */
export type { HostRoomClient, HostRoomProgressEntry } from '../frameworks/dsh/dshHostRooms'
export { resolveHostRoomIdByName } from '../frameworks/dsh/dshHostRoomAccess'
