/**
 * 广场热点「当前榜」只读视图（申猴·情报黑市用）。
 *
 * 与 `squareHotTopics.ts` 的采集契约不同：这里只描述页面要画的行与三种真话——
 * 有榜（ok）、旧榜仍可显示但已过期（expired，**仍带 rows**）、从没抓到过（not-captured）。
 * 读失败不在这里：IPC/桥断由调用方落「读失败」，不能冒充 `not-captured`。
 */
export type SquareHotTopicsBoardRowView = Readonly<{
  rank: number
  topicTag: string
  topicUrl: string
  discussingCount?: number
  coinSymbol?: string
  coinChange?: string
  importance?: number
  eventKind?: string
  interpretation?: string
  postWorthy?: boolean
  /** 已持续天数（floor((now-首次出现)/24h)，0 起）；缺省表示算不出，不显示标记。 */
  persistedDays?: number
}>

export type SquareHotTopicsBoardView =
  | Readonly<{
    state: 'ok' | 'expired'
    capturedAt: string
    sourcePage: string
    rows: readonly SquareHotTopicsBoardRowView[]
  }>
  | Readonly<{ state: 'not-captured' }>
