/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * **旧名认领改名**（用户 2026-12-11：改显示名后不许留孤儿）：
 * 角色表里给了 `previousNames`，启动时先按旧名找已建 bot → 找到就改名（id/会话/历史不动）→
 * 找不到才按新名建。这里只算「要改哪几只」，请求与失败分类在 `bypassEmbedDsBotRosterRun`。
 *
 * 抽出来的原因：执行层又到 500 行门禁；这一段是纯判据、不碰网络。
 *
 * 边界：
 *  - 一次一只、幂等：改完名字后旧名不再命中，下一轮自然 0 条；
 *  - 找到两只（同一角色存在两个旧名）时留第一只，其余只报告不删——由用户决定；
 *  - 只比显示名，不碰 id、人设、头像、分组。
 */

import type { DsBotRosterPlan } from './bypassEmbedDsBotRoster.ts'

export type DeputyRenameTarget = Readonly<{
  plan: DsBotRosterPlan
  botId: string
  from: string
  duplicates: readonly Readonly<{ id: string; name: string }>[]
}>

export function deputyRenameTargets(input: Readonly<{
  pending: readonly DsBotRosterPlan[]
  existing: ReadonlyArray<{ id: string; name: string }>
}>): DeputyRenameTarget[] {
  const targets: DeputyRenameTarget[] = []
  for (const plan of input.pending) {
    const previous = plan.previousNames ?? []
    if (previous.length === 0) continue
    const matches: Array<{ id: string; name: string }> = []
    for (const name of previous) {
      const bot = input.existing.find((candidate) => candidate.name === name)
      if (bot !== undefined && !matches.some((known) => known.id === bot.id)) matches.push({ id: bot.id, name })
    }
    if (matches.length === 0) continue
    const [chosen, ...rest] = matches
    targets.push({ plan, botId: chosen!.id, from: chosen!.name, duplicates: rest })
  }
  return targets
}
