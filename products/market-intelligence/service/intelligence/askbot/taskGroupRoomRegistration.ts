/**
 * 建群后**把 roomId 落库**的一段（2026-12-13 阶段 1）。
 *
 * 现状与原因：
 * - 发帖链路的群是模型建的（读回执 `GROUP:<群名>`），`postWorkflow.ts` 登记任务群时只能写
 *   `roomId: null`——于是「A 群的状态写到 B 群」「按群名找不到群」都从这儿来；
 * - 平台侧有宿主房间客户端（`state.rooms` 里有 `{ id, name }`），按名字能解析出 id；
 * - 这里只做一件事：登记那一刻，roomId 为空就问平台一次；**解析不到就写 null 并让登记表记
 *   `task-group-room-unknown`**（既有口径），绝不拿群名当 id、不编一个 id。
 *
 * 异步不改变发帖流程：登记晚于群创建几毫秒，10 分钟扫描不看这几毫秒。
 */
import { resolveHostRoomIdByName } from '@platform/desktop/main/bypassEmbed/bypassEmbedHostRoomAccess'

export type TaskGroupRegistrationInput = Readonly<{
  name: string
  createdAt: string
  members: readonly Readonly<{ name: string; deliverable: string }>[]
  roomId?: string | null
  deadlineAt?: string | null
  log?: (event: string, fields?: Record<string, unknown>) => void
}>

export function registerTaskGroupWithRoomId(input: Readonly<{
  /** 返回值不参与判断（登记表回布尔、工作流注入的回 void，两种都收）。 */
  register: (entry: TaskGroupRegistrationInput) => unknown
  /** 用例注入假解析；生产走平台注册的宿主客户端。 */
  resolveRoomId?: (name: string) => Promise<string | undefined>
  /** 解析失败要留痕（登记条目上的 log 也认，但生产那条没传）。 */
  log?: (event: string, fields?: Record<string, unknown>) => void
}>): (entry: TaskGroupRegistrationInput) => void {
  const resolveRoomId = input.resolveRoomId ?? resolveHostRoomIdByName
  return (entry) => {
    const known = typeof entry.roomId === 'string' && entry.roomId.trim() !== '' ? entry.roomId.trim() : null
    if (known !== null) {
      input.register({ ...entry, roomId: known })
      return
    }
    void resolveRoomId(entry.name)
      .then((roomId) => {
        const trimmed = typeof roomId === 'string' ? roomId.trim() : ''
        // 空串与 undefined 一样是「没解析到」：写 null，让登记表记 task-group-room-unknown。
        input.register({ ...entry, roomId: trimmed === '' ? null : trimmed })
      })
      .catch((error: unknown) => {
        const log = input.log ?? entry.log
        log?.('task-group-room-resolve-failed', { name: entry.name, message: error instanceof Error ? error.message : String(error) })
        input.register({ ...entry, roomId: null })
      })
  }
}
