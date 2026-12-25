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
  /**
   * 触发键前缀 → 档位。`moduleId` 可选：给了就只对带该 `moduleId` 的运行生效
   * （如 `manual.refresh` + `moduleId:'ust-rates'` 只给宏观解读档，不影响别的模块手动重跑）。
   * `profileId: null` 表示该触发键明确不走多轮对话（命中后不再按生肖键回落）。
   */
  triggerKeyProfilePrefixes: readonly Readonly<{ prefix: string; moduleId?: string | null; profileId: string | null }>[]
  zodiacProfile: readonly Readonly<{ zodiacKey: string; profileId: string }>[]
}>

/** 汇总各能力 `dialogue` 里的选档映射（触发键前缀优先于生肖键）。 */
export function sessionProfileMappingsFromContributions(
  contributions: readonly Pick<AnalysisCapabilityHookContribution, 'slots'>[]
): SessionProfileMappings {
  const triggerKeyProfilePrefixes: Array<Readonly<{ prefix: string; moduleId?: string | null; profileId: string | null }>> = []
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
    triggerKeyProfilePrefixes?: readonly Readonly<{ prefix: string; moduleId?: string | null; profileId: string | null }>[]
    zodiacProfile?: readonly Readonly<{ zodiacKey: string; profileId: string }>[]
  }>,
  input: Readonly<{ triggerKey?: string; zodiacKey?: string; moduleId?: string | null }>
): string | undefined {
  const triggerKey = input.triggerKey ?? ''
  const prefixMatch = [...(mappings.triggerKeyProfilePrefixes ?? [])]
    .filter(mapping => triggerKey.startsWith(mapping.prefix)
      && (mapping.moduleId === undefined || mapping.moduleId === input.moduleId))
    .sort((left, right) =>
      right.prefix.length - left.prefix.length
      || (right.moduleId !== undefined ? 1 : 0) - (left.moduleId !== undefined ? 1 : 0))
    .find(() => true)
  if (prefixMatch !== undefined) return prefixMatch.profileId ?? undefined
  if (input.zodiacKey === undefined) return undefined
  return mappings.zodiacProfile?.find(mapping => mapping.zodiacKey === input.zodiacKey)?.profileId
}

type ConfiguredSessionProfiles = Readonly<{
  profiles: Readonly<Record<string, AnalysisSessionProfile>>
  mappings: SessionProfileMappings
  defaultProfileId: string
}>

let configured: ConfiguredSessionProfiles | undefined

/** 装配处按能力 `dialogue` 声明注入一次；平台不认识任何具体档位。 */
export function configureSessionProfiles(input: Readonly<{
  profiles: readonly AnalysisSessionProfile[]
  mappings: SessionProfileMappings
  defaultProfileId?: string
}>): void {
  configured = Object.freeze({
    profiles: Object.freeze(Object.fromEntries(input.profiles.map(profile => [profile.id, profile]))),
    mappings: input.mappings,
    defaultProfileId: input.defaultProfileId ?? 'session-open'
  })
}

export function configuredSessionProfiles(): Readonly<Record<string, AnalysisSessionProfile>> {
  if (configured === undefined) throw new Error('analysis-run: session-profiles-not-configured')
  return configured.profiles
}

export function configuredSessionProfileOf(id?: string): AnalysisSessionProfile {
  if (configured === undefined) throw new Error('analysis-run: session-profiles-not-configured')
  const profile = configured.profiles[id ?? configured.defaultProfileId]
  if (profile === undefined) throw new Error(`analysis-run: session-profile-missing:${id ?? configured.defaultProfileId}`)
  return profile
}

export function configuredSessionProfileIdOf(zodiacKey?: string): string | undefined {
  if (configured === undefined) throw new Error('analysis-run: session-profiles-not-configured')
  return zodiacKey === undefined
    ? undefined
    : configured.mappings.zodiacProfile.find(mapping => mapping.zodiacKey === zodiacKey)?.profileId
}

export function configuredSessionProfileIdForRun(
  input: Readonly<{ triggerKey?: string; zodiacKey?: string; moduleId?: string | null }>
): string | undefined {
  if (configured === undefined) throw new Error('analysis-run: session-profiles-not-configured')
  // 显式声明 `profileId: null` 的触发键必须停在这里，不能再按生肖键回落。
  return sessionProfileIdForRun(configured.mappings, input)
}
