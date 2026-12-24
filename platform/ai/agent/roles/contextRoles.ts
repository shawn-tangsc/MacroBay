import { CHANNEL_BOT_NAME, CHIEF_NAME } from './platformRoleNames'

/**
 * 不参与「任务前换干净 part」的固定角色（用户 2026-12-25 定）：
 * 祖师爷（`channel-bot`）和小道童（`chief`）本来就是服务用户的，需要连续上下文；
 * 用户原话：「小道童和祖师爷，就让他们自然的超过阈值换段就好了」。
 * 因此按**角色身份**排除强制换段，交给 DSH 自带阈值（`dshDsBot.ts` 的 `checkRatio: 0.5`）
 * 自然换段，不让调用方自己传开关；撤掉此豁免会直接违背用户这条口径。
 */
export const CONTEXT_PRESERVING_ROLE_IDS = ['chief', 'channel-bot'] as const

export function isContextPreservingRoleId(roleId: string | undefined): boolean {
  return roleId === 'chief' || roleId === 'channel-bot'
}

/** 只有名字、拿不到 roleId 的入口（频道应答、叫醒、兜底补投）按固定显示名识别这两只。 */
export function isContextPreservingBotName(name: string | undefined): boolean {
  return name === CHIEF_NAME || name === CHANNEL_BOT_NAME
}

export function isContextPreservingIdentity(input: Readonly<{ roleId?: string; botName?: string }>): boolean {
  return isContextPreservingRoleId(input.roleId) || isContextPreservingBotName(input.botName)
}
