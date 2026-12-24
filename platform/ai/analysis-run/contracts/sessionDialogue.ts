/**
 * 多轮对话档位的平台侧形状（设计 §4.1.20.6 ②）。
 *
 * 平台只认这些结构，不 import 能力包：能力在自己的 `analysis/hooks.ts` 里把
 * `SessionProfile` 以对象形式交给 `dialogue.profiles`，平台据此建档位表并驱动对话。
 * 过渡期仍兼容旧的 profile id 字符串，能力线逐个改成对象即可。
 */
export type AnalysisSessionQuestionFamily = Readonly<{ zh: string; en: string }>

/** 读者面 narrative 的段键：旧四段 + 单段正文 `report`（与能力侧共享契约同字）。 */
export type AnalysisNarrativeSectionKey = 'previous' | 'judgement' | 'expectation' | 'plan' | 'report'

/** 读者顺序的已知段键；单段档只有 `report` 非空，旧档四个都在。 */
export const analysisNarrativeSectionOrder: readonly AnalysisNarrativeSectionKey[] = Object.freeze([
  'previous', 'judgement', 'expectation', 'plan', 'report'
])

/** 对话引擎交出的 narrative：按档位声明的段键动态落在键上，可带方向/置信度。 */
export type AnalysisSessionNarrative = Readonly<Record<string, string> & {
  direction?: string
  confidence?: '高' | '中' | '低'
}>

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
      key: AnalysisNarrativeSectionKey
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
