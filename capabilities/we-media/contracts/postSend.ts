/** §9.34 发送动作契约：用户点列表行尾「发送」才发布；同单单飞、幂等、失败留在成稿可重试。 */
export type SendPostResult =
  | Readonly<{ ok: true; state: 'published'; status: 'sent' | 'unconfirmed'; code?: 'already-published'; skipped?: 'already-published' }>
  | Readonly<{ ok: false; code: 'not-found' | 'not-ready' | 'already-sending' | 'not-wired' | 'failed' | 'no-channel'; state?: 'ready'; status?: 'failed' | 'no-channel' }>

export type PostSendHandler = (input: Readonly<{ postId: string }>) => Promise<SendPostResult>

let currentHandler: PostSendHandler | undefined

export function setPostSendHandler(next: PostSendHandler | undefined): void {
  currentHandler = next
}

export function currentPostSendHandler(): PostSendHandler | undefined {
  return currentHandler
}
