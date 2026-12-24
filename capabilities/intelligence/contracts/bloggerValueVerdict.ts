import { createHash } from 'node:crypto'

/**
 * 博主帖「信息价值」门槛的稳定契约（r55 PRD §十二 / 技术设计 §3.5，2026-12-25）。
 *
 * `valueVerdict: 'keep' | 'drop'` 是**独立于 `affects`/lead** 的闭集判定：`affects` 问的是
 * 「会不会影响价格交易」，不等于「有没有信息价值」。由墨尾用单独题面判一次；缺席=未判。
 * 代码只认闭集 token，不写关键词/正则表。
 */
export type BloggerValueVerdict = 'keep' | 'drop'

export const BLOGGER_VALUE_VERDICTS: readonly BloggerValueVerdict[] = Object.freeze(['keep', 'drop'])

/** 价值闸门预算（设计 §3.1）：每轮最多 30 帖、每帖每轮一次调用、失败 3 次后保持未判。 */
export const bloggerValueGatePolicy = Object.freeze({
  maxPostsPerRun: 30,
  modelTimeoutMs: 90_000,
  maxAttempts: 3,
  retryBackoffMs: Object.freeze([5 * 60_000, 15 * 60_000]),
  consecutiveFailureStop: 3,
  judgementRetentionMs: 30 * 24 * 60 * 60 * 1000,
  auditRetentionMs: 30 * 24 * 60 * 60 * 1000,
  backupRetentionMs: 7 * 24 * 60 * 60 * 1000,
  rescanWindowMs: 7 * 24 * 60 * 60 * 1000,
  rawSourceId: 'x-bloggers'
})

/** 尝试表 `last_error` 的闭集错误类。 */
export type BloggerValueAttemptError = 'ask-failed' | 'unparseable'

/** 读口需要的价值判定最小形状（价值库的完整行也满足它）。 */
export type BloggerValueVerdictRecord = Readonly<{
  postKey: string
  verdict: BloggerValueVerdict
  contentSig: string
}>

/** 只认闭集 token：trim 后严格等于「保留」/「淘汰」，其它一律形状不符（不猜）。 */
export function parseBloggerValueVerdict(text: string): BloggerValueVerdict | undefined {
  const token = text.trim()
  if (token === '保留') return 'keep'
  if (token === '淘汰') return 'drop'
  return undefined
}

/** 正文折叠空白后算 contentSig（避免空白差异）；与 feed 读口、价值闸门共用同一份。 */
export function normalizeBloggerPostText(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

export function contentSigOfText(text: string): string {
  return createHash('sha256').update(normalizeBloggerPostText(text), 'utf8').digest('hex')
}

/** `x-post:<statusId>`；已带前缀的串不重复加。 */
export function bloggerPostKeyOf(statusId: string): string {
  const trimmed = statusId.trim()
  return trimmed.startsWith('x-post:') ? trimmed : `x-post:${trimmed}`
}

export function bloggerStatusIdOf(postKey: string): string | undefined {
  const trimmed = postKey.trim()
  if (!trimmed.startsWith('x-post:')) return undefined
  const statusId = trimmed.slice('x-post:'.length).trim()
  return statusId.length === 0 ? undefined : statusId
}

/**
 * 当前帖是否「keep 且正文与判定一致」。只有这一个判据；`drop`/未判/contentSig 不一致都不可见。
 * 判据是闭集判定 + 内容签名，不读句子内容。
 */
export function isBloggerPostKeep(input: Readonly<{
  verdict: BloggerValueVerdict | undefined
  contentSig: string | undefined
  /** 当前正文的签名（`bloggerRawPostOf` 用完整正文算出的那一份）。 */
  currentSig: string
}>): boolean {
  if (input.verdict !== 'keep' || input.contentSig === undefined) return false
  return input.contentSig === input.currentSig
}
