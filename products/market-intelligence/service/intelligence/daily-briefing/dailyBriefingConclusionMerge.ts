import { readerFacingConclusion } from '../../../contracts/dailyBriefing'
import type {
  BriefingComparison, BriefingConclusion, BriefingConclusionSynthesis, BriefingPriorConclusion
} from '../../../contracts/dailyBriefing'
import { briefingConclusionBasis } from './dailyBriefingConclusionValidation'

/**
 * 把编辑给的那一段合成结论并进这一期。
 *
 * 两件事同时收在这里，因为它们回答同一个问题「读者看到的结论从哪来」：
 * - 有本期合成：方向、摘要、前提、证伪条件、推翻条件全部换成合成给的那份；来自旧分析快照的
 *   那几项（`readerFacingConclusion` 里列的）不进读者可见的结论——一篇之内只能有一个时点。
 * - 只有译文（旧路径）：原文照旧，只补译文。
 *
 * 返回 `undefined` 表示这一期没有要替换的结论，调用点保持原样。
 */
/**
 * 「方向变没变」的**唯一判据**（2026-11-28 用户报的「由偏空转为偏空」）：
 *
 * - 两侧都有方向、且不相等 → 变了；
 * - 相等 → 没变；
 * - 任一侧没有方向（上一版没结论）→ **不算变**：说「由 X 转为 Y」时 X 无从谈起，
 *   界面会退化成「由偏空转为偏空」这种同义反复。
 *
 * 模型自己写的那句「方向由…转为…」（`synthesis.regimeChange`）不参与这个判断，也不许印出来。
 */
export function directionChangeOf(
  previousDirection: string | undefined,
  direction: string | undefined
): Readonly<{ directionChanged: boolean }> {
  if (previousDirection === undefined || direction === undefined) return Object.freeze({ directionChanged: false })
  return Object.freeze({ directionChanged: previousDirection !== direction })
}

/**
 * 编辑合并之后那张 comparison：方向变化按**合成之后**的方向重算。
 *
 * 构建期那张 comparison 比的是分析快照的方向，编辑随后把方向换成合成给的——不重算就会印出
 * 「由偏空转为偏空」（2026-11-28 的真实缺陷）。和 `directionChangeOf` 同住一个模块，因为它是
 * 同一个判据的第二次使用，不是第二套规则。
 */
export function comparisonAfterMerge(
  comparison: BriefingComparison | undefined,
  direction: string | undefined
): BriefingComparison | undefined {
  if (comparison === undefined) return undefined
  return Object.freeze({
    ...comparison,
    directionChanged: directionChangeOf(comparison.previousDirection, direction).directionChanged
  })
}

export function mergeEditorialConclusion(input: Readonly<{
  conclusion?: BriefingConclusion
  synthesis?: BriefingConclusionSynthesis
  translation?: string
  priorConclusions: readonly BriefingPriorConclusion[]
}>): BriefingConclusion | undefined {
  const { conclusion, synthesis, translation, priorConclusions } = input
  if (synthesis && conclusion && priorConclusions.length > 0) {
    const merged: BriefingConclusion = {
      ...conclusion,
      direction: synthesis.direction,
      summary: synthesis.summary,
      // 本次判断的前提与证伪条件必须属于这一次：旧结论的 conditions / invalidations /
      // counterEvidence 是另一次判断、另一个期限的，换成合成自己的（或没有前瞻时干脆不给，
      // 而不是照旧显示）。
      ...briefingConclusionBasis(synthesis),
      synthesis: 'agent' as const,
      synthesizedFrom: Object.freeze(priorConclusions.map((prior) => prior.id)),
      // 读者看到的「推翻条件」就是合成的这一句；数与事件已由 `validateConclusionSynthesis`
      // 对本期的数值白名单验过，指不到的数写不出来。
      refutation: synthesis.whatWouldChange,
      synthesisDetail: Object.freeze({
        ...synthesis,
        // 模型自己写的「方向由 X 转为 Y」**一律不收**（2026-11-28：页头印「由偏空转为偏空」、
        // 结论又印「方向由区间转为偏空」）。它做的是同一件事的第二处说法；方向变没变只由结构化
        // `comparison` 说（判据 `directionChangeOf`）。字段留着是为了旧文档可读，新的一律空串。
        regimeChange: '',
        conditions: Object.freeze([...synthesis.conditions]),
        counterEvidence: Object.freeze([...synthesis.counterEvidence]),
        watch: Object.freeze([...synthesis.watch]),
        confirmed: Object.freeze([...synthesis.confirmed]),
        refuted: Object.freeze([...synthesis.refuted]),
        evidenceRefs: Object.freeze([...synthesis.evidenceRefs])
      })
    }
    return Object.freeze(readerFacingConclusion(merged))
  }
  if (translation && conclusion) {
    return Object.freeze({ ...conclusion, translation }) as BriefingConclusion
  }
  return undefined
}
