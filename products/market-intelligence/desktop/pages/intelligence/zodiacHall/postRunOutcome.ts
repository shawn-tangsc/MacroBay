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
  if (post.state === 'published') {
    return (input.account?.attempts ?? []).some((attempt) => attempt.result === 'sent') ? 'ok' : 'partial'
  }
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

/**
 * 殿里这一行「当前是哪一版」只有一处判据（2026-12-14）：按 revision 取最大，同 revision 取 seq 最大。
 *
 * 抽屉头与抽屉内容、殿列表必须读同一版——用户 2026-12-14 点到的那单，头是 12 版（running）、
 * 内容是 14 版（failed），同一个抽屉里说两句话。
 */
export function latestWorkLogItemOf<T extends Readonly<{ revision: number; seq: number }>>(
  items: readonly T[]
): T | undefined {
  let latest: T | undefined
  for (const item of items) {
    if (latest === undefined || item.revision > latest.revision || (item.revision === latest.revision && item.seq > latest.seq)) latest = item
  }
  return latest
}

/**
 * 账（`runConclusionOf`）→ 殿上那颗药丸的状态词。**殿行与抽屉共用这一个**，不许两处各判一次。
 * `conclusion === null` ＝还没有账，退回工作记录自己的状态。
 */
export function concludedStatusOf(workLogStatus: string, conclusion: RunConclusion | null): string {
  if (conclusion === null) return workLogStatus
  if (conclusion === 'fail') return 'failed'
  if (conclusion === 'run') return 'running'
  return 'succeeded'
}
