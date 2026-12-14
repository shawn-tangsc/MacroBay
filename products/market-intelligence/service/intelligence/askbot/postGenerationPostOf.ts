/**
 * 一单的成品（标题＋正文）取法（2026-12-14 用户「你去切你能穷举所有情况吗」）。
 *
 * 从 `postGenerationWorkflow.ts` 抽出来：那个文件贴着 500 行门禁，而这里是纯取数、不碰运行时。
 *
 * 两条规矩：
 * ```
 * ① 正文**优先取结构化 `fields.正文`**（submit_delivery 交的交付物）——写手在原文里附的
 *    「改动说明」「已交」这些交付话术就进不了稿子；
 * ② 标题仍走 `postOf` 那一处（【标题】成品行／审稿点名／候选 1）；老记录没有结构化字段时，
 *    正文回落到按结构标记切（`postBodyOfStep`）。
 * ```
 */
import { draftBodyOfStep, postOf } from '../../../contracts/postGenerationPost'

type StepLike = Readonly<{ index: number; data: string; fields?: Readonly<Record<string, unknown>> }>

export function postOfRunStepsOf(steps: readonly StepLike[]): Readonly<{ title: string; body: string }> {
  const at = (index: number): StepLike | undefined => steps.find((step) => step.index === index)
  const titleStep = at(9)
  const draftStep = at(7)
  const parsed = postOf(`${titleStep?.data ?? ''}\n${draftStep?.data ?? ''}`, at(10)?.data ?? '')
  // 正文那一步没交 → 正文就是空的（不拿标题那一步的原文当稿子）。
  if (draftStep === undefined) return { title: parsed.title, body: '' }
  const structuredBody = draftBodyOfStep({ data: draftStep.data, ...(draftStep.fields === undefined ? {} : { fields: draftStep.fields }) })
  return { title: parsed.title, body: structuredBody !== '' ? structuredBody : parsed.body }
}
