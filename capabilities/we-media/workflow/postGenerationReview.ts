import { REVIEW_REVISION_WORDS, naturalReviewVerdictOf, reviewWordOf } from '../contracts/postGenerationItems'
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { deliveredTitleOf, MIN_DRAFT_FOR_READY, postBodyMeetsMinOf, postBodyOfStep, postTitleOf, titleOfReviewStep, validPostProductOf } from '../contracts/postGenerationPost'

export { MIN_DRAFT_FOR_READY }

/**
 * 审稿结论与发布回执的判据（2026-12-13 从 `postGenerationWorkflow.ts` 抽出）。
 *
 * 主文件顶在 500 行门禁上，而这里是纯判据（不碰运行时、不碰记录），单列一份：
 * - `reviewVerdictOf`：三值（发 / 不发 / 不继续）＝结算；「不过 / 打回 / 改」＝改稿要求，不算结算；
 * - `publishedReceiptOf`：群里真的发出去了没有（`PUBLISHED:ok` / `status=sent`，不要求行首）。
 */
const REVIEW_VERDICT_LINE = /^(?:整单结论|结论)\s*[：:]\s*(.*)$/u
/** 终态里「判发」的那几个（其余终态值都算「判不发」）。词表只有一处：contracts/postGenerationItems。 */
export const PUBLISH_VERDICT_PATTERN = /^(?:发|通过|过|可以发)$/u

export function reviewVerdictOf(text: string): Readonly<{ final: boolean; reason: string }> {
  const line = text.split('\n').map((raw) => raw.trim()).find((raw) => REVIEW_VERDICT_LINE.test(raw))
  if (line === undefined) {
    const natural = naturalReviewVerdictOf(text)
    if (natural === 'pass') return { final: true, reason: '过' }
    if (natural === 'reject') return { final: false, reason: '审稿打回，等改稿后再审' }
    return { final: false, reason: '审稿还没写「结论：」' }
  }
  const value = (REVIEW_VERDICT_LINE.exec(line)?.[1] ?? '').trim()
  /**
   * 结论后面带**一个括注**也算同一个结论（2026-12-14 真机：巳蛇写「结论：过（第 2 次审）」，
   * 旧判据只认整词「过」，把已经过审的成稿判成失败）。只剥**句尾那一处**括注：
   * 「过（第 2 次审）但还要改标题」这种后面还有话的不算——那是没写清，不猜。
   */
  // 词表与括注剥离只在 contracts/postGenerationItems 一处（2026-12-14：过／通过／不过／打回都认）。
  const word = reviewWordOf(value)
  if (word !== undefined) {
    return REVIEW_REVISION_WORDS.includes(word)
      ? { final: false, reason: `审稿打回（${value}），等改稿后再审` }
      : { final: true, reason: word }
  }
  return { final: false, reason: `审稿结论还没落定（${value === '' ? '空' : value}）` }
}

// 回执可能夹在人话里（真机原文：「已发出：21:34，status=sent。正文逐字用的就是你这一版」），
// 所以不要求行首；只认这两个可核的记号，别的词不算。
const PUBLISHED_LINE = /(PUBLISHED:ok|status\s*[=:]\s*sent)/u
export function publishedReceiptOf(steps: readonly Readonly<{ at: string; actor: string; data: string }>[]): Readonly<{ at: string; line: string }> | undefined {
  for (const step of steps) {
    const line = step.data.split('\n').map((raw) => raw.trim()).find((raw) => PUBLISHED_LINE.test(raw))
    if (line !== undefined) return { at: step.at, line }
  }
  return undefined
}

/**
 * §9.32 成稿判据（9 棒，唯一放在终审通过）：① 正文（step 6）≥200；② 标题为有效成品
 * （step 7 的成品标题或终审审定标题，过 postTitleOf，不是计划/交接话、不是正文首句）；
 * ③ 终审（step 8）存在、结论 final 且判过、时间不早于正文与标题步。
 * 缺终审/终审没写清/计划话当标题 → false（终审没等到不发布）。
 */
export function finalReadyOf(run: GroupTaskRun): boolean {
  const stepAt = (index: number) => run.steps.find((step) => step.index === index)
  const bodyStep = stepAt(6)
  const titleStep = stepAt(7)
  const finalStep = stepAt(8)
  const bodyData = bodyStep?.data ?? ''
  const reviewFieldTitle = postTitleOf(typeof finalStep?.fields?.title === 'string' ? finalStep.fields.title : undefined)
  const reviewRawTitle = finalStep === undefined ? undefined : postTitleOf(titleOfReviewStep(finalStep.data, { allowCandidateFallback: false }))
  const titleFieldTitle = postTitleOf(typeof titleStep?.fields?.title === 'string' ? titleStep.fields.title : undefined)
  const titleRawTitle = deliveredTitleOf(titleStep?.data ?? '')
  // 与 postSnapshotOfRunStepsOf 同序：终审 fields → 终审原文 → 标题 fields → 标题原文。
  const title = reviewFieldTitle ?? reviewRawTitle ?? titleFieldTitle ?? titleRawTitle
  if (title === undefined) return false
  if (!postBodyMeetsMinOf(bodyData) || !validPostProductOf({ title, body: bodyData })) return false
  const bodyFirstLine = postBodyOfStep(bodyData).split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  if (title === bodyFirstLine) return false
  if (finalStep === undefined) return false
  const verdict = reviewVerdictOf(finalStep.data)
  if (!verdict.final || !PUBLISH_VERDICT_PATTERN.test(verdict.reason)) return false
  for (const earlier of [bodyStep, titleStep]) {
    if (earlier === undefined) continue
    const earlierMs = Date.parse(earlier.at)
    const reviewMs = Date.parse(finalStep.at)
    if (!Number.isFinite(earlierMs) || !Number.isFinite(reviewMs) || reviewMs < earlierMs) return false
  }
  return true
}

/** §9.32 终审「不过」退回目标：正文问题回 6，标题问题回 7，两者都有回 6（结构路由，不判内容）。 */
export function finalReviewRedoTargetOf(text: string): 6 | 7 {
  const normalized = text.replace(/\*\*/gu, '')
  const bodyHit = /(?:改|退|重写|修改)\s*正文|正文[^。\n]{0,12}(?:改|退|重写|第\s*\d+\s*处)|改第\s*\d+\s*(?:处|段|句)/u.test(normalized)
  const titleHit = /(?:改|退|重写|修改)\s*标题|标题[^。\n]{0,12}(?:改|退|重写|不对|不行|不是成品)/u.test(normalized)
  return bodyHit || !titleHit ? 6 : 7
}
