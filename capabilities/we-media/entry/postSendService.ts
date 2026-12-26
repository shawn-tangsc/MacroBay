import { persistedPostPublishedOf } from '@platform/channels/channelPostDeliveryOnce'

import { postTitleOf } from '../contracts/postGenerationPost'
import type { SendPostResult } from '../contracts/postSend'
import type { PublishBoardStore } from '../store/publishBoardStore'

const sending = new Set<string>()

export type PostSendService = Readonly<{
  board: Pick<PublishBoardStore, 'getPost' | 'setPostState'>
  /** 首次确认成功后的写回/流水/删群（由装配注入；失败只记日志，不改已发回执）。 */
  onSent?: (input: Readonly<{ postId: string; title: string; body: string; at: number; version: number }>) => void | Promise<void>
  now?: () => number
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>

/**
 * §9.40 发送动作（唯一实现）：用户点「发送」＝确认已发 + 默认删该单生成群。
 * 不再走频道发布、不投递、不推手机、不写 attempt、不检查启用通道；单飞锁与幂等保留；
 * 本地发帖库写失败才回 failed 并保持 ready 可重试。
 */
export function createPostSendHandler(service: PostSendService): (input: Readonly<{ postId: string }>) => Promise<SendPostResult> {
  return async ({ postId }) => {
    const key = postId.trim()
    if (key === '') return { ok: false, code: 'not-found' }
    if (sending.has(key)) return { ok: false, code: 'already-sending' }
    sending.add(key)
    try {
      const post = service.board.getPost(key)
      if (post === null) return { ok: false, code: 'not-found' }
      if (post.state === 'published' || persistedPostPublishedOf(key) !== undefined) {
        // 已发最高优先：不写状态、不新增记录版本、不删群、不推手机。
        return { ok: true, state: 'published', confirmed: true, code: 'already-published' }
      }
      if (post.state !== 'ready') return { ok: false, code: 'not-ready' }
      const title = postTitleOf(post.version.title)
      const body = post.version.bodyText.trim()
      if (title === undefined || body === '') return { ok: false, code: 'not-ready' }
      const at = service.now?.() ?? Date.now()
      try {
        const updated = service.board.setPostState(key, 'published', at)
        if (updated !== 'updated') {
          service.log?.('warn', 'post-send-failed', { postId: key, reason: 'board-write-absent' })
          return { ok: false, code: 'failed', state: 'ready' }
        }
      } catch (error) {
        service.log?.('warn', 'post-send-failed', {
          postId: key,
          message: error instanceof Error ? error.message : String(error)
        })
        return { ok: false, code: 'failed', state: 'ready' }
      }
      try {
        await service.onSent?.({ postId: key, title, body, at, version: post.version.version })
      } catch (error) {
        service.log?.('warn', 'post-send-side-effect-failed', {
          postId: key,
          message: error instanceof Error ? error.message : String(error)
        })
      }
      service.log?.('info', 'post-send-confirmed', { postId: key })
      return { ok: true, state: 'published', confirmed: true }
    } finally {
      sending.delete(key)
    }
  }
}

/** 用例用：清空进程内单飞登记。 */
export function forgetPostSendInFlightForTest(): void {
  sending.clear()
}
