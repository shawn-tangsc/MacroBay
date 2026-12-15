/**
 * 「按群名解析 roomId」的注册处（2026-12-13，阶段 1）。
 *
 * 为什么需要它：发帖链路的群是**模型建的**（读回执 `GROUP:<群名>`），产品侧拿不到宿主；
 * 而任务群登记表要求「roomId 必须落库，拿不到写 null 并记 task-group-room-unknown」。
 * 所以平台把宿主房间客户端在这里注册一次，产品在登记那一刻按群名问一次 id。
 *
 * 边界：
 * 1. 只读：解析走宿主 `state.rooms`（名字→id），**不建群、不改群**；
 * 2. 找不到就是找不到：回 `undefined`，调用方写 null 并记日志，**不许拿群名当 id**；
 * 3. 没注册（或宿主不可达）同样回 `undefined`，不假装解析过。
 */
let resolveRoomId: ((name: string) => Promise<string | undefined>) | undefined

/** 平台启动时调一次（宿主客户端就绪后）；重复注册以后一次为准。 */
export function setHostRoomIdResolver(next: ((name: string) => Promise<string | undefined>) | undefined): void {
  resolveRoomId = next
}

/** 按群名解析 roomId；没注册/解析不到都回 `undefined`，由调用方决定写 null 与日志。 */
export async function resolveHostRoomIdByName(name: string): Promise<string | undefined> {
  if (resolveRoomId === undefined) return undefined
  try {
    return await resolveRoomId(name)
  } catch {
    return undefined
  }
}

/** 用例用：清空注册。 */
export function forgetHostRoomIdResolverForTest(): void {
  resolveRoomId = undefined
}
