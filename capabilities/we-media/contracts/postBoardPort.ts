import type { PublishAttemptView, PublishPostView } from './publishBoard'

/**
 * 帖子库**只读**端口（2026-12-18 能力包 we-media 建包时端口化）。
 *
 * 帖子库的落库实现已在本包 `store/publishBoardStore.ts`；需要读的调用方只拿到这里声明的
 * 三个读方法（形状与真实 store 结构匹配，不需要包装类），写口不外泄。
 *
 * 为什么不留 `PublishBoardStore` 这个类型：能力层不许 import 产品代码（G2），
 * 把整只 store 的接口搬进来又等于替产品定义落库契约。这里只要读三样东西。
 */
export type PostBoardReadPort = Readonly<{
  /** 这一单（或这一版）的帖子视图；帖子库里没有 = null（不是读失败）。 */
  getPost: (postId: string, version?: number) => PublishPostView | null
  /** 这一版的留痕原文；没有这一版 = null。 */
  getVersionTraces: (postId: string, version?: number) => Readonly<Record<string, unknown>> | null
  /** 这一版的投递尝试，按时刻升序。 */
  attemptsOf: (postId: string, version?: number) => readonly PublishAttemptView[]
}>

/** 死账扫用的那一半读口（要知道「这一单最近投过没有」）。 */
export type PostBoardSweepPort = Readonly<{
  getPost: (postId: string, version?: number) => PublishPostView | null
  recentAttempts?: (limit: number) => readonly PublishAttemptView[]
}>
