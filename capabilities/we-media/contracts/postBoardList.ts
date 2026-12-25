import type { PublishBoardState } from './publishBoard'

/**
 * 发帖两列（在编订单 / 已发成帖）的只读列表行（技术方案 §二·五 S1.1）。
 *
 * 只返回界面七态中的 `drafting` / `published` 两态；状态对外只走 `toBoardState()`。
 * `bodyChars` 由服务侧按 Unicode 码点算一次（界面不自己算）；`updatedAt`/`createdAt`
 * 是 ISO UTC 瞬时，由渲染层按读者设置时区格式化。**不返回正文全文**（详情按需读）。
 */
export type PostBoardListRow = Readonly<{
  postId: string
  boardState: PublishBoardState
  title: string
  bodyChars: number
  groupName?: string
  writerName?: string
  updatedAt: string
  createdAt: string
}>

export type PostBoardListCounts = Readonly<{
  drafting: number
  ready: number
  published: number
}>

export type PostBoardListData = Readonly<{
  rows: readonly PostBoardListRow[]
  counts: PostBoardListCounts
}>

export type PostBoardListResult =
  | Readonly<{ state: 'available'; rows: readonly PostBoardListRow[]; counts: PostBoardListCounts }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>
