/**
 * 群任务运行时的共享 bootstrap（2026-12-13 从自测 runner 里抽出；「测试群能力」那套 2026-12-14 已整条删除，
 * 这里现在是生成帖子那条线在建群前唯一的宿主客户端来源）。
 *
 * 为什么独立成文件：造宿主客户端 + 注册「房间表」与「按群名解析 roomId」是**所有群任务**的前提，
 * 不是自测专用。它原来藏在自测 runner 的构造函数里，所以一删自测，整条群任务就没客户端、
 * 生成帖子立刻回「未接线」。抽出来以后，自测只是它的一个调用方。
 *
 * 只做注册：不建群、不改群，解析只读 `state.rooms`。
 * 重复调用返回同一个客户端——两个调用方各造一个会得到两份房间表。
 */
import { createHostRoomClient, type HostRoomClient } from './bypassEmbedHostRooms.ts'
import { setHostRoomIdResolver } from './bypassEmbedHostRoomAccess.ts'
import { setGroupTaskRooms } from './bypassEmbedGroupTaskRooms.ts'

let shared: HostRoomClient | undefined

export function bootstrapGroupTaskRooms(deps: Readonly<{
  /** 与日报/频道共用同一个按需拉起；这里只把它翻成客户端要的形状。 */
  ensureRunning: () => Promise<{ state: string; url?: string }>
  fetchImpl: typeof fetch
}>): HostRoomClient {
  if (shared !== undefined) return shared
  const client = createHostRoomClient({
    ensureChild: async () => {
      const outcome = await deps.ensureRunning()
      if (outcome.state === 'ready' && outcome.url !== undefined) return { ok: true, url: outcome.url }
      return { ok: false, detail: outcome.state === 'not-ready' ? 'dsh-not-ready' : 'dsh-unavailable' }
    },
    fetchImpl: deps.fetchImpl
  })
  setGroupTaskRooms(client)
  setHostRoomIdResolver(async (name) => {
    const found = await client.roomIdByName(name)
    return found.ok ? found.value ?? undefined : undefined
  })
  shared = client
  return client
}

/** 已 bootstrap 的客户端；没做过就 `undefined`——调用方要如实报「未接线」，不许自己懒造第二个。 */
export function groupTaskHostRoomClient(): HostRoomClient | undefined {
  return shared
}

/** 只有用例需要：清掉共享实例，让下一次 bootstrap 重新造。 */
export function forgetGroupTaskRoomsForTest(): void {
  shared = undefined
}
