/**
 * 辰龙一次工作的结构化记录（用户 2026-12-09 批：十二生肖殿按角色设计记录结构）。
 *
 * 六段（顺序由角色配置给，不写进殿）：意外 / 结构 / 边际 / 定价 / 传导 / 失效。
 * 缺口码是既有闭集；**「没查」与「真没有」分开**——没有缺口就没有 `gap` 这一项，不留空数组。
 */
export { dragonSectionKeys } from '@capabilities/shared-contracts'
export type { DragonSectionKey } from '@capabilities/shared-contracts'
import type { DragonSectionKey } from '@capabilities/shared-contracts'

export const dragonGapCodes = Object.freeze([
  'no-new-reading', 'no-baseline', 'baseline-too-old', 'read-failed', 'source-disabled'
] as const)
export type DragonGapCode = typeof dragonGapCodes[number]

export type DragonGap = Readonly<{
  code: DragonGapCode
  /** 试过什么（读口/窗口）：给「读不到 vs 确实没有」留证据。 */
  tried: readonly string[]
  observedAt: string
}>

export type DragonSection = Readonly<{
  key: DragonSectionKey
  text: string
  /** 这一段引用的证据（快照 evidenceRefId）；没有出处就是空数组，不是错误。 */
  evidenceRefs: readonly string[]
  gap?: DragonGap
}>

export type DragonWork = Readonly<{
  order: readonly DragonSectionKey[]
  sections: readonly DragonSection[]
  surprise?: Readonly<{
    actual?: number
    consensus?: number
    previous?: number
    revision?: number
    deviation?: number
    unit?: string
    direction?: 'above' | 'below' | 'inline'
  }>
  pricing?: Readonly<{
    policyRange?: string
    impliedProbability?: number
    impliedChangeBp?: number
    asOf?: string
  }>
}>
