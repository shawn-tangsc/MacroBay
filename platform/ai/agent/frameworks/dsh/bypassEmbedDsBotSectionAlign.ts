/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * **侧栏分组对齐的判据**（用户 2026-12-11：每个模块一个分组，主人与小弟同组）。
 *
 * 只回答「哪几只的分组与计划不一致」——请求怎么发、失败怎么记仍在 `bypassEmbedDsBotRosterRun`。
 * 抽出来的原因：那个执行文件到了 500 行门禁（它自己的头注释就写着「到 400 行该再拆」），
 * 而这一段是纯判据、不碰网络，适合单放一处。
 *
 * 三条边界：
 *  - **不进启动快照**：分组不是能力，改它不许触发任何重置；
 *  - 只比 `section` 一项，名字/人设/头像/模型/会话都不碰；
 *  - 分组名只有一处来源（角色表里的模块显示名 → preset.name → plan.section），这里不手写。
 */

import type { DsBotRosterPlan } from './bypassEmbedDsBotRoster.ts'
import { emptySectionTargets, type SectionRow } from './bypassEmbedEmptySections.ts'

export type StaleSectionTarget = Readonly<{ id: string; botId: string; section: string; from?: string }>

export function staleSectionTargets(input: Readonly<{
  plans: readonly DsBotRosterPlan[]
  /** 这一轮要新建的（它们没有「已有 bot」，谈不上对齐）。 */
  pending: readonly DsBotRosterPlan[]
  map: Readonly<Record<string, string>>
  existing: ReadonlyArray<{ id: string; name: string; section?: string }>
}>): StaleSectionTarget[] {
  const stale: StaleSectionTarget[] = []
  for (const plan of input.plans) {
    if (plan.section === undefined) continue
    if (input.pending.includes(plan)) continue
    const botId = input.map[plan.id] ?? input.existing.find((bot) => bot.name === plan.name)?.id
    if (botId === undefined) continue
    const bot = input.existing.find((candidate) => candidate.id === botId)
    if (bot === undefined) continue
    if (bot.section === plan.section) continue
    stale.push({ id: plan.id, botId, section: plan.section, ...(bot.section === undefined ? {} : { from: bot.section }) })
  }
  return stale
}


/** 一次算出两组待办：分组对齐目标 + 空且非内置的分组（执行层不再各写一遍）。 */
export function alignmentTargets(input: Readonly<{
  plans: readonly DsBotRosterPlan[]
  pending: readonly DsBotRosterPlan[]
  map: Readonly<Record<string, string>>
  existing: ReadonlyArray<{ id: string; name: string; section?: string; sectionId?: string }>
  sections: readonly SectionRow[]
  builtinNames: readonly string[]
}>): Readonly<{ stale: StaleSectionTarget[]; empty: SectionRow[] }> {
  return {
    stale: staleSectionTargets({ plans: input.plans, pending: input.pending, map: input.map, existing: input.existing }),
    empty: emptySectionTargets({ sections: input.sections, botSectionIds: input.existing.map((bot) => bot.sectionId), builtinNames: input.builtinNames })
  }
}
