/**
 * 殿工作记录契约——**产品侧只剩两样东西**（H 阶段 2026-12-17）：
 *  1. 通用层契约的转发（信封、状态机、动作、行形状全在 `@platform/agent-hall/contracts/workLog`）；
 *  2. 十二生肖的旧口径常量（可写清单 / 12 格统计），**降级为兼容层，C8 删除**。
 *
 * 为什么不直接删：23 个 importer 与 9 处 `zodiacActorKeys` 用法还在；H 批次按「旧路径留薄壳、
 * 一笔一笔收口」的方式迁移，避免一次改到产品半边。新代码只许 import 平台那份。
 */
export * from '@platform/agent-hall/contracts/workLog'

/**
 * 12 只的键，与 `agentRoles` 的 `agentId` 同字（守卫两边逐条比）。
 * **已降级**：它不再定义「谁能写」，只表示「12 格与生肖统计的口径」；名册的 `leadActorKeys`
 * 必须与它逐项相等（`actorRoster.test.ts` 守卫）。
 */
export const zodiacActorKeys = [
  'zodiac-rat',
  'zodiac-ox',
  'zodiac-tiger',
  'zodiac-rabbit',
  'zodiac-dragon',
  'zodiac-snake',
  'zodiac-horse',
  'zodiac-goat',
  'zodiac-monkey',
  'zodiac-rooster',
  'zodiac-dog',
  'zodiac-pig'
] as const

export type ZodiacActorKey = (typeof zodiacActorKeys)[number]

/** 「小道童」的 actor 键：非生肖，不进 12 格与生肖统计（用户 2026-12-13 定）。 */
export const chiefActorKey = 'chief' as const

/** 兼容层：今天的可写清单 = 12 只 ∪ {chief}。平台侧由名册端口判，见 `actorRoster.ts`。 */
export const workLogWritableActorKeys = [...zodiacActorKeys, chiefActorKey] as const
export type WorkLogWritableActorKey = ZodiacActorKey | typeof chiefActorKey
