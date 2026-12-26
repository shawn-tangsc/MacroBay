import type { CapabilityAnalysisRoleProjectionEntry } from '../contracts/analysisRoleProjection'

/**
 * 分析运行该交给哪个 DSH 生肖 bot 写（从产品 `analysis/analysisDshRoles` 迁入平台机制）。
 *
 * 角色表与能力角色/触发投影由装配注入；平台只按能力声明解析，不认识任何具体角色或模块。
 * 认不出来就返回 undefined——调用方据此落具名原因，不许拿「默认那个 bot」顶上。
 *
 * 保留的旧规则：一个能力的全部精确触发键都落在自己 `signal.<moduleId>.` 命名空间里时，
 * 该能力只认这些精确键，不从 moduleId 做泛化信号前缀推断（宏观研究 `ust-rates` 的旧规则）。
 */
export type AnalysisAuthorRole = Readonly<{ zodiacKey: string; agentId: string; skillIds?: readonly string[] }>

export type AnalysisRoleCatalogEntry = Readonly<{
  zodiacKey: string
  agentId: string
  skillIds: readonly string[]
}>

export type AnalysisRoleResolverInput = Readonly<{
  roles: readonly AnalysisRoleCatalogEntry[]
  projection: readonly CapabilityAnalysisRoleProjectionEntry[]
  /**
   * 这些 moduleId 在解析带 moduleId 的触发时优先于 `signal.<moduleId>.*` 泛化前缀
   * （原产品对日历发布的旧规则）；由装配按领域清单注入。
   */
  moduleBeforeSignal?: readonly string[]
}>

export type AnalysisRoleResolver = Readonly<{
  /** 已切到生肖 bot 的档位（按角色表生肖序）。 */
  authorZodiacKeys: readonly string[]
  /** 模块 id → 写着落款的生肖。 */
  moduleZodiac: Readonly<Record<string, string>>
  roleForZodiacKey: (zodiacKey: string) => AnalysisAuthorRole | undefined
  roleForTrigger: (triggerKey: string | undefined, moduleId?: string | null) => AnalysisAuthorRole | undefined
}>

