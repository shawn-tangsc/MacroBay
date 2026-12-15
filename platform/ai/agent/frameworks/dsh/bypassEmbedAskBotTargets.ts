/**
 * 目标解析：名字 → 角色表 → 花名册映射 → 当前 botId（2026-12-10 两级，抽出成模块）。
 *
 * 为什么要两级：重置会把 bot 删掉重建（改名为「<名字> · 时刻」+ 新建纯名那只），
 * 映射里可能还指着已经不存在的旧 id——那时报 bot-not-found，模型就说成「找不到对话」。
 * 所以映射命不中（或指向的 id 已不存在）时，按**角色全名精确匹配**现有 bot 再找一次；
 * 匹配上就回写映射并记 `ask-bot-target-remapped`。**不做模糊匹配**：带「 · 时刻」的副本按 history-copy 拒。
 */

import { sameNameCandidates } from './bypassEmbedAskBotCandidates.ts'

export type AskBotRole = Readonly<{ roleId: string; name: string; enabled?: boolean }>

export type AskBotTargetResolution =
  /** `remappedFrom`：映射里的旧 id 已经不存在，按**角色全名精确匹配**换到了这只（要回写映射）。 */
  | { ok: true; roleId: string; botId: string; name: string; remappedFrom?: string }
  | { ok: false; code: 'bot-not-found' | 'bot-disabled' | 'history-copy' }

/** 目标解析：名字 → 角色表 → 花名册映射 → 当前 botId（不拿显示名去比 bot 列表）。 */
export function resolveAskBotTarget(input: {
  botName: string
  roles: readonly AskBotRole[]
  rosterMap: Readonly<Record<string, string>>
  botExists: (botId: string) => boolean
  /** 花名册里**现在活着的** bot：映射指向的 id 不存在时，按角色全名精确回查。 */
  bots?: readonly Readonly<{ id: string; name: string }>[]
}): AskBotTargetResolution {
  const requested = input.botName.trim()
  if (requested === '') return { ok: false, code: 'bot-not-found' }
  const role = input.roles.find((candidate) => candidate.name === requested)
  if (role === undefined) {
    const copyOf = input.roles.find((candidate) => requested.startsWith(`${candidate.name} · `))
    return { ok: false, code: copyOf === undefined ? 'bot-not-found' : 'history-copy' }
  }
  if (role.enabled === false) return { ok: false, code: 'bot-disabled' }
  const mapped = input.rosterMap[role.roleId]
  if (mapped !== undefined && mapped !== '' && input.botExists(mapped)) {
    return { ok: true, roleId: role.roleId, botId: mapped, name: role.name }
  }
  /**
   * 二级解析（2026-12-10 真机：重置把 bot 删掉重建后，映射指向的旧 id 已不存在 → bot-not-found，
   * 模型把它说成「找不到对话」）。按**角色全名精确匹配**现有 bot；匹配上就用它，并告诉调用方回写映射。
   * 不做模糊匹配：带「 · 时刻」的副本在上面已经按 history-copy 拒掉了，不会走到这里。
   */
  const live = input.bots?.find((bot) => bot.name === role.name)
  if (live !== undefined) {
    return {
      ok: true,
      roleId: role.roleId,
      botId: live.id,
      name: role.name,
      ...(mapped === undefined || mapped === '' ? {} : { remappedFrom: mapped })
    }
  }
  return { ok: false, code: 'bot-not-found' }
}

