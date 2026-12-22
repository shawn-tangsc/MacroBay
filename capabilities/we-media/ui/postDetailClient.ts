import type { PostRunSource } from '../contracts/postRunSource'

/**
 * 详情页的**发帖记录读口**（渲染层端口，2026-12-18 W5）。
 *
 * 帖子库是产品的账：读口由产品页面模块在挂载时注入（`setPostDetailClient`），能力包不 import
 * 产品的 IPC 客户端。没注入 = 读不到：详情页走既有的 `unavailable` 分支（不准画成「没有这一单」）。
 *
 * 口径与产品那份客户端一致：返回 `null` 只表示「帖子里没有这一单」，读失败抛出去。
 */
export type PostDetailClient = Readonly<{
  postRunSource: (requestKey: string) => Promise<PostRunSource | null>
}>

let current: PostDetailClient | undefined

export function setPostDetailClient(client: PostDetailClient | undefined): void {
  current = client
}

/** 没注入就抛——详情页据此进 `unavailable`（读不到 ≠ 没有记录）。 */
export function currentPostDetailClient(): PostDetailClient {
  if (current === undefined) throw new Error('we-media-wiring-missing: postDetailClient')
  return current
}