export function createAnalysisRoleResolver(input: AnalysisRoleResolverInput): AnalysisRoleResolver {
  const { roles, projection } = input
  const moduleBeforeSignal = new Set(input.moduleBeforeSignal ?? [])
  const projectRoleKey = (entry: CapabilityAnalysisRoleProjectionEntry): string | undefined =>
    entry.agentRole?.roleKey

  const moduleRoleKeys = new Map<string, string>()
  const signalModuleRoleKeys = new Map<string, string>()
  const selfExactModuleRoleKeys = new Map<string, string>()
  const exactTriggerRoleKeys = new Map<string, string>()
  const allRoleKeys: string[] = []
  let scheduledOpenRoleKey: string | undefined

  for (const entry of projection) {
    const roleKey = projectRoleKey(entry)
    if (roleKey === undefined || roleKey === '') continue
    if (!allRoleKeys.includes(roleKey)) allRoleKeys.push(roleKey)
    const triggerKeys = entry.triggerKeys ?? []
    const exactKeys = triggerKeys
      .filter(declaration => !declaration.prefix.endsWith('.'))
      .map(declaration => declaration.prefix)
    // 不带模块身份的精确触发键（如 schedule.daily.open / market-open.intraday-review）
    // 也必须在精确表里：否则按 moduleId 映射不进去，作者会在起跑时被判 author-not-registered。
    const moduleNeutralExactKeys = triggerKeys
      .filter(declaration => !declaration.prefix.endsWith('.')
        && (declaration.moduleId === null || declaration.moduleId === undefined))
      .map(declaration => declaration.prefix)
    const moduleIds = [...new Set(triggerKeys.flatMap(declaration =>
      typeof declaration.moduleId === 'string' ? [declaration.moduleId] : []))]
    const selfExact = exactKeys.some(key => moduleIds.some(moduleId => key.startsWith(`signal.${moduleId}.`)))
    for (const moduleId of moduleIds) {
      moduleRoleKeys.set(moduleId, roleKey)
      if (selfExact) selfExactModuleRoleKeys.set(moduleId, roleKey)
      else signalModuleRoleKeys.set(moduleId, roleKey)
    }
    if (selfExact) {
      for (const key of exactKeys) exactTriggerRoleKeys.set(key, roleKey)
    }
    for (const key of moduleNeutralExactKeys) exactTriggerRoleKeys.set(key, roleKey)
    for (const key of exactKeys) {
      if (key.startsWith('schedule.') && key.endsWith('.open')) scheduledOpenRoleKey = roleKey
    }
  }

  const roleOrder = new Map(roles.map((role, index) => [role.zodiacKey, index]))
  const authorZodiacKeys = Object.freeze(
    [...allRoleKeys].sort((left, right) =>
      (roleOrder.get(left) ?? 10_000) - (roleOrder.get(right) ?? 10_000) || left.localeCompare(right))
  )
  const roleByZodiacKey = new Map(roles.map((role) => [role.zodiacKey, role]))

  const roleOf = (zodiacKey: string): AnalysisAuthorRole | undefined => {
    const role = roleByZodiacKey.get(zodiacKey)
    if (role === undefined) return undefined
    return {
      zodiacKey: role.zodiacKey,
      agentId: role.agentId,
      ...(role.skillIds.length === 0 ? {} : { skillIds: [...role.skillIds] })
    }
  }

  const roleForTrigger = (
    triggerKey: string | undefined,
    moduleId?: string | null
  ): AnalysisAuthorRole | undefined => {
    if (triggerKey === undefined) return undefined
    const key = triggerKey.trim()
    if (key === '') return undefined
    // 定时盘口：三条精确键（schedule.asia.open / schedule.europe.open / schedule.us.open）。
    if (key === 'schedule.asia.open' || key === 'schedule.europe.open' || key === 'schedule.us.open') {
      return scheduledOpenRoleKey === undefined ? undefined : roleOf(scheduledOpenRoleKey)
    }
    // 「立即分析」按钮：读者主动跑一次，不带模块身份的归盘口；带 moduleId 的重跑不接管。
    if ((key === 'manual.refresh' || key === 'manual.initial') && (moduleId === undefined || moduleId === null || moduleId === '')) {
      return scheduledOpenRoleKey === undefined ? undefined : roleOf(scheduledOpenRoleKey)
    }
    // 能力声明里落在自己 signal 命名空间内的精确触发键只认精确匹配。
    const exactRole = exactTriggerRoleKeys.get(key)
    if (exactRole !== undefined) return roleOf(exactRole)
    if (typeof moduleId === 'string' && moduleId !== '') {
      const selfExactRole = selfExactModuleRoleKeys.get(moduleId)
      if (selfExactRole !== undefined) return roleOf(selfExactRole)
      if (moduleBeforeSignal.has(moduleId)) {
        const roleKey = moduleRoleKeys.get(moduleId) ?? signalModuleRoleKeys.get(moduleId)
        if (roleKey !== undefined) return roleOf(roleKey)
      }
    }
    // 模块信号：`signal.<moduleId>.*` 的第二段是闭集里的模块 id，拿它查投影里的信号模块映射。
    const signalModule = key.startsWith('signal.') ? key.split('.')[1] : undefined
    if (signalModule !== undefined) {
      const roleKey = signalModuleRoleKeys.get(signalModule)
      if (roleKey !== undefined) return roleOf(roleKey)
    }
    // 读者重跑：跟随被重跑那条的模块。
    if (typeof moduleId === 'string' && moduleId !== '') {
      const roleKey = moduleRoleKeys.get(moduleId)
      if (roleKey !== undefined) return roleOf(roleKey)
    }
    return undefined
  }

  return Object.freeze({
    authorZodiacKeys,
    moduleZodiac: Object.freeze(
      Object.fromEntries([...signalModuleRoleKeys.entries()].sort(([left], [right]) => left.localeCompare(right)))
    ),
    roleForZodiacKey: roleOf,
    roleForTrigger
  })
}
