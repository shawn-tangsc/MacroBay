import type {
  AnalysisCapabilityHooks,
  AnalysisHookMatch,
  AnalysisHookRegistry,
  AnalysisTriggerInput
} from '../contracts/hooks'

export class AnalysisHookAmbiguousError extends Error {
  readonly matches: readonly AnalysisHookMatch[]
  constructor(input: AnalysisTriggerInput, matches: readonly AnalysisHookMatch[]) {
    super(`analysis-hook-ambiguous: ${input.triggerKey} matched ${matches.map(match => `${match.hooks.capabilityId}/${match.hooks.analysisId}`).join(', ')}`)
    this.name = 'AnalysisHookAmbiguousError'
    this.matches = matches
  }
}

export function createAnalysisHookRegistry(): AnalysisHookRegistry {
  const registered: AnalysisCapabilityHooks[] = []
  const keys = new Set<string>()
  const keyOf = (hooks: AnalysisCapabilityHooks): string => `${hooks.capabilityId}:${hooks.analysisId}`
  const matches = (input: AnalysisTriggerInput): readonly AnalysisHookMatch[] => {
    const found: AnalysisHookMatch[] = []
    for (const hooks of registered) {
      if (input.analysisKind !== undefined && hooks.analysisKind !== input.analysisKind) continue
      const match = hooks.matchTrigger(input)
      if (match !== undefined) found.push({ hooks, match })
    }
    return found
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
    }
  }
}
