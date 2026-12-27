import { REVIEW_REVISION_WORDS, naturalReviewVerdictOf, reviewWordOf } from '../contracts/postGenerationItems'
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { draftBodyOfStep, MIN_DRAFT_FOR_READY, postBodyMeetsMinOf, postBodyOfStep, postTitleOf, validPostProductOf } from '../contracts/postGenerationPost'
import { postTitleOfRunStepsOf } from './postGenerationPostOf'
import { flowOfRun } from './postgenFlow'

export { MIN_DRAFT_FOR_READY }

/** §9.50 终审「不过」最多退回改稿 3 轮（唯一常量；按 redoSteps 中正文/标题退回次数计）。 */
export const FINAL_REVIEW_MAX_REDO_ROUNDS = 3

/** 本单终审退回改稿的轮数：只数退回正文/标题的 redo（旧 8 棒 6/7、三棒正文 1；开工卡 redo=4、初判缺 brief redo=0 等不占轮次）。 */
export function finalReviewRedoCountOf(run: Pick<GroupTaskRun, 'redoSteps'>): number {
  return (run.redoSteps ?? []).filter((step) => step === 1 || step === 6 || step === 7).length
}

/** 终审已判「不过（改正文/改标题）」且未到 3 轮上限：本单正在等改稿/复审（纯查询，与 settled 共用）。 */
export function finalReviewRedoPendingOf(
  run: GroupTaskRun,
  options?: Readonly<{ flow?: import('./postgenFlow').PostgenFlow }>
): Readonly<{
  stepIndex: 1 | 6 | 7
  stepName: string
  reason: string
}> | undefined {
  const finalStep = run.steps.find((step) => step.name === '终审')
  if (finalStep === undefined) return undefined
  const verdict = reviewVerdictOf(finalStep.data)
  if (verdict.final || !/打回/u.test(verdict.reason)) return undefined
  if (finalReviewRedoCountOf(run) >= FINAL_REVIEW_MAX_REDO_ROUNDS) return undefined
  const legacyNineStep = run.steps.some((step) => step.name === '标题')
  const threeStep = (options?.flow ?? flowOfRun(run)) === 'three-step'
  const stepIndex = finalReviewRedoTargetOf(finalStep.data, { legacyNineStep, threeStep })
  return { stepIndex, stepName: stepIndex === 7 ? '标题' : '正文', reason: verdict.reason }
}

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
 * §9.32/§9.47 成稿判据（8 棒，唯一放在终审通过）：① 正文（正文步，≥200）；② 标题为有效成品
 * （正文棒同次交的成品标题或终审审定标题，过 postTitleOf，不是计划/交接话、不是正文首句）；
 * ③ 终审（8 棒 index 7）存在、结论 final 且判过、时间不早于正文步。
 * 缺终审/终审没写清/计划话当标题 → false（终审没等到不发布）。
 */
export function finalReadyOf(run: GroupTaskRun): boolean {
  const bodyStep = run.steps.find((step) => step.name === '正文')
  const titleStep = run.steps.find((step) => step.name === '标题')
  const finalStep = run.steps.find((step) => step.name === '终审')
  const bodyData = bodyStep === undefined ? '' : draftBodyOfStep(bodyStep)
  // 与快照共用 §9.47.1 唯一标题提取器；不再用死索引/各自解析。
  const title = postTitleOf(postTitleOfRunStepsOf(run.steps))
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

/**
 * §9.32/§9.47/§9.60 终审「不过」退回目标：
 * - 三棒一律回第 2 棒正文（index 1，正文+标题同棒）；
 * - 旧 8 棒（标题并入正文）一律回正文棒 6；
 * - 旧 9 棒正文回 6、标题回 7。
 */
export function finalReviewRedoTargetOf(
  text: string,
  options: Readonly<{ legacyNineStep?: boolean; threeStep?: boolean }> = {}
): 1 | 6 | 7 {
  if (options.threeStep === true) return 1
  const normalized = text.replace(/\*\*/gu, '')
  const bodyHit = /(?:改|退|重写|修改)\s*正文|正文[^。\n]{0,12}(?:改|退|重写|第\s*\d+\s*处)|改第\s*\d+\s*(?:处|段|句)/u.test(normalized)
  const titleHit = /(?:改|退|重写|修改)\s*标题|标题[^。\n]{0,12}(?:改|退|重写|不对|不行|不是成品)/u.test(normalized)
  if (options.legacyNineStep !== true) return 6
  return bodyHit || !titleHit ? 6 : 7
}
