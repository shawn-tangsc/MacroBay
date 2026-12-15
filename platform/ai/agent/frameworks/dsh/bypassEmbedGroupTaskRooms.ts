/**
 * 群任务用的宿主房间客户端注册处（2026-12-13）。
 *
 * 运行时需要 `rooms`（建群/设公告/点名/读进度）。平台侧只造一次客户端就够——
 * 自测 runner 建出来时顺手注册（组合根 `composition/bypassEmbed.ts` 贴着 500 行门禁），
 * 产品侧的「生成帖子」流程再从这里取，不自己造宿主调用。
 */
import type { HostRoomClient } from './bypassEmbedHostRooms.ts'

let client: HostRoomClient | undefined

export function setGroupTaskRooms(next: HostRoomClient | undefined): void {
  client = next
}

/** 取群任务用的房间客户端；没注册是 `undefined`（调用方据此报「未接线」，不许现造）。 */
export function groupTaskRooms(): HostRoomClient | undefined {
  return client
}

/** 用例用：清空注册。 */
export function forgetGroupTaskRoomsForTest(): void {
  client = undefined
}
