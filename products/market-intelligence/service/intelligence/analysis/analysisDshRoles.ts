import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { capabilityAnalysisRoleProjection } from '@capabilities/generated/capabilityAnalysisRoleProjection'

/**
 * 分析运行该交给哪个 DSH 生肖 bot 写（用户 2026-12-06：把「AI 分析」按模块拆到预制的生肖 bot 上）。
 *
 * **不另写第二份映射**：角色表 `agentRoles` 是唯一真源；角色/触发的静态投影由能力
 * `analysis/hooks.ts` 的 `agentRole`/`triggerKeys` 构建期生成，渲染层可安全读取（纯数据、无 node 依赖）。
 * 认不出来就返回 undefined——调用方据此落具名原因，不许拿「默认那个 bot」顶上。
 *
 * 本次迁移必须保留的旧规则：宏观研究（`ust-rates` 档）只认两条精确触发键
 * （curve-shift / policy-path-repricing）与每日宏观精确键，以及显式 `moduleId: 'ust-rates'`；
 * `signal.ust-rates.curve` 这类未登记规则回 undefined，不按 `signal.ust-rates.` 前缀泛化。
 */
export type DshAnalysisRole = Readonly<{ zodiacKey: string; agentId: string; skillIds?: readonly string[] }>

const projectRoleKey = (entry: (typeof capabilityAnalysisRoleProjection)[number]): string | undefined =>
  entry.agentRole?.roleKey

const moduleRoleKeys = new Map<string, string>()
const signalModuleRoleKeys = new Map<string, string>()
const selfExactModuleRoleKeys = new Map<string, string>()
const exactTriggerRoleKeys = new Map<string, string>()
const allRoleKeys: string[] = []
let scheduledOpenRoleKey: string | undefined

for (const entry of capabilityAnalysisRoleProjection) {
  const roleKey = projectRoleKey(entry)
  if (roleKey === undefined || roleKey === '') continue
  if (!allRoleKeys.includes(roleKey)) allRoleKeys.push(roleKey)
  const triggerKeys = entry.triggerKeys ?? []
  const exactKeys = triggerKeys
    .filter(declaration => !declaration.prefix.endsWith('.'))
    .map(declaration => declaration.prefix)
  const moduleIds = [...new Set(triggerKeys.flatMap(declaration =>
    typeof declaration.moduleId === 'string' ? [declaration.moduleId] : []))]
  // 一个能力的精确触发键若落在自己 `signal.<moduleId>.` 命名空间里，则它只认这些精确键：
  // 不从该 moduleId 做泛化信号前缀推断（宏观研究 `ust-rates` 的旧规则）。
  const selfExact = exactKeys.some(key => moduleIds.some(moduleId => key.startsWith(`signal.${moduleId}.`)))
  for (const moduleId of moduleIds) {
    moduleRoleKeys.set(moduleId, roleKey)
    if (selfExact) selfExactModuleRoleKeys.set(moduleId, roleKey)
    else signalModuleRoleKeys.set(moduleId, roleKey)
  }
  if (selfExact) {
    for (const key of exactKeys) exactTriggerRoleKeys.set(key, roleKey)
  }
  for (const key of exactKeys) {
    if (key.startsWith('schedule.') && key.endsWith('.open')) scheduledOpenRoleKey = roleKey
  }
}

const roleOrder = new Map(agentRoles.map((role, index) => [role.zodiacKey, index]))

/**
 * 已经切到生肖 bot 的档位（按角色表生肖序；装配处照这张表逐个登记，守卫按 SET 派生断言）。
 */
export const DSH_AUTHOR_ZODIAC_KEYS = Object.freeze(
  [...allRoleKeys].sort((left, right) =>
    (roleOrder.get(left) ?? 10_000) - (roleOrder.get(right) ?? 10_000) || left.localeCompare(right))
)

const ROLE_BY_ZODIAC_KEY = new Map(agentRoles.map((role) => [role.zodiacKey, role]))

