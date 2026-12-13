import type { PostRunSource } from '../../../../contracts/postRunSource'

/**
 * 「这一单成没成」的**唯一投影**（2026-12-12 用户与架构师定）：殿列表那一行与抽屉结论
 * 必须由同一个函数产出，`mi_work_log` 的状态只作附注——它会被超时路径写晚、写反。
 *
 * 优先级：`publish_post.state` ＋ `attempts` ＞ 工作记录。没有账可读时返回 `null`，
 * 由调用方退回工作记录（那就不是「以账为准」，而是「还没有账」）。
 */
export type RunConclusion = 'ok' | 'partial' | 'fail' | 'run'

export function runConclusionOf(input: Readonly<{
  /** `undefined` ＝还没读到或不是发帖单；`null` ＝帖库里确实没有这一单。 */
  account: PostRunSource | null | undefined
}>): RunConclusion | null {
  const post = input.account?.post
  if (post === undefined) return null
  // 账里只要有 `sent`，这一单就是发出去过——`state` 停在 `ready`／`writing` 是旧行没跟上账
  // （2026-12-13 真机：投递 02:24:44 已 sent、state 还是 ready，抽屉却写「稿成未投递」）。
  // 「不另推」≠「不投递」：有没有发出去只看投递记录。只前进、不倒退，账仍压过 state。
  if ((input.account?.attempts ?? []).some((attempt) => attempt.result === 'sent')) return 'ok'
  if (post.state === 'published') return 'partial'
  if (post.state === 'ready') return 'partial'
  if (post.state === 'writing' || post.state === 'review' || post.state === 'selected' || post.state === 'proposed') return 'run'
  // rejected／discarded／expired／postmortem：这种单的结论还在工作记录里。
  return null
}

/** 两源打架：账上已发布、工作记录却写失败／拒绝／中止。 */
export function accountConflictOf(input: Readonly<{
  account: PostRunSource | null | undefined
  workLogStatus: string | null | undefined
}>): boolean {
  if (input.account?.post?.state !== 'published') return false
  const status = input.workLogStatus ?? null
  return status === 'failed' || status === 'refused' || status === 'abandoned'
}
