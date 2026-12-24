/**
 * 多轮对话档位的平台侧形状（设计 §4.1.20.6 ②）。
 *
 * 平台只认这些结构，不 import 能力包：能力在自己的 `analysis/hooks.ts` 里把
 * `SessionProfile` 以对象形式交给 `dialogue.profiles`，平台据此建档位表并驱动对话。
 * 过渡期仍兼容旧的 profile id 字符串，能力线逐个改成对象即可。
 */
export type AnalysisSessionQuestionFamily = Readonly<{ zh: string; en: string }>

export type AnalysisSessionQuestionSpec = Readonly<{
  id: string
  zh: string
  en: string
  shape: 'prose' | 'prose-plus-two-lines' | 'chip-line'
  fatal: boolean
  metrics: readonly string[]
  recentEvents?: boolean
  subjects?: readonly string[]
  family?: AnalysisSessionQuestionFamily
  /** 这一问自己的输出约定；给了就替代平台按 shape 的通用约定（空串＝不追加）。 */
  outputContract?: string
}>

export type AnalysisSessionProfile = Readonly<{
  id: string
  dragonSectionOrder?: readonly string[]
  questions: readonly AnalysisSessionQuestionSpec[]
  narrative: Readonly<{
    labels: string
    sections: readonly Readonly<{
      key: 'previous' | 'judgement' | 'expectation' | 'plan'
      from: readonly string[]
    }>[]
  }>
  /** 本档没有动作问 / 方向问时不声明；缺席＝不解析、不产 sessionPlan / direction。 */
  planQuestionId?: string
  chipQuestionId?: string
  summaryFrom?: string
  triggerBrief?: boolean
  triggerBriefQuestionIds?: readonly string[]
  quiet?: boolean
}>

export type AnalysisDialogueProfileDeclaration = string | AnalysisSessionProfile

export type AnalysisDialogueProfileMapping = Readonly<{
  prefix?: string
  zodKey?: string
}>
