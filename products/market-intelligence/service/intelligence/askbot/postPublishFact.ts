/**
 * 发没发，看账本，不看群里有没有人喊（2026-12-12 真机：05:37 稿已到手机，05:46 却报「没出稿」）。
 *
 * 只读 publish-board 三表：有 sent／unconfirmed 投递记录 → 'sent'；有稿没投递 → 'draft'；
 * 什么都没有 → 'none'。工作流判终态前必须先问这一下。
 */
export type PublishBoardReader = Readonly<{
  getPost?: (postId: string) => unknown | null
  recentAttempts?: (limit?: number) => readonly Readonly<{ postId: string; result: string }>[]
}>

export type PublishFact = 'sent' | 'draft' | 'none'

export function publishFactOf(board: PublishBoardReader | undefined, requestKey: string): PublishFact {
  if (board === undefined) return 'none'
  const attempts = board.recentAttempts?.(500) ?? []
  if (attempts.some((attempt) => attempt.postId === requestKey && (attempt.result === 'sent' || attempt.result === 'unconfirmed'))) return 'sent'
  if (board.getPost === undefined) return 'none'
  const post = board.getPost(requestKey)
  return post === null || post === undefined ? 'none' : 'draft'
}
