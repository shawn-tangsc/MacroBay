import type {
  AnalysisCapabilityHookBase,
  AnalysisCapabilityHooks,
  AnalysisCapabilityHookContribution,
  AnalysisHookMatch,
  AnalysisHookRegistry,
  AnalysisTriggerOrigin,
  AnalysisTriggerInput
} from '../contracts/hooks'

/**
 * 第 3 批：能力贡献的 base 按方法覆盖产品过渡基础钩子；未实现的方法由兜底补齐。
 * 这样能力可以分步交付 matchTrigger/buildPrompt/buildSnapshot/validateOutput。
 */
export function selectAnalysisCapabilityHookBase<TOutput>(
  fallback: AnalysisCapabilityHookBase<TOutput>,
  contribution: AnalysisCapabilityHookContribution<TOutput> | undefined
): AnalysisCapabilityHookBase<TOutput> {
  if (contribution?.base === undefined) return fallback
  return { ...fallback, ...contribution.base }
}

export class AnalysisHookAmbiguousError extends Error {
  readonly matches: readonly AnalysisHookMatch[]
  constructor(input: AnalysisTriggerInput, matches: readonly AnalysisHookMatch[]) {
    super(`analysis-hook-ambiguous: ${input.triggerKey} matched ${matches.map(match => `${match.hooks.capabilityId}/${match.hooks.analysisId}`).join(', ')}`)
    this.name = 'AnalysisHookAmbiguousError'
    this.matches = matches
  }
}

export class AnalysisTriggerOriginAmbiguousError extends Error {
  readonly candidates: readonly AnalysisTriggerOrigin[]
  constructor(input: AnalysisTriggerInput, candidates: readonly AnalysisTriggerOrigin[]) {
    super(`analysis-trigger-origin-ambiguous: ${input.triggerKey} matched ${candidates.map(item => item.category).join(', ')}`)
    this.name = 'AnalysisTriggerOriginAmbiguousError'
    this.candidates = candidates
  }
}

/** 把能力贡献的槽位并入同身份的基础钩子；身份不一致直接拒绝，防止挂错档。 */
export function mergeAnalysisHookSlots<TOutput>(
  base: AnalysisCapabilityHooks<TOutput>,
  contribution: AnalysisCapabilityHookContribution<TOutput>
): AnalysisCapabilityHooks<TOutput> {
  if (base.capabilityId !== contribution.capabilityId
    || base.analysisKind !== contribution.analysisKind
    || base.analysisId !== contribution.analysisId) {
    throw new Error(
      `analysis-hook-contribution-mismatch: ${contribution.capabilityId}/${contribution.analysisKind}/${contribution.analysisId}`
      + ` vs ${base.capabilityId}/${base.analysisKind}/${base.analysisId}`
    )
  }
  return { ...base, ...contribution.slots }
}

const capabilityIdentityKey = (identity: Readonly<{ capabilityId: string; analysisKind: string; analysisId: string }>): string =>
  `${identity.capabilityId}/${identity.analysisKind}/${identity.analysisId}`

/** 能力四方法交齐后，直接按贡献装配完整钩子；缺方法或同身份重复即 fail-closed。 */
export function assembleAnalysisCapabilityHooks<TOutput = unknown>(
  contributions: readonly AnalysisCapabilityHookContribution<TOutput>[]
): readonly AnalysisCapabilityHooks<TOutput>[] {
  const seen = new Set<string>()
  return contributions.map((contribution) => {
    const key = capabilityIdentityKey(contribution)
    if (seen.has(key)) throw new Error(`analysis-hook-contribution-duplicate: ${key}`)
    seen.add(key)
    const base = contribution.base as Readonly<Record<string, unknown>> | undefined
    const missing = (['matchTrigger', 'buildPrompt', 'buildSnapshot', 'validateOutput'] as const)
      .filter(method => typeof base?.[method] !== 'function')
    if (missing.length > 0) throw new Error(`analysis-hook-base-incomplete: ${key}:${missing.join(',')}`)
    return {
      capabilityId: contribution.capabilityId,
      analysisKind: contribution.analysisKind,
      analysisId: contribution.analysisId,
      ...contribution.slots,
      ...contribution.base
    } as AnalysisCapabilityHooks<TOutput>
  })
}

