/**
 * 一单的**成品快照**取法（契约 §4.3，用户 2026-12-14：「审核通过的正文和标题的上报要独立的，
 * 不要和其他的留痕项混在一起，避免串了」）。
 *
 * 成品只从**结构化字段**来，与 steps 原文、回执、素材这些留痕彻底分开：
 * ```
 * body  ← 「正文」步的 fields.正文（trim 后非空才算；**空就是空**，不拿标题棒原文、不拿 data 切）
 * title ← 「审标题」步的 fields.title（审定那条优先），没有才取「标题」步的 fields.title
 * 一律按**步名**取，不按序号（序号会漂）
 * ```
 * 老记录没有结构化字段时才回落到旧解析（`postOf`／`postBodyOfStep`）——**只读侧兜底**，不回写库、
 * 不迁移；`source` 写清这一份是 structured 还是 legacy。
 */
import { postOf } from '../../../contracts/postGenerationPost'

type StepLike = Readonly<{ name: string; data: string; fields?: Readonly<Record<string, unknown>> }>

export type PostSnapshot = Readonly<{ title: string; body: string; source: 'structured' | 'legacy' }>

const stepNamedOf = (steps: readonly StepLike[], name: string): StepLike | undefined =>
  steps.find((step) => step.name === name)

const textFieldOf = (step: StepLike | undefined, key: string): string => {
  const value = step?.fields?.[key]
  return typeof value === 'string' ? value.trim() : ''
}

/** 结构化标题：去掉首尾 `【标题】` 与空白（技能要求成品行带标记时也能取干净）。 */
const titleTextOf = (value: string): string => value.replace(/^【标题】\s*/u, '').replace(/\s*【标题】$/u, '').trim()

export function postSnapshotOfRunStepsOf(steps: readonly StepLike[]): PostSnapshot {
  const draftStep = stepNamedOf(steps, '正文')
  const titleStep = stepNamedOf(steps, '标题')
  const reviewStep = stepNamedOf(steps, '审标题')
  const structuredBody = textFieldOf(draftStep, '正文')
  const structuredTitle = titleTextOf(textFieldOf(reviewStep, 'title')) || titleTextOf(textFieldOf(titleStep, 'title'))
  // 旧解析只作回落：没有正文步时连它也不用（不许拿标题棒原文当稿子）。
  // 旧记录里审稿那一步可能还叫「审稿」（2026-12-13 之前）：legacy 回落时一并认。
  const legacyReview = reviewStep?.data ?? stepNamedOf(steps, '审稿')?.data ?? ''
  const legacy = draftStep === undefined ? undefined : postOf(`${titleStep?.data ?? ''}\n${draftStep.data}`, legacyReview)
  if (draftStep === undefined) {
    // 没有正文步（驳回/早停）：正文空；标题只认结构化那条，不去原文里切。
    return { title: structuredTitle, body: '', source: 'structured' }
  }
  const body = structuredBody !== '' ? structuredBody : (legacy?.body ?? '')
  const usedLegacyBody = structuredBody === ''
  // 正文是结构化的、标题却没有结构化字段 → 标题给空串（不许切正文首行，也不许回原文里认）。
  const title = structuredTitle !== ''
    ? structuredTitle
    : usedLegacyBody ? (legacy?.title ?? '') : ''
  // 任一回落旧解析＝legacy；成品全从结构化字段来＝structured。
  const source: PostSnapshot['source'] = usedLegacyBody ? 'legacy' : 'structured'
  return { title, body, source }
}
