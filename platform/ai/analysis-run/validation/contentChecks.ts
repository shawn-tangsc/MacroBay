import type {
  AnalysisCapabilityHookContribution,
  AnalysisContentCheckResult,
  AnalysisValidateContext
} from '../contracts/hooks'

/**
 * 能力 `contentChecks` 槽位的同步消费口（校验器是同步 API）。
 * 每个能力槽位只报规则与细节，不判成败；`notApplicable` 带具名原因，由调用方留痕。
 */
export type ContentCheckSlot = (input: AnalysisValidateContext) => readonly AnalysisContentCheckResult[] | undefined

/** 把各能力声明的 `contentChecks` 槽位收成校验骨架可消费的列表；贡献表由装配处传入。 */
export function contentCheckSlotsFromContributions(
  contributions: readonly Pick<AnalysisCapabilityHookContribution, 'slots'>[]
): readonly ContentCheckSlot[] {
  return Object.freeze(contributions.flatMap((contribution) => {
    const check = (contribution.slots as { contentChecks?: ContentCheckSlot }).contentChecks
    return check === undefined ? [] : [check]
  }))
}

export type ContentCheckProblem = Readonly<{ rule: string; detail?: string }>

export type CollectedContentChecks = Readonly<{
  problems: readonly ContentCheckProblem[]
  notApplicable: readonly unknown[]
}>

/**
 * 失效条件只能引用**快照里真的有**的东西：一条事实 id，或事实/快照上的一个时刻。只比数据，不读句子。
 */
export function scenarioInvalidationsReferToSnapshot(
  scenarios: readonly Readonly<{ invalidation?: unknown }>[],
  snapshot: Readonly<{ facts: readonly Readonly<{ factId: string; observedAt?: string | null }>[] }>
): boolean {
  const factIds = new Set(snapshot.facts.map(fact => fact.factId))
  const instants = new Set<string>()
  for (const fact of snapshot.facts) {
    if (typeof fact.observedAt === 'string') instants.add(fact.observedAt)
  }
  return scenarios.every(scenario => {
    const invalidation = scenario.invalidation
    if (typeof invalidation === 'string' || invalidation === null || typeof invalidation !== 'object') return false
    const candidate = invalidation as Readonly<{ kind?: unknown; factId?: unknown; at?: unknown }>
    return candidate.kind === 'fact'
      ? typeof candidate.factId === 'string' && factIds.has(candidate.factId)
      : typeof candidate.at === 'string' && instants.has(candidate.at)
  })
}

export function runHookContentChecks(input: Readonly<{
  checks: readonly ContentCheckSlot[]
  context: AnalysisValidateContext
}>): CollectedContentChecks {
  const problems: ContentCheckProblem[] = []
  const notApplicable: unknown[] = []
  for (const check of input.checks) {
    const results = check(input.context) ?? []
    for (const result of results) {
      if (result.notApplicable !== undefined) notApplicable.push(...result.notApplicable)
      else if (result.rule !== undefined) problems.push({ rule: result.rule, ...(result.detail === undefined ? {} : { detail: result.detail }) })
    }
  }
  return Object.freeze({ problems: Object.freeze(problems), notApplicable: Object.freeze(notApplicable) })
}