/** 同身份的贡献只有一条；重复即装配错，直接拒绝。 */
export function analysisCapabilityContributionFor(
  identity: Readonly<{ capabilityId: string; analysisKind: string; analysisId: string }>,
  contributions: readonly AnalysisCapabilityHookContribution[]
): AnalysisCapabilityHookContribution | undefined {
  const key = capabilityIdentityKey(identity)
  const matching = contributions.filter(item => capabilityIdentityKey(item) === key)
  if (matching.length > 1) throw new Error(`analysis-hook-contribution-duplicate: ${key}`)
  return matching[0]
}

/** 把各能力贡献合并进同身份的基础钩子；贡献指向未知身份或同身份重复即 fail-closed。 */
export function mergeAnalysisCapabilityHookContributions(
  baseHooks: readonly AnalysisCapabilityHooks[],
  contributions: readonly AnalysisCapabilityHookContribution[]
): readonly AnalysisCapabilityHooks[] {
  const known = new Set(baseHooks.map(capabilityIdentityKey))
  for (const contribution of contributions) {
    const key = capabilityIdentityKey(contribution)
    if (!known.has(key)) throw new Error(`analysis-hook-contribution-unknown-identity: ${key}`)
    if (contributions.filter(item => capabilityIdentityKey(item) === key).length > 1) {
      throw new Error(`analysis-hook-contribution-duplicate: ${key}`)
    }
  }
  return baseHooks.map((hooks) => {
    const contribution = contributions.find(item => capabilityIdentityKey(item) === capabilityIdentityKey(hooks))
    return contribution === undefined ? hooks : mergeAnalysisHookSlots(hooks, contribution)
  })
}

export function createAnalysisHookRegistry(): AnalysisHookRegistry {
  const registered: AnalysisCapabilityHooks[] = []
  const keys = new Set<string>()
  const keyOf = (hooks: AnalysisCapabilityHooks): string => `${hooks.capabilityId}:${hooks.analysisKind}:${hooks.analysisId}`
  const matches = (input: AnalysisTriggerInput): readonly AnalysisHookMatch[] => {
    const found: AnalysisHookMatch[] = []
    for (const hooks of registered) {
      if (input.analysisKind !== undefined && hooks.analysisKind !== input.analysisKind) continue
      const match = hooks.matchTrigger(input)
      if (match !== undefined) found.push({ hooks, match })
    }
    return found
  }
  const triggerOriginOf = (input: AnalysisTriggerInput): AnalysisTriggerOrigin | undefined => {
    const custom: AnalysisTriggerOrigin[] = []
    const declared: Array<Readonly<{ origin: AnalysisTriggerOrigin; prefixLength: number }>> = []
    for (const hooks of registered) {
      const own = hooks.triggerOrigin?.(input)
      if (own !== undefined) {
        custom.push({ ...own, declaredBy: { capabilityId: hooks.capabilityId, analysisId: hooks.analysisId } })
        continue
      }
      for (const declaration of hooks.triggerKeys ?? []) {
        const matchesPrefix = input.triggerKey === declaration.prefix
          || input.triggerKey.startsWith(declaration.prefix)
        if (!matchesPrefix) continue
        declared.push({
          prefixLength: declaration.prefix.length,
          origin: {
            category: declaration.category,
            matchedPrefix: declaration.prefix,
            ...(declaration.moduleId === undefined ? {} : { moduleId: declaration.moduleId }),
            declaredBy: { capabilityId: hooks.capabilityId, analysisId: hooks.analysisId }
          }
        })
      }
    }
    const pool = custom.length > 0 ? custom : (() => {
      if (declared.length === 0) return []
      const longest = Math.max(...declared.map(item => item.prefixLength))
      return declared.filter(item => item.prefixLength === longest).map(item => item.origin)
    })()
    if (pool.length === 0) return undefined
    const distinct = new Map(pool.map(origin => [`${origin.category}:${origin.matchedPrefix ?? ''}`, origin]))
    if (distinct.size > 1) throw new AnalysisTriggerOriginAmbiguousError(input, [...distinct.values()])
    return pool[0]
  }
  return {
    register(hooks) {
      const key = keyOf(hooks)
      if (keys.has(key)) throw new Error(`analysis-hook-duplicate: ${key}`)
      keys.add(key)
      registered.push(hooks)
    },
    definitions: () => [...registered],
    matches,
    resolve(input) {
      const found = matches(input)
      if (found.length === 0) return undefined
      if (found.length > 1) throw new AnalysisHookAmbiguousError(input, found)
      return found[0]
    },
    triggerOriginOf
  }
}
