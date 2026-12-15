import { roleKeyOfDshBotId } from '@platform/ai/agent/frameworks/dsh/dshProcessAccess'

import { agentRoles } from '../../../contracts/agentRoles'
import type { ModuleSignalModuleId } from '../../../contracts/moduleSignal'
import { MODULE_ZODIAC } from '../../../contracts/analysisDshRoles'

/**
 * 一条推送**是哪个角色发的**——手机上「回复这条推送」要靠它把问题落到那个角色身上。
 *
 * 平台契约里是可选字段 `sourceAgentId`（通道线 `522e95da6` 落）：不传就不记、也不报错，
 * 所以这里的规则是**能确定才传**，不确定就省略——绝不编一个名字顶上。
 *
 * 两个来源，按证据强弱取：
 *
 * 1. **谁写的这次运行**：`AnalysisRun.authorBotId` 是 DSH 那只 bot 的真实 id（`session-…`），
 *    用花名册反查它的角色键（`roleKeyOfDshBotId`）。这是唯一「就是它」的证据。
 * 2. **模块归属**：产品侧自动跑出来的运行没有 bot（`authorBotId === null`），但运行会记
 *    `moduleId`（`fear-greed` / `news-sentiment` / `capital` …）。角色表里每个角色的
 *    `zodiacKey` 与模块 id 同名，于是「恐惧贪婪那条信号由谁发」= 寅虎。**只按同名取**：
 *    角色表里没有这个键就返回 `undefined`，不按「看起来差不多」硬配。
 *
 * 角色键永远取自 `agentRoles`（产品清单那一份），这里不出现任何中文名、不写死 id 字面量。
 */
export function sourceAgentIdOfModule(
  moduleId: ModuleSignalModuleId | string | null | undefined
): string | undefined {
  if (typeof moduleId !== 'string' || moduleId === '') return undefined
  // 先查**显式归属表**（`MODULE_ZODIAC`）：像 `macro-calendar` 这种已经移交给丑牛的模块，角色键与
  // 模块 id 不同名，只靠同名推断会落回旧作者。表里没有的再按同名取。
  const declared = MODULE_ZODIAC[moduleId]
  if (declared !== undefined) return agentRoles.find((role) => role.zodiacKey === declared)?.agentId
  return agentRoles.find((role) => role.zodiacKey === moduleId)?.agentId
}

/** 花名册反查的角色键；读不到（无 bot、花名册没这一条）就是 `undefined`，不猜。 */
export function sourceAgentIdOfBot(
  botId: string | null | undefined,
  resolveRoleKey: (botId: string) => string | undefined = roleKeyOfDshBotId
): string | undefined {
  if (typeof botId !== 'string' || botId === '') return undefined
  const roleKey = resolveRoleKey(botId)
  return roleKey === undefined || roleKey === '' ? undefined : roleKey
}

/**
 * 一条分析运行是哪个角色发的：先认「谁写的」，再退到「哪个模块触发的」。
 *
 * 两样都没有（读者手动重跑、盘口刷新这类产品侧动作）就是 `undefined`——那种推送的回复
 * 落到哪个角色，需要产品给一条口径（见提交说明），这里不替它决定。
 */
export function sourceAgentIdOfRun(
  run: Readonly<{ authorBotId?: string | null; moduleId?: ModuleSignalModuleId | null }>,
  resolveRoleKey?: (botId: string) => string | undefined
): string | undefined {
  const byBot = sourceAgentIdOfBot(run.authorBotId, resolveRoleKey)
  if (byBot !== undefined) return byBot
  return sourceAgentIdOfModule(run.moduleId)
}
