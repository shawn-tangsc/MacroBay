/** §9.40 发送动作契约：用户点列表行尾「发送」＝确认已发并删生成群；同单单飞、幂等、失败留在成稿可重试。 */
export type SendPostResult =
  | Readonly<{ ok: true; state: 'published'; confirmed: true; code?: 'already-published' }>
  | Readonly<{ ok: false; code: 'not-found' | 'not-ready' | 'already-sending' | 'not-wired' | 'failed'; state?: 'ready' }>

export type PostSendHandler = (input: Readonly<{ postId: string }>) => Promise<SendPostResult>

let currentHandler: PostSendHandler | undefined

export function setPostSendHandler(next: PostSendHandler | undefined): void {
  currentHandler = next
}

export function currentPostSendHandler(): PostSendHandler | undefined {
  return currentHandler
}
