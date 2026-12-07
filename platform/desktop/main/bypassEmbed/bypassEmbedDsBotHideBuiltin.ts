/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 内置角色**只隐藏、不删除**（用户 2026-12-07）。
 *
 * ## 为什么不是删
 *
 * 删 bot 会连它在 DSH 里的会话历史一起没；而且这几个角色还在花名册名单里，删了下次启动会按名单
 * 重建（重建出来的是新会话，历史不回来）。隐藏只影响侧栏可见性：历史还在、身份还在
 * （舆情推送的 sourceAgentId 仍能对上）。
 *
 * ## 端点
 *
 * `POST /api/bot { endpoint:'set-flags', payload:{ id, hidden:true } }`
 * → `channel.js:990` → `roster.js:842 setFlags(id,{pinned,hidden,sectionId})`。
 * main bot 会把 hidden 删掉——这三个不是 main，不受影响。
 *
 * ## 从 Run 文件拆出来的原因
 *
 * `bypassEmbedDsBotRosterRun.ts` 到 500 行门禁上限了；这段是一个独立职责（隐藏一轮），
 * 拆出来比压注释合适。
 */

import type { DsBotRosterPlan, RosterFailureKind } from './bypassEmbedDsBotRoster'
import { BUILTIN_HIDDEN_PLAN_IDS } from './bypassEmbedDsBotRoster'

export type HideBuiltinInput = {
  plans: readonly DsBotRosterPlan[]
  bots: readonly { id: string; name: string; hidden?: boolean }[]
  post: (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>
  log?: (event: string, fields?: Record<string, unknown>) => void
  addPartial?: (entry: { id: string; kind: RosterFailureKind; detail: string }) => void
}

/** 哪些内置角色还需要隐藏（已隐藏 / 找不到 bot 的不算）。 */
export function builtinRoleIdsNeedingHide(input: Pick<HideBuiltinInput, 'plans' | 'bots'>): string[] {
  return BUILTIN_HIDDEN_PLAN_IDS.filter((planId) => {
    const plan = input.plans.find((candidate) => candidate.id === planId)
    if (plan === undefined) return false
    const bot = input.bots.find((candidate) => candidate.name === plan.name)
    return bot !== undefined && bot.hidden !== true
  })
}

export async function hideBuiltinRoles(input: HideBuiltinInput): Promise<void> {
  for (const planId of BUILTIN_HIDDEN_PLAN_IDS) {
    const plan = input.plans.find((candidate) => candidate.id === planId)
    if (plan === undefined) continue
    const bot = input.bots.find((candidate) => candidate.name === plan.name)
    if (bot === undefined) {
      // 用户真删掉了（或不在名单里）：跳过，不报错。
      input.log?.('bypass.roster.builtin-hidden-skipping', { id: planId, reason: 'bot-missing' })
      continue
    }
    if (bot.hidden === true) {
      input.log?.('bypass.roster.builtin-hidden-skipping', { id: planId, reason: 'already-hidden' })
      continue
    }
    const response = await input.post('set-flags', { id: bot.id, hidden: true })
    const fail = (stage: string, detail: string): void => {
      input.addPartial?.({ id: planId, kind: 'create-failed', detail: `hide: ${detail}` })
      input.log?.('bypass.roster.builtin-hidden-failed', { id: planId, stage, message: detail })
    }
    if (response === null) {
      fail('request', 'no response')
    } else if (response.status !== 200) {
      const text = await response.text().catch(() => '')
      fail('status', `${response.status} ${text.slice(0, 300)}`.trim())
    } else {
      const body = (await response.json().catch(() => ({}))) as { ok?: unknown; error?: { message?: unknown } }
      if (body.ok !== true) fail('refused', typeof body.error?.message === 'string' ? body.error.message : 'set-flags refused')
      else input.log?.('bypass.roster.builtin-hidden', { id: planId })
    }
  }
}
