import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { capabilityAnalysisRoleProjection } from '@capabilities/generated/capabilityAnalysisRoleProjection'
import {
  createAnalysisDshRoleResolver
} from '@platform/ai/analysis-run/run/dshRole'

/**
 * 分析运行的生肖作者解析（产品绑定壳）。
 *
 * 解析机制在平台 `run/dshRole`：平台按能力声明（生成的角色/触发投影）解析，不认识任何角色；
 * 这里只负责把产品角色目录与能力投影注入，并按旧口径把日历发布模块置于信号前缀之前。
 */
const resolver = createAnalysisDshRoleResolver({
  roles: agentRoles,
  projection: capabilityAnalysisRoleProjection,
  moduleBeforeSignal: ['macro-calendar']
})

export type { DshAnalysisRole } from '@platform/ai/analysis-run/run/dshRole'

/** 已经切到生肖 bot 的档位（按角色表生肖序；装配处照这张表逐个登记，守卫按 SET 派生断言）。 */
export const DSH_AUTHOR_ZODIAC_KEYS = resolver.authorZodiacKeys

/** 模块 → 写着落款的那一枚生肖（键是模块闭集里的 id）。 */
export const MODULE_ZODIAC = resolver.moduleZodiac

/** 按角色键取这一枚（给登记点用：作者要按角色各建一枚，运行时各解各的）。 */
export const dshAnalysisRoleForZodiacKey = resolver.roleForZodiacKey

/** 触发键 → 写着落款的那一枚生肖。只认精确键，不猜来源、不放宽成前缀。 */
export const dshAnalysisRoleForTrigger = resolver.roleForTrigger
