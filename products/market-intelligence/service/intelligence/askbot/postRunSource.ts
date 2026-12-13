import type { PostRunSource } from '../../../contracts/postRunSource'
import type { PublishBoardStore } from '../store/publishBoardStore'

/**
 * 发帖记录读口（2026-12-12）：`requestKey → PostRunSource`。
 *
 * 只读三件：这一单的帖子（含当前版正文与标题）、**这一版**的留痕、这一版的投递尝试。
 * 三个口子都在帖子库，跨库那一半（殿行）由调用方自己拿——这里不碰 `mi_work_log`。
 *
 * 返回 `null` 只表示「帖子库里没有这一单」（不是读失败）：读失败一律抛出去，由 IPC 回
 * `unavailable`，界面据此说「读不到」，不画成「没有」。
 */
export type PostRunSourceReader = (requestKey: string) => PostRunSource | null

/**
 * 装配位置的一处登记（与 `setPublishChannelPostRecordHook`／`setUpdateWorkStatusPort` 同形）：
 * 帖子库是在 `wirePostWorkflow` 里打开的，而 IPC 注册在另一处——不把 board 当参数一路传，
 * 就少了「为一行新增改四个装配文件」的机会，也不会在并行改 `bootstrap.ts` 时与别人撞车。
 * 没登记 = 读不到（IPC 回 unavailable），不画成「没有记录」。
 */
let currentReader: PostRunSourceReader | undefined

export function setPostRunSourceReader(reader: PostRunSourceReader | undefined): void {
  currentReader = reader
}

export function currentPostRunSourceReader(): PostRunSourceReader | undefined {
  return currentReader
}

export function createPostRunSourceReader(
  board: Pick<PublishBoardStore, 'getPost' | 'getVersionTraces' | 'attemptsOf'>
    & Partial<Pick<PublishBoardStore, 'setPostState'>>
): PostRunSourceReader {
  return (requestKey: string): PostRunSource | null => {
    const key = requestKey.trim()
    if (key === '') return null
    let post = board.getPost(key)
    if (post === null) return null
    const version = post.version.version
    const attempts = board.attemptsOf(key, version)
    // 旧行按账纠正（2026-12-13）：投递有 sent 而 state 还停在 ready／writing 的，读到时补成 published。
    // 账是最高事实；只前进、不倒退，重复读到已 published 的行不再写（幂等）。
    const sentAttempt = attempts.find((attempt) => attempt.result === 'sent')
    if (sentAttempt !== undefined && post.state !== 'published' && board.setPostState !== undefined) {
      const from = post.state
      const outcome = board.setPostState(key, 'published')
      console.info(JSON.stringify({
        marker: 'askbot-state-reconciled',
        requestKey: key,
        from,
        attemptNo: sentAttempt.attemptNo,
        outcome
      }))
      post = board.getPost(key) ?? post
    }
    return Object.freeze({
      post,
      traces: board.getVersionTraces(key, version) ?? Object.freeze({}),
      attempts
    })
  }
}
