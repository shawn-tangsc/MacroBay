import type {
  BriefingComparison, BriefingConclusion, BriefingConclusionSynthesis, BriefingPriorConclusion, DailyBriefingDocument
} from '../../../contracts/dailyBriefing'
import { directionChangeOf, mergeEditorialConclusion } from './dailyBriefingConclusionMerge'

/**
 * 收口「方向变没变」这件事（2026-11-28 用户报的「由偏空转为偏空」）。
 *
 * 两条规矩都写在这一处，因为它们回答同一个问题「读者看到的『变了没有』从哪来」：
 *
 * 1. **按合成之后的方向重算**。构建期那张 comparison 比的是分析快照的方向，编辑随后把方向换成
 *    合成给的；不重算就会拿「分析那份的起点」配「合成那份的终点」，两个都叫偏空却印成「转为」。
 * 2. **模型写的 `regimeChange` 一律清空**。页头已经有「由 X 转为 Y」，模型再写一遍就是同一件事
 *    两处各说一遍——那正是这次的真实现象。没变时清成空串，界面按空值不显示「判断有变」。
 */
export function settleDirectionChange(input: Readonly<{
  comparison: BriefingComparison | undefined
  conclusion: BriefingConclusion | undefined
  merged: BriefingConclusion | undefined
}>): Readonly<{ comparison: BriefingComparison | undefined; conclusion: BriefingConclusion | undefined }> {
  const finalDirection = input.merged?.direction ?? input.conclusion?.direction
  const comparison = input.comparison === undefined
    ? undefined
    : Object.freeze({
        ...input.comparison,
        directionChanged: directionChangeOf(input.comparison.previousDirection, finalDirection).directionChanged
      })
  const conclusion = input.merged === undefined || input.merged.synthesisDetail === undefined
    ? input.merged
    : Object.freeze({
        ...input.merged,
        synthesisDetail: Object.freeze({ ...input.merged.synthesisDetail, regimeChange: '' })
      })
  return Object.freeze({ comparison, conclusion })
}

/**
 * 编辑那一段落地之后要改的三格：结论、comparison、下一步重点。
 *
 * 收成一个函数是因为它们共用同一个「合成之后的方向」：结论换了方向，comparison 必须跟着重算，
 * 分两处写就会出现「页头一个方向、结论另一个方向」。
 */
export function settleEditorialMerged(input: Readonly<{
  document: DailyBriefingDocument
  synthesis?: BriefingConclusionSynthesis
  translation?: string
  priorConclusions: readonly BriefingPriorConclusion[]
}>): Readonly<{ comparison: BriefingComparison | undefined; conclusion: BriefingConclusion | undefined }> {
  const merged = mergeEditorialConclusion({
    ...(input.document.conclusion ? { conclusion: input.document.conclusion } : {}),
    ...(input.synthesis === undefined ? {} : { synthesis: input.synthesis }),
    ...(input.translation === undefined ? {} : { translation: input.translation }),
    priorConclusions: input.priorConclusions
  })
  return settleDirectionChange({
    comparison: input.document.comparison ?? undefined,
    conclusion: input.document.conclusion ?? undefined,
    merged
  })
}
