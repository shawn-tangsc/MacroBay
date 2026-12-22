import type { PublishAttemptView, PublishPostView } from './publishBoard'

/**
 * 发帖记录的**只读快照**（殿抽屉用，2026-12-12）：一单的帖子、这一版的留痕、投递尝试。
 *
 * 为什么单独一个读口：帖子在 `publish-board.sqlite`，殿的行在 `agent_hall_work_log`——两个库。
 * 殿行只存指针（`work_key = askbot:<requestKey>`），正文与留痕从帖子库读回来，**不复制**：
 * 复制就是第二份真相，改一处另一处就旧了。
 *
 * 这一层只搬运事实，不判断「哪个字段该画、缺了写什么」——那是渲染侧的事。
 */
export type PostRunSource = Readonly<{
  post: PublishPostView
  /**
   * 这一版 `segment_positions_json` 的原文：`groupCard`／`groupChat`／`groupReview`／
   * `arguments`／`emotion`／`chainSteps`／`beats`／`segments`。没有就是空对象（不是 null）——
   * 「没有留痕」与「读不到」在调用方是两种状态，后者由读口抛/回 unavailable。
   */
  traces: Readonly<Record<string, unknown>>
  /** 这一版的投递尝试，按时刻升序（同刻按尝试号）。一次都没试过 = 空数组。 */
  attempts: readonly PublishAttemptView[]
}>
