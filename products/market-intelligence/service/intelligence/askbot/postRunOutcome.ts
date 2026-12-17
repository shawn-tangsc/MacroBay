import type { PostRunSource } from '../../../contracts/postRunSource'

/**
 * 「这一单成没成」的**唯一投影**（2026-12-12 用户与架构师定）：殿列表那一行与抽屉结论
 * 必须由同一个函数产出，`agent_hall_work_log` 的状态只作附注——它会被超时路径写晚、写反。
 *
 * 优先级：`publish_post.state` ＋ `attempts` ＞ 工作记录。没有账可读时返回 `null`，
 * 由调用方退回工作记录（那就不是「以账为准」，而是「还没有账」）。
 *
 * 位置（B2b-2a）：搬到主进程可用的 `service/intelligence/askbot/postRunOutcome`，
 * 因为殿结论端口在主进程注册、和殿卡片/抽屉读同一份判据。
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
  return status === 'failed' || status === 'refused' || status === 'abandoned' || status === 'stopped'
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

/**
 * 这一单有没有成品（用户 2026-12-14）：**稿子生成就算成功，推没推到手机是另一个状态位**。
 *
 * 两条来源任一即算——`payload.post` 有正文／标题，**或** `payload.delivery.state === 'sent'`
 * （稿已经投出去：真机 1984 那单是巳蛇走发布工具发出去的，正文没回写，只留了 delivery=sent）；
 * 真没成稿（两样都没有）才算没成品。
 */
export function hasPostOf(payload: unknown): boolean {
  const record = (payload ?? {}) as { post?: { title?: unknown; body?: unknown }; delivery?: { state?: unknown } }
  const post = record.post
  const title = typeof post?.title === 'string' ? post.title.trim() : ''
  const body = typeof post?.body === 'string' ? post.body.trim() : ''
  if (title !== '' || body !== '') return true
  return record.delivery?.state === 'sent'
}

/**
 * 稿这条轴的结论：进行中／成稿成功／成稿未成／本次不写。投递不参与（2026-12-14 用户定）。
 * `refused`（判「不能出」）是**合格结论**，不许并进 `fail`——否则殿行与抽屉头说失败、
 * 抽屉里那条状态条说「本次不写」，同一单两个结论（界面设计 2026-12-14 不签意见）。
 */
export type PostConclusion = 'ok' | 'fail' | 'run' | 'refused'

export function postConclusionOf(input: Readonly<{ payload: unknown; status: string | undefined }>): PostConclusion {
  if (input.status === 'running') return 'run'
  if (input.status === 'refused') return 'refused'
  return hasPostOf(input.payload) ? 'ok' : 'fail'
}
