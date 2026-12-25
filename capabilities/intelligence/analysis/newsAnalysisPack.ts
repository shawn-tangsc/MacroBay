import type { NewsSingleShotPromptInput } from './newsInterpretationRounds'

/**
 * 新闻 #84 原文包（#88 阶段一）：纯内存视图，只在单次 news run 内组装一次。
 * 内容全部来自调用前已经组装好的题面输入与既有读口结果；本模块不抓取、不读写库、不新增字段。
 */
export type NewsAnalysisPack = Readonly<NewsSingleShotPromptInput & {
  /** 本次 run 的身份（仅诊断/题面来源说明，不进模型输出契约）。 */
  runId?: string
  sourceUrl?: string
  sourceLabel?: string
}>

export type NewsAnalysisPackInput = Readonly<NewsSingleShotPromptInput & {
  runId?: string
  sourceUrl?: string
  sourceLabel?: string
}>

/** 从既有输入组装一份包；字段原样保留，不补默认值、不改写。 */
export function newsAnalysisPackOf(input: NewsAnalysisPackInput): NewsAnalysisPack {
  return Object.freeze({
    ...input,
    ...(input.bodyMissing === true ? { bodyMissing: true } : {})
  })
}

/** 给 `newsSingleShotMessages` 的纯视图（去掉内部身份字段，字段集与既有 prompt input 一致）。 */
export function newsAnalysisPackToPromptInput(pack: NewsAnalysisPack): NewsSingleShotPromptInput {
  const {
    runId: _runId,
    sourceUrl: _sourceUrl,
    sourceLabel: _sourceLabel,
    ...promptInput
  } = pack
  return promptInput
}
