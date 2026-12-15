/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 「清单 vs 花名册」差在哪：**只算，不写**（用户 2026-12-10：启动不许再自动重建，改成手动应用）。
 *
 * ## 为什么要单独一个纯函数
 *
 * 「启动时该不该写」这个判断必须能被用例直接钉住：界面上那行「角色清单待应用 N 项」和启动时的
 * 「零请求」读的是同一份结果。如果两处各算一次，就会出现「界面说待应用 1 项、启动却自己建好了」，
 * 或者反过来「启动写完了、界面还提示要应用」。
 *
 * ## 判据来源（不改既有语义，只复用）
 *
 * - 缺角色：清单里有、花名册里按 bot id 或名字都找不到；
 * - 指令过期：两边 trim 后不相等（与 roster 同步指令的判据逐字一致）；
 * - 头像待补：复用 `decideAvatarUpgrade`，用户改过的一律不算待办；
 * - 退役残留：`RETIRED_ROSTER_ROLES` 里还有同名或映射命中的 bot；
 * - 祖师爷缺失/指令过期/权限不对。
 *
 * 名字是给界面看的，id 只用于内部比对（界面上不许出现 id，见 UI 规范）。
 */

import { decideAvatarUpgrade } from './bypassEmbedDsBotAvatars.ts'
import type { DsBotRosterPlan } from './bypassEmbedDsBotRoster.ts'
import { RETIRED_ROSTER_ROLES } from './bypassEmbedDsBotRetiredRoles.ts'

export type RosterPendingKind = 'create' | 'instructions' | 'avatar' | 'retire' | 'channel-bot'

export type RosterPendingItem = {
  kind: RosterPendingKind
  /** 角色 id：**只给内部比对与日志**，界面只许显示 `name`。 */
  roleId: string
  /** 读者可见的角色名。 */
  name: string
}

export type RosterInspectInput = {
  plans: readonly DsBotRosterPlan[]
  bots: readonly { id: string; name: string; instructions?: string; avatarImage?: string; avatarShape?: string }[]
  rosterMap: Readonly<Record<string, string>>
  /** 祖师爷那一项（建在 plans 之外，是独立待办——缺了不会因为「其它都齐了」被吃掉）。 */
  channelBot?: { name: string; instructions: string; permission?: string }
}

const INSTRUCTIONS_MISSING = ''

export function inspectRosterPending(input: RosterInspectInput): RosterPendingItem[] {
  const items: RosterPendingItem[] = []
  const findBot = (plan: DsBotRosterPlan): (typeof input.bots)[number] | undefined => {
    const knownId = input.rosterMap[plan.id]
    return input.bots.find((bot) => bot.id === knownId) ?? input.bots.find((bot) => bot.name === plan.name)
  }

  for (const plan of input.plans) {
    const bot = findBot(plan)
    if (bot === undefined) {
      items.push({ kind: 'create', roleId: plan.id, name: plan.name })
      continue
    }
    if ((bot.instructions ?? INSTRUCTIONS_MISSING).trim() !== plan.instructions.trim()) {
      items.push({ kind: 'instructions', roleId: plan.id, name: plan.name })
    }
    const avatar = decideAvatarUpgrade({
      plan,
      bots: input.bots,
      rosterMap: input.rosterMap
    })
    if (avatar.action === 'update') items.push({ kind: 'avatar', roleId: plan.id, name: plan.name })
  }

  for (const role of RETIRED_ROSTER_ROLES) {
    const mapped = input.rosterMap[role.id]
    const present = input.bots.some((bot) => bot.id === mapped || bot.name === role.name)
    if (present) items.push({ kind: 'retire', roleId: role.id, name: role.name })
  }

  const channel = input.channelBot
  if (channel !== undefined) {
    const bot = input.bots.find((candidate) => candidate.name === channel.name)
    if (bot === undefined) {
      items.push({ kind: 'channel-bot', roleId: 'channel-bot', name: channel.name })
    } else if ((bot.instructions ?? INSTRUCTIONS_MISSING).trim() !== channel.instructions.trim()
      || channel.permission !== undefined && (bot as { permission?: string }).permission !== channel.permission) {
      items.push({ kind: 'channel-bot', roleId: 'channel-bot', name: channel.name })
    }
  }

  return items
}

/**
 * 「花名册还是空的」= 首次安装，允许自动建一次；不是首次就**一个请求都不发**。
 *
 * 判据不看 bot 总数：ds-bot 自己会建主 Bot 与自检 Bot，那两只不算我们的花名册。
 */
export function isRosterEmpty(input: RosterInspectInput): boolean {
  if (Object.keys(input.rosterMap).length > 0) return false
  return !input.plans.some((plan) => input.bots.some((bot) => bot.name === plan.name))
}
