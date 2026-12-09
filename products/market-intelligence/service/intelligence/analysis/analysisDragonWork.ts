/**
 * 辰龙一次工作的结构化记录（用户 2026-12-09 批：十二生肖殿按角色设计记录结构）。
 *
 * 六段（顺序由角色配置给，不写进殿）：意外 / 结构 / 边际 / 定价 / 传导 / 失效。
 *
 * 三条口径：
 * 1. **只记录、不拦**（用户 2026-12-09「Never Gate AI Output Behind A Rule」）：段缺了就不写这一段，
 *    不改写、不判失败、不换兜底句；数字对不上出处只在记录里留 `evidenceRefs` 的空与实，正文照发。
 * 2. **缺口必须是具名闭集**：`gap.code` 只取既有那几个（no-new-reading / no-baseline /
 *    baseline-too-old / read-failed / source-disabled）；「没查」和「真没有」分开——没有缺口就是
 *    没有 `gap` 这一项，不留空数组，也不写 `gap: null` 冒充「确实没有」。
 * 3. **数字带出处**：段里出现的每个读数都带 `evidenceRefId` 与观测时刻；没有出处的就空着，
 *    由读者看见「这个数没有核对到出处」，不由代码删它。
 */
export {
  dragonGapCodes, dragonSectionKeys,
  type DragonGap, type DragonGapCode, type DragonSection, type DragonSectionKey, type DragonWork
} from '../../../contracts/marketAnalysisDragonWork'

import type { DragonGap, DragonGapCode, DragonSection, DragonSectionKey, DragonWork } from '../../../contracts/marketAnalysisDragonWork'
import { dragonGapCodes } from '../../../contracts/marketAnalysisDragonWork'

/** 这一档各段取哪一问（角色配置；不写进殿，也不写进契约的固定顺序）。 */
export const dragonSectionSources: Readonly<Partial<Record<DragonSectionKey, string>>> = Object.freeze({
  surprise: 'event',
  pricing: 'pricing',
  transmission: 'transmission',
  invalidation: 'scenarios'
})

/**
 * 从各问的答案拼出六段记录。**只取有答案的段**：缺的段不写（不是失败、不是缺口句），
 * 顺序按 `order` 过滤——这样「缺一段不影响落库」是结构上的事实，不靠兜底。
 */
export function dragonWorkOf(input: Readonly<{
  order: readonly DragonSectionKey[]
  answers: Readonly<Partial<Record<string, string>>>
  evidenceRefsByQuestion?: Readonly<Partial<Record<string, readonly string[]>>>
  gaps?: Readonly<Partial<Record<DragonSectionKey, DragonGap>>>
  surprise?: DragonWork['surprise']
  pricing?: DragonWork['pricing']
}>): DragonWork {
  const sections: DragonSection[] = []
  for (const key of input.order) {
    const question = dragonSectionSources[key]
    const text = question === undefined ? undefined : input.answers[question]?.trim()
    const gap = input.gaps?.[key]
    if (text === undefined || text === '') {
      // 没有答案：只有带具名缺口的段才写一段（读者要知道缺什么），否则这一段就不存在。
      if (gap === undefined) continue
      sections.push({ key, text: '', evidenceRefs: [], gap })
      continue
    }
    sections.push({
      key, text,
      evidenceRefs: question === undefined ? [] : input.evidenceRefsByQuestion?.[question] ?? [],
      ...(gap === undefined ? {} : { gap })
    })
  }
  return {
    order: [...input.order],
    sections,
    ...(input.surprise === undefined ? {} : { surprise: input.surprise }),
    ...(input.pricing === undefined ? {} : { pricing: input.pricing })
  }
}

/** 缺口码是否在闭集里（写入前校验形状用；非法码是内部错误，不是模型的问题）。 */
export function isDragonGapCode(value: string): value is DragonGapCode {
  return (dragonGapCodes as readonly string[]).includes(value)
}
