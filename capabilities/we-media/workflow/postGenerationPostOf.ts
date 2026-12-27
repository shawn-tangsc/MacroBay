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
import { finalReviewTitleOf, postTitleOf, titleMarkerOf, validPostProductOf } from '../contracts/postGenerationPost'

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

/**
 * §9.47.1 唯一标题提取器（快照 / 成稿就绪 / 通知 / 群回退共用）：
 * ① 终审（或旧 11 棒审标题/审稿）fields.title 或终审原文明确「最终标题：…」；
 * ② 写手成品标题：正文棒或旧 9 棒标题棒的 fields.title / `【标题】<成品>` 行；
 * 审稿结论、评语、`标题：…` 泛行、`→ 过`、字符数注记一律不取；旧 11 棒不再读通用 `标题：`。
 */
export function postTitleOfRunStepsOf(steps: readonly StepLike[]): string {
  const finalStep = stepNamedOf(steps, '终审')
  const legacyTitleReview = stepNamedOf(steps, '审标题') ?? stepNamedOf(steps, '审稿')
  for (const step of [finalStep, legacyTitleReview]) {
    if (step === undefined) continue
    const field = titleTextOf(textFieldOf(step, 'title'))
    if (field !== '') return field
    const explicit = finalReviewTitleOf(step.data) ?? ''
    if (explicit !== '') return explicit
  }
  for (const name of ['标题', '正文']) {
    const step = stepNamedOf(steps, name)
    if (step === undefined) continue
    const field = titleTextOf(textFieldOf(step, 'title'))
    if (field !== '') return field
    const marker = titleMarkerOf(step.data)
    if (marker !== undefined) return marker
  }
  return ''
}

export function postSnapshotOfRunStepsOf(steps: readonly StepLike[]): PostSnapshot {
  const draftStep = stepNamedOf(steps, '正文')
  const titleStep = stepNamedOf(steps, '标题')
  const structuredBody = textFieldOf(draftStep, '正文')
  const parsedBody = structuredBody === '' ? parsedFieldOf(draftStep, '正文') : ''
  // §9.47.1 标题只从唯一提取器取（终审 fields/明确「最终标题：」→ 正文/旧标题棒 fields 或【标题】行）。
  const title = postTitleOfRunStepsOf(steps)
  const titleFieldTitle = titleTextOf(textFieldOf(titleStep, 'title'))
  const finalStep = stepNamedOf(steps, '终审')
  const legacyTitleReview = stepNamedOf(steps, '审标题') ?? stepNamedOf(steps, '审稿')
  const reviewFieldTitle = titleTextOf(textFieldOf(finalStep, 'title'))
  const legacyReviewFieldTitle = titleTextOf(textFieldOf(legacyTitleReview, 'title'))
  const bodyFieldTitle = titleTextOf(textFieldOf(draftStep, 'title'))
  const titleFromFields = reviewFieldTitle || legacyReviewFieldTitle || titleFieldTitle || bodyFieldTitle
  if (draftStep === undefined) {
    // 没有正文步（驳回/早停）：正文空；标题只认结构化那条，不去原文里切。
    return { title, body: '', source: 'structured' }
  }
  const body = structuredBody !== '' ? structuredBody : parsedBody
  const usedLegacyBody = structuredBody === ''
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
