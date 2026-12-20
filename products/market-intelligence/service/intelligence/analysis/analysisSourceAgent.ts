import {
  sourceAgentIdOfBot as platformSourceAgentIdOfBot,
  sourceAgentIdOfModule as platformSourceAgentIdOfModule,
  sourceAgentIdOfRun as platformSourceAgentIdOfRun
} from '@platform/ai/analysis-run/run/sourceAgent'
import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'
import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { MODULE_ZODIAC } from '@products/market-intelligence/service/intelligence/analysis/analysisDshRoles'

/**
 * 一条推送**是哪个角色发的**——手机上「回复这条推送」要靠它把问题落到那个角色身上。
 *
 * 选择顺序在平台 `run/sourceAgent`；这里只注入产品角色表与模块归属表。
 */
function moduleAgentIdOf(moduleId: string): string | undefined {
  // 先查**显式归属表**（`MODULE_ZODIAC`）：像 `macro-calendar` 这种已经移交给丑牛的模块，角色键与
  // 模块 id 不同名，只靠同名推断会落回旧作者。表里没有的再按同名取。
  const declared = MODULE_ZODIAC[moduleId]
  if (declared !== undefined) return agentRoles.find((role) => role.zodiacKey === declared)?.agentId
  return agentRoles.find((role) => role.zodiacKey === moduleId)?.agentId
}

export function sourceAgentIdOfModule(
  moduleId: ModuleSignalModuleId | string | null | undefined
): string | undefined {
  return platformSourceAgentIdOfModule(moduleId, moduleAgentIdOf)
}

/** 花名册反查的角色键；读不到（无 bot、花名册没这一条）就是 `undefined`，不猜。 */
export function sourceAgentIdOfBot(
  botId: string | null | undefined,
  resolveRoleKey?: (botId: string) => string | undefined
): string | undefined {
  return platformSourceAgentIdOfBot(botId, resolveRoleKey)
}

/**
 * 一条分析运行是哪个角色发的：先认「谁写的」，再退到「哪个模块触发的」。
 */
export function sourceAgentIdOfRun(
  run: Readonly<{ authorBotId?: string | null; moduleId?: ModuleSignalModuleId | null }>,
  resolveRoleKey?: (botId: string) => string | undefined
): string | undefined {
  return platformSourceAgentIdOfRun(run, {
    resolveModuleAgent: moduleAgentIdOf,
    ...(resolveRoleKey === undefined ? {} : { resolveRoleKey })
  })
}
