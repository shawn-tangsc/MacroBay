import { roleKeyOfDshBotId } from '@platform/ai/agent/capabilities/runtime'

/**
 * 一条推送是哪个角色发的。
 *
 * 平台只保留「能确定才给，不确定就省略」的选择顺序与花名册反查；模块到角色的归属表、
 * 角色花名册由能力/产品注入。
 */
export type SourceAgentResolvers = Readonly<{
  /** 花名册反查 bot 的角色键；缺省用平台 DSH 花名册。 */
  resolveRoleKey?: (botId: string) => string | undefined
  /** 模块 id 到角色键的映射；能力没声明就返回 undefined，不猜。 */
  resolveModuleAgent?: (moduleId: string) => string | undefined
}>

export function sourceAgentIdOfBot(
  botId: string | null | undefined,
  resolveRoleKey: (botId: string) => string | undefined = roleKeyOfDshBotId
): string | undefined {
  if (typeof botId !== 'string' || botId === '') return undefined
  const roleKey = resolveRoleKey(botId)
  return roleKey === undefined || roleKey === '' ? undefined : roleKey
}

export function sourceAgentIdOfModule(
  moduleId: string | null | undefined,
  resolveModuleAgent: (moduleId: string) => string | undefined
): string | undefined {
  if (typeof moduleId !== 'string' || moduleId === '') return undefined
  return resolveModuleAgent(moduleId)
}

export function sourceAgentIdOfRun(
  run: Readonly<{ authorBotId?: string | null; moduleId?: string | null }>,
  resolvers: SourceAgentResolvers = {}
): string | undefined {
  const byBot = sourceAgentIdOfBot(run.authorBotId, resolvers.resolveRoleKey)
  if (byBot !== undefined) return byBot
  if (typeof run.moduleId !== 'string' || run.moduleId === '') return undefined
  return resolvers.resolveModuleAgent?.(run.moduleId)
}
