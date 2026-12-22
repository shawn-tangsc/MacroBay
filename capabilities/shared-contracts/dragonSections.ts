/**
 * 结构化记录的六段闭集（原在 `contracts/marketAnalysisDragonWork.ts`，只为分析档位共享形状
 * `SessionProfile.dragonSectionOrder` 能在能力层里引用而抬到此处）。
 *
 * 顺序由角色配置给，不写进殿；六段是闭集，改了这里所有引用一起改。
 */
export const dragonSectionKeys = Object.freeze([
  'surprise', 'structure', 'marginal', 'pricing', 'transmission', 'invalidation'
] as const)
export type DragonSectionKey = typeof dragonSectionKeys[number]
