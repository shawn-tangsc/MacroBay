import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

/**
 * 自审回合的通用骨架：模型调用、宽松 JSON 解析、把 pass/fixed/unresolved 落回段落。
 *
 * **它不是校验门**：三种结局里没有「不发布」——`unresolved` 也照发并带一句原因。
 * 领域题面（要审哪几段、放哪几路读数）由能力/产品提供；平台只拥有调用契约与结果应用。
 */
export type AnalysisSelfReviewVerdict = 'pass' | 'fixed' | 'unresolved'

export type AnalysisSelfReviewIssue = Readonly<{
  where: string
  what: string
  corrected?: string
}>

export type AnalysisSelfReviewReply = Readonly<{
  verdict: AnalysisSelfReviewVerdict
  issues: readonly AnalysisSelfReviewIssue[]
  notes?: string
}>

export type AnalysisSelfReviewInvokeText = (
  request: Readonly<{
    taskId: string
    messages: readonly StructuredModelMessage[]
    timeoutMs?: number
    abortSignal?: AbortSignal
  }>
) => Promise<{ ok: true; text: string } | { ok: false; errorCode: string }>

/** 宽松解析：不是 JSON、字段不对、认不出 → 一律 `unresolved`（照样发布，只是带一句原因）。 */
export function parseSelfReviewReply(text: string): AnalysisSelfReviewReply {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return { verdict: 'unresolved', issues: [], notes: '自审没有返回可解析的结论' }
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return { verdict: 'unresolved', issues: [], notes: '自审返回的不是合法 JSON' }
  }
  if (typeof parsed !== 'object' || parsed === null) return { verdict: 'unresolved', issues: [], notes: '自审返回的不是对象' }
  const record = parsed as Record<string, unknown>
  const verdict = record.verdict === 'pass' || record.verdict === 'fixed' || record.verdict === 'unresolved'
    ? record.verdict
    : 'unresolved'
  const issues = Array.isArray(record.issues)
    ? record.issues.flatMap(item => {
        if (typeof item !== 'object' || item === null) return []
        const issue = item as Record<string, unknown>
        const where = typeof issue.where === 'string' ? issue.where : ''
        const what = typeof issue.what === 'string' ? issue.what : ''
        const corrected = typeof issue.corrected === 'string' && issue.corrected.trim() !== '' ? issue.corrected : undefined
        if (where === '' && what === '') return []
        return [{ where, what, ...(corrected === undefined ? {} : { corrected }) }]
      })
    : []
  const notes = typeof record.notes === 'string' && record.notes.trim() !== '' ? record.notes.trim() : undefined
  return { verdict, issues, ...(notes === undefined ? {} : { notes }) }
}

export type SelfReviewApplyOptions<T extends Readonly<Record<string, string>>> = Readonly<{
  sectionKeys: readonly (keyof T & string)[]
  /** `unresolved` 时把「未通过自检」一句追加到哪一段。 */
  unresolvedSection: keyof T & string
  /** 追加句的前缀（不含原因），如 `\n\n未通过自检：`。 */
  unresolvedPrefix: string
  /** 没有 notes 时的兜底原因（产品文案）。 */
  defaultReason: string
}>

export type SelfReviewApplyResult<T extends Readonly<Record<string, string>>> = Readonly<{
  narrative: T
  verdict: AnalysisSelfReviewVerdict
  issueCount: number
  correctedCount: number
  notes?: string
}>

/**
 * 把自审结果落到正文上：`fixed` 用改后句子替换那一段；`unresolved` 在指定段落末尾加一句
 * 「未通过自检：…」；`pass` 原样。**三种都返回可发布的正文。**
 */
export function applySelfReviewToNarrative<T extends Readonly<Record<string, string>>>(
  narrative: T,
  review: AnalysisSelfReviewReply,
  options: SelfReviewApplyOptions<T>
): SelfReviewApplyResult<T> {
  const corrected = new Map<string, string>()
  for (const issue of review.issues) {
    if (issue.corrected === undefined) continue
    const key = options.sectionKeys.find(candidate => candidate === issue.where.trim())
    if (key !== undefined) corrected.set(key, issue.corrected.trim())
  }
  const next = {
    ...narrative,
    ...Object.fromEntries([...corrected.entries()])
  } as T
  const verdict: AnalysisSelfReviewVerdict = review.verdict === 'fixed' && corrected.size > 0
    ? 'fixed'
    : review.verdict === 'pass' && corrected.size === 0 ? 'pass' : 'unresolved'
  const noted = verdict === 'unresolved'
    ? {
        ...next,
        [options.unresolvedSection]: `${next[options.unresolvedSection]}${options.unresolvedPrefix}${review.notes ?? options.defaultReason}`
      } as T
    : next
  return {
    narrative: noted,
    verdict,
    issueCount: review.issues.length,
    correctedCount: corrected.size,
    ...(review.notes === undefined ? {} : { notes: review.notes })
  }
}

/** 跑一次自审的模型调用；调用面缺了就不跑（返回 undefined）。失败与解析失败都落 `unresolved`。 */
export async function invokeSelfReviewText(input: Readonly<{
  invokeText?: AnalysisSelfReviewInvokeText
  taskId: string
  messages: readonly StructuredModelMessage[]
  abortSignal?: AbortSignal
}>): Promise<AnalysisSelfReviewReply | undefined> {
  if (input.invokeText === undefined) return undefined
  const answer = await input.invokeText({
    taskId: input.taskId,
    messages: input.messages,
    ...(input.abortSignal === undefined ? {} : { abortSignal: input.abortSignal })
  }).catch(() => ({ ok: false as const, errorCode: 'threw' }))
  return answer.ok
    ? parseSelfReviewReply(answer.text)
    : { verdict: 'unresolved', issues: [], notes: `自审没有完成（${answer.errorCode}）` }
}
