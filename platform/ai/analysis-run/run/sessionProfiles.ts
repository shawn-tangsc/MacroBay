import type { AnalysisCapabilityHookContribution } from '../contracts/hooks'
import type { AnalysisSessionProfile } from '../contracts/sessionDialogue'

/**
 * 从各能力的 `dialogue` 声明收集多轮对话档位（设计 §4.1.20.6 ②）。
 *
 * 仍是过渡形状：能力改造完成的 profile 对象进表，旧的 id 字符串先忽略；
 * 等能力线把 `dialogue.profiles` 改成对象后，平台 driver 即可按档驱动并删产品 profiles 壳。
 */
export function sessionProfilesFromContributions(
  contributions: readonly Pick<AnalysisCapabilityHookContribution, 'slots'>[]
): Readonly<Record<string, AnalysisSessionProfile>> {
  const profiles: Record<string, AnalysisSessionProfile> = {}
  for (const contribution of contributions) {
    for (const profile of contribution.slots.dialogue?.profiles ?? []) {
      if (typeof profile === 'string') continue
      profiles[profile.id] = profile
    }
  }
  return Object.freeze(profiles)
}

export type SessionProfileMappings = Readonly<{
  triggerKeyProfilePrefixes: readonly Readonly<{ prefix: string; profileId: string }>[]
  zodiacProfile: readonly Readonly<{ zodiacKey: string; profileId: string }>[]
}>

/** 汇总各能力 `dialogue` 里的选档映射（触发键前缀优先于生肖键）。 */
export function sessionProfileMappingsFromContributions(
  contributions: readonly Pick<AnalysisCapabilityHookContribution, 'slots'>[]
): SessionProfileMappings {
  const triggerKeyProfilePrefixes: Array<Readonly<{ prefix: string; profileId: string }>> = []
  const zodiacProfile: Array<Readonly<{ zodiacKey: string; profileId: string }>> = []
  for (const contribution of contributions) {
    const dialogue = contribution.slots.dialogue
    if (dialogue?.triggerKeyProfilePrefixes !== undefined) {
      triggerKeyProfilePrefixes.push(...dialogue.triggerKeyProfilePrefixes)
    }
    if (dialogue?.zodiacProfile !== undefined) {
      zodiacProfile.push(...dialogue.zodiacProfile)
    }
  }
  return Object.freeze({
    triggerKeyProfilePrefixes: Object.freeze(triggerKeyProfilePrefixes),
    zodiacProfile: Object.freeze(zodiacProfile)
  })
}

export function sessionProfileIdForRun(
  mappings: Readonly<{
    triggerKeyProfilePrefixes?: readonly Readonly<{ prefix: string; profileId: string }>[]
    zodiacProfile?: readonly Readonly<{ zodiacKey: string; profileId: string }>[]
  }>,
  input: Readonly<{ triggerKey?: string; zodiacKey?: string }>
): string | undefined {
  const triggerKey = input.triggerKey ?? ''
  const prefixMatch = [...(mappings.triggerKeyProfilePrefixes ?? [])]
    .sort((left, right) => right.prefix.length - left.prefix.length)
    .find(mapping => triggerKey.startsWith(mapping.prefix))
  if (prefixMatch !== undefined) return prefixMatch.profileId
  if (input.zodiacKey === undefined) return undefined
  return mappings.zodiacProfile?.find(mapping => mapping.zodiacKey === input.zodiacKey)?.profileId
}
