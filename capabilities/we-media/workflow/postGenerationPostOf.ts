/**
 * 一单的**成品快照**取法（契约 §4.3，用户 2026-12-14：「审核通过的正文和标题的上报要独立的，
 * 不要和其他的留痕项混在一起，避免串了」）。
 *
 * 成品只从**结构化字段**来，与 steps 原文、回执、素材这些留痕彻底分开：
 * ```
 * body  ← 「正文」步的 fields.正文（trim 后非空才算；**空就是空**，不拿标题棒原文、不拿 data 切）
 * title ← 「终审」步的 fields.title（审定那条优先；旧记录回落「审标题」），没有才取「标题」步的 fields.title
 * 一律按**步名**取，不按序号（序号会漂）
 * ```
 * 老记录没有结构化字段时才回落到旧解析（`postOf`／`postBodyOfStep`）——**只读侧兜底**，不回写库、
 * 不迁移；`source` 写清这一份是 structured 还是 legacy。
 */
import { parsedDeliveryFieldsOf } from '../contracts/postGenerationDeliveryFields'
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { reportedFinishOf } from '@platform/ai/agent/capabilities/postGeneration'
import { finalReviewTitleOf, postOf, postTitleOf, titleOfReviewStep, validPostProductOf } from '../contracts/postGenerationPost'

type StepLike = Readonly<{ name: string; data: string; fields?: Readonly<Record<string, unknown>> }>

export type PostSnapshot = Readonly<{ title: string; body: string; source: 'structured' | 'legacy' }>

const stepNamedOf = (steps: readonly StepLike[], name: string): StepLike | undefined =>
  steps.find((step) => step.name === name)

const textFieldOf = (step: StepLike | undefined, key: string): string => {
  const value = step?.fields?.[key]
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 结构化字段**读不到时按同一张表从原文回读**（2026-12-15 真机：`标题` 步先 submit 带了
 * `fields.title`，随后群里那条带【标题】的消息覆盖成 group 步、把 `fields` 丢了；快照只读
 * `step.fields` 就取到空串，推送回落成新闻原标题）。与 `payload.steps` 的 fieldsOf 完全同一口径。
 */
const parsedFieldOf = (step: StepLike | undefined, key: string): string => {
  if (step === undefined) return ''
  const parsed = parsedDeliveryFieldsOf(step.name, step.data)?.[key]
  return typeof parsed === 'string' ? parsed.trim() : ''
}

/** 结构化标题：去掉首尾 `【标题】`、空白与把交接话当标题的情况（技能要求成品行带标记时也能取干净）。 */
const titleTextOf = (value: string): string => postTitleOf(value) ?? ''

export function postSnapshotOfRunStepsOf(steps: readonly StepLike[]): PostSnapshot {
  const draftStep = stepNamedOf(steps, '正文')
  const titleStep = stepNamedOf(steps, '标题')
  const finalStep = stepNamedOf(steps, '终审')
  const legacyTitleReviewStep = stepNamedOf(steps, '审标题')
  const reviewStep = finalStep ?? legacyTitleReviewStep
  const structuredBody = textFieldOf(draftStep, '正文')
  const parsedBody = structuredBody === '' ? parsedFieldOf(draftStep, '正文') : ''
  // §9.28/§9.32/§9.34/A107 标题来源优先级（收紧）：① 终审 fields.title → ② 标题步 fields.title → ③ 标题步原文成品行；
  // 终审原文只认明确标注「最终标题：…」（「标题：<原题>（38 字符）→ 过…」是评语，不当标题）。
  // 旧 11 棒「审标题」记录按旧口径只读兼容：审标题 fields → 审标题原文 → 标题 fields → 标题原文。
  const reviewFieldTitle = titleTextOf(textFieldOf(reviewStep, 'title'))
  const finalRawTitle = finalStep === undefined ? '' : (finalReviewTitleOf(finalStep.data) ?? '')
  const legacyReviewRawTitle = legacyTitleReviewStep === undefined
    ? ''
    : titleTextOf(titleOfReviewStep(legacyTitleReviewStep.data, { allowCandidateFallback: false }))
  const titleFieldTitle = titleTextOf(textFieldOf(titleStep, 'title'))
  const titleRawTitle = titleStep === undefined ? '' : titleTextOf(titleOfReviewStep(titleStep.data, { allowCandidateFallback: false }))
  // 旧解析只作回落：没有正文步时连它也不用（不许拿标题棒原文当稿子）。
  // 旧记录里审稿那一步可能还叫「审稿」（2026-12-13 之前）：legacy 回落时一并认。
  const legacyReview = legacyTitleReviewStep?.data ?? stepNamedOf(steps, '审稿')?.data ?? ''
  // 旧记录「审稿」步里点名的标题也认（只从审稿原文取，不拿正文首句顶替）。
  const legacyReviewTitle = legacyReview === '' ? '' : titleTextOf(titleOfReviewStep(legacyReview, { allowCandidateFallback: false }))
  const titleFromFields = reviewFieldTitle || titleFieldTitle
  const reviewTitle = finalStep !== undefined
    ? (reviewFieldTitle || finalRawTitle)
    : (reviewFieldTitle || legacyReviewRawTitle)
  const structuredTitle = reviewTitle || titleFieldTitle || titleRawTitle || legacyReviewTitle
  const legacy = draftStep === undefined ? undefined : postOf(`${titleStep?.data ?? ''}\n${draftStep.data}`, legacyReview)
  if (draftStep === undefined) {
    // 没有正文步（驳回/早停）：正文空；标题只认结构化那条，不去原文里切。
    return { title: structuredTitle, body: '', source: 'structured' }
  }
  const body = structuredBody !== '' ? structuredBody : (parsedBody !== '' ? parsedBody : (legacy?.body ?? ''))
  const usedLegacyBody = structuredBody === ''
  // §9.31：标题只认上文经 postTitleOf 的有效标题；全部无效 → 空串。
  // 不再从 `postOf` 旧回落里拿正文第一句/首行充当标题（`splitPostOf` 只用于正文切分）。
  const title = structuredTitle
  // 正文或标题任一来自原文回读/旧解析＝legacy；全从结构化字段来＝structured。
  const titleFromContent = title !== '' && titleFromFields === ''
  const source: PostSnapshot['source'] = usedLegacyBody || titleFromContent ? 'legacy' : 'structured'
  return { title, body, source }
}

/**
 * §102：report_finished 绑定在跑单时自带的成品（逐字、已过标题/正文成品校验）。
 * 只在该单最终结论是 succeeded 时采用；不是成功结论不拿它落成稿。
 */
export function reportedFinishPostOf(
  run: GroupTaskRun,
  final: Readonly<{ status: 'succeeded' | 'failed' | 'refused' }>
): Readonly<{ title: string; body: string }> | undefined {
  if (final.status !== 'succeeded') return undefined
  const raw = reportedFinishOf(run.workKey)?.post
  if (raw === undefined) return undefined
  const title = postTitleOf(raw.title)
  if (title === undefined || !validPostProductOf({ title, body: raw.body })) return undefined
  return { title, body: raw.body }
}