function roleOf(zodiacKey: string): DshAnalysisRole | undefined {
  const role = ROLE_BY_ZODIAC_KEY.get(zodiacKey)
  if (role === undefined) return undefined
  return { zodiacKey: role.zodiacKey, agentId: role.agentId, ...(role.skillIds.length === 0 ? {} : { skillIds: [...role.skillIds] }) }
}

/**
 * 按角色键取这一枚（给登记点用：作者要按角色各建一枚，运行时各解各的）。
 * 角色表里没有这枚就返回 undefined——登记点据此不登记，而不是拿别的 bot 顶上。
 */
export function dshAnalysisRoleForZodiacKey(zodiacKey: string): DshAnalysisRole | undefined {
  return roleOf(zodiacKey)
}

/**
 * 触发键 → 写着落款的那一枚生肖。**只认精确键**，不猜来源、不放宽成前缀。
 *
 * `moduleId` 是这次运行自己的模块身份（读者重跑会带上被重跑那一条的模块）：重跑某条已有结论时，
 * 正文应跟随那一条的生肖，而不是一律落到盘口那只——所以「带 moduleId 的 manual」这里不接管。
 */
export function dshAnalysisRoleForTrigger(
  triggerKey: string | undefined,
  moduleId?: string | null
): DshAnalysisRole | undefined {
  if (triggerKey === undefined) return undefined
  const key = triggerKey.trim()
  if (key === '') return undefined
  // 定时盘口：三条精确键（schedule.asia.open / schedule.europe.open / schedule.us.open）。
  if (key === 'schedule.asia.open' || key === 'schedule.europe.open' || key === 'schedule.us.open') {
    return scheduledOpenRoleKey === undefined ? undefined : roleOf(scheduledOpenRoleKey)
  }
  // 「立即分析」按钮（用户 2026-12-06）：读者主动跑一次，酉鸡写。
  // `news.manual` 不在这一档——那是舆情按条解读，归申猴那条线。
  if ((key === 'manual.refresh' || key === 'manual.initial') && (moduleId === undefined || moduleId === null || moduleId === '')) {
    return scheduledOpenRoleKey === undefined ? undefined : roleOf(scheduledOpenRoleKey)
  }
  // 能力声明里落在自己 signal 命名空间内的精确触发键（宏观研究两条 + 每日宏观）只认精确匹配。
  const exactRole = exactTriggerRoleKeys.get(key)
  if (exactRole !== undefined) return roleOf(exactRole)
  if (typeof moduleId === 'string' && moduleId !== '') {
    // 宏观研究：带该 moduleId 的运行（含重跑）归辰龙；在泛化信号前缀之前判。
    const selfExactRole = selfExactModuleRoleKeys.get(moduleId)
    if (selfExactRole !== undefined) return roleOf(selfExactRole)
    // 日历发布（含重跑）归丑牛。
    if (moduleId === 'macro-calendar') {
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
  // 读者重跑：跟随被重跑那条的模块（用户 2026-12-06 23:0x）。
  if (typeof moduleId === 'string' && moduleId !== '') {
    const roleKey = moduleRoleKeys.get(moduleId)
    if (roleKey !== undefined) return roleOf(roleKey)
  }
  return undefined
}

/**
 * 模块 → 写着落款的那一枚生肖（用户 2026-12-06 23:0x：各档都切到自己的 agent）。
 * 键是模块闭集里的 id；值是该模块在角色表里的 `zodiacKey`。
 *
 * 导出是给登记守卫用的：能路由到模块的每一枚生肖都必须登记成 DSH 作者，
 * 少一档的表现是「回落产品侧作者 → 对话引擎报 `text-invoker-missing`」（2026-12-07 真机）。
 */
export const MODULE_ZODIAC: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries([...signalModuleRoleKeys.entries()].sort(([left], [right]) => left.localeCompare(right)))
)
