/**
 * 十二生肖工作记录（殿）的 actor 键常量（C8：从旧 `contracts/workLog.ts` 兼容层拆出）。
 *
 * 12 只的 `actorKey` 与能力包角色行的 `agentId` 同字（守卫逐条比）；这里只保留产品侧的
 * 12 格口径与固定角色 `chief` 键，信封/状态机/动作都是 `@platform/agent-hall/contracts/workLog`。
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

/** 兼容层：可写清单 = 12 只 ∪ {chief}（平台侧由名册端口判，见 `actorRoster.ts`）。 */
export const workLogWritableActorKeys = [...zodiacActorKeys, chiefActorKey] as const
export type WorkLogWritableActorKey = ZodiacActorKey | typeof chiefActorKey
