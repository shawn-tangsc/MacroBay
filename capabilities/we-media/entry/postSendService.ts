import { publishChannelPostCore } from '@platform/channels/publishChannelPostCore'

import { postTitleOf } from '../contracts/postGenerationPost'
import type { SendPostResult } from '../contracts/postSend'
import type { PublishBoardStore } from '../store/publishBoardStore'

const sending = new Set<string>()

export type PostSendService = Readonly<{
  board: Pick<PublishBoardStore, 'getPost' | 'attemptsOf' | 'setPostState' | 'appendAttempt'>
  onSent?: (input: Readonly<{ postId: string; title: string }>) => void
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>

type PublishedStatus = 'sent' | 'unconfirmed'

/**
 * 已发事实已成立但发帖库还没跟上时（持久已发布命中跳过记账，或 recordHook 抛错 recordFailed）：
 * 补成 published，已有 attempt 不动，缺则补一条 sent/unconfirmed（§9.34）。
 */
function ensureBoardPublishedOf(input: Readonly<{
  board: PostSendService['board']
  postId: string
  version: number
  status: PublishedStatus
  at: number
}>): void {
  const existing = input.board.attemptsOf(input.postId, input.version)
  input.board.setPostState(input.postId, 'published', input.at)
  if (existing.some((attempt) => attempt.result === 'sent' || attempt.result === 'unconfirmed')) return
  input.board.appendAttempt({
    postId: input.postId, version: input.version, attemptedAt: input.at,
    channelId: 'channel:enabled-targets', result: input.status,
    attemptNo: existing.length + 1
  })
}

/** §9.34 发送动作（唯一实现）：校验 ready → 按 workKey 单飞 → 取审定标题正文 → 同一发布核心。 */
export function createPostSendHandler(service: PostSendService): (input: Readonly<{ postId: string }>) => Promise<SendPostResult> {
  return async ({ postId }) => {
    const key = postId.trim()
    if (key === '') return { ok: false, code: 'not-found' }
    if (sending.has(key)) return { ok: false, code: 'already-sending' }
    sending.add(key)
    try {
      const post = service.board.getPost(key)
      if (post === null) return { ok: false, code: 'not-found' }
      if (post.state === 'published') {
        // 已发最高优先：不重发、不新增 attempt、不再删群；原样带出上次结局（unconfirmed 不冒充 sent）。
        const lastResult = service.board.attemptsOf(key).at(-1)?.result
        return { ok: true, state: 'published', status: lastResult === 'unconfirmed' ? 'unconfirmed' : 'sent', code: 'already-published' }
      }
      if (post.state !== 'ready') return { ok: false, code: 'not-ready' }
      const title = postTitleOf(post.version.title)
      const body = post.version.bodyText.trim()
      if (title === undefined || body === '') return { ok: false, code: 'not-ready' }
      const outcome = await publishChannelPostCore({ requestKey: key, text: `${title}\n\n${body}` })
      if (outcome.ok) {
        const status: PublishedStatus = outcome.status === 'unconfirmed' ? 'unconfirmed' : 'sent'
        if (outcome.skipped === 'already-published' || outcome.recordFailed !== undefined) {
          ensureBoardPublishedOf({
            board: service.board, postId: key, version: post.version.version,
            status, at: outcome.at ?? Date.now()
          })
        }
        if (outcome.skipped !== 'already-published') service.onSent?.({ postId: key, title })
        return {
          ok: true, state: 'published', status,
          ...(outcome.skipped === 'already-published' ? { code: 'already-published' as const, skipped: 'already-published' as const } : {})
        }
      }
      const code = outcome.status === 'no-channel' ? 'no-channel' : 'failed'
      service.log?.('warn', 'post-send-failed', { postId: key, status: outcome.status, code: outcome.code })
      return { ok: false, code, state: 'ready', status: outcome.status === 'no-channel' ? 'no-channel' : 'failed' }
    } catch (error) {
      service.log?.('warn', 'post-send-error', { postId: key, message: error instanceof Error ? error.message : String(error) })
      return { ok: false, code: 'failed', state: 'ready', status: 'failed' }
    } finally {
      sending.delete(key)
    }
  }
}

/** 用例用：清空进程内单飞登记。 */
export function forgetPostSendInFlightForTest(): void {
  sending.clear()
}
