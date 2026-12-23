import type { AgentFact } from '../contracts/analysisEvidence'
import type { AnalysisConclusion } from '../contracts/analysisOutput'
import { percentagesIn } from './printedNumbers'

/**
 * 结论/散文里的百分数出处判据。
 *
 * 平台只拥有「扫百分数、按快照找出处、缺哪类落哪个码」的机制；概率对应的 metric 与
 * defect 码值由能力策略注入，平台不认识任何领域词表。
 */
export type ProbabilityCitationDefectPolicy<TDefect extends string> = Readonly<{
  policyProbabilityMetric: string
  defects: Readonly<{
    absent: TDefect
    conclusionPercentage: TDefect
    proseNumberNotInSnapshot: TDefect
  }>
}>

/** The part of a frozen snapshot this reading needs; a full snapshot satisfies it. */
export type ProbabilityEvidence = Readonly<{
  facts: readonly Pick<AgentFact, 'metric' | 'value' | 'observedAt'>[]
  /** 变更摘要里印给模型看过的百分数：引用它们不算编数。 */
  changeValues?: readonly number[]
}>

/** 会印出百分数的段落；领域扩展段（如新闻解读的 no-transmission reason）由调用方另传。 */
export type ProseBearingOutput = Readonly<{
  conclusion: AnalysisConclusion
  scenarios: readonly Readonly<{ baseCase: string; conditions: readonly string[]; invalidation?: string | Readonly<{ statement: string }> }>[]
  transmissionHypotheses: readonly Readonly<{ statement: string }>[]
  nextCatalysts: readonly Readonly<{ statement: string }>[]
  directions?: readonly Readonly<{ rationale: string }>[]
}>

export function policyProbabilityDefect<TDefect extends string>(
  conclusion: AnalysisConclusion,
  snapshot: ProbabilityEvidence,
  policy: ProbabilityCitationDefectPolicy<TDefect>
): TDefect | undefined {
  const probabilities = snapshot.facts.filter(fact =>
    fact.metric === policy.policyProbabilityMetric &&
    typeof fact.value === 'number' && Number.isFinite(fact.value) && typeof fact.observedAt === 'string')
  if (probabilities.length === 0) return undefined
  const prose = conclusionProse(conclusion)
  const mentioned = percentagesIn(prose)
  const allowed = [...snapshotNumbers(snapshot), ...(snapshot.changeValues ?? [])]
  for (const value of mentioned) {
    if (!tracedToSnapshot(value, allowed) && !tracedToProbability(value, probabilities.map(fact => Number(fact.value)))) {
      return policy.defects.conclusionPercentage
    }
  }
  const probabilityValues = probabilities.map(fact => Number(fact.value))
  if (!mentioned.some(value => tracedToProbability(value, probabilityValues))) return policy.defects.absent
  return undefined
}

export function untracedProsePercentageDefect<TDefect extends string>(
  output: ProseBearingOutput,
  snapshot: ProbabilityEvidence,
  policy: ProbabilityCitationDefectPolicy<TDefect>,
  extraProse: readonly string[] = []
): TDefect | undefined {
  const allowed = [...snapshotNumbers(snapshot), ...(snapshot.changeValues ?? [])]
  const prose = [
    output.conclusion.summary, output.conclusion.change, output.conclusion.causalChain,
    ...output.conclusion.conditions,
    ...(output.conclusion.macro === null ? [] : [output.conclusion.macro]),
    ...(output.conclusion.evidenceStrength === null ? [] : [output.conclusion.evidenceStrength]),
    ...output.conclusion.dataGaps,
    ...output.scenarios.flatMap(scenario => [
      scenario.baseCase, ...scenario.conditions,
      typeof scenario.invalidation === 'string' ? scenario.invalidation : scenario.invalidation?.statement ?? ''
    ]),
    ...output.transmissionHypotheses.map(hypothesis => hypothesis.statement),
    ...output.nextCatalysts.map(catalyst => catalyst.statement),
    ...(output.directions ?? []).map(direction => direction.rationale),
    ...extraProse
  ].join('\n')
  for (const written of percentagesWithDecimals(prose)) {
    if (!tracedAtWrittenPrecision(written.value, written.decimals, allowed)) {
      return policy.defects.proseNumberNotInSnapshot
    }
  }
  return undefined
}

function snapshotNumbers(snapshot: ProbabilityEvidence): readonly number[] {
  const numbers: number[] = []
  for (const fact of snapshot.facts) {
    if (typeof fact.value === 'number' && Number.isFinite(fact.value)) numbers.push(fact.value)
    else if (typeof fact.value === 'string') numbers.push(...percentagesIn(fact.value))
  }
  return numbers
}

function tracedToSnapshot(value: number, allowed: readonly number[]): boolean {
  return tracedToOneOf(value, allowed)
}

function percentagesWithDecimals(text: string): readonly { value: number; decimals: number }[] {
  return [...text.matchAll(/(?<![\d%％–—])([-−])?(\d+(?:\.(\d+))?)\s*(?:%|％)/gu)]
    .map((match) => ({
      value: Number(`${match[1] === undefined ? '' : '-'}${match[2]}`),
      decimals: (match[3] ?? '').length
    }))
    .filter((entry) => Number.isFinite(entry.value))
}

function tracedAtWrittenPrecision(value: number, decimals: number, allowed: readonly number[]): boolean {
  const written = Number(value.toFixed(decimals))
  const magnitude = Math.abs(written)
  return allowed.some(candidate => {
    if (Number(candidate.toFixed(decimals)) === written) return true
    const rounded = Number(Math.abs(candidate).toFixed(decimals))
    if (rounded === magnitude) return true
    if (!Number.isInteger(written)) return false
    const absolute = Math.abs(candidate)
    return magnitude === Math.floor(absolute) || magnitude === Math.ceil(absolute)
  })
}

function tracedToProbability(value: number, probabilities: readonly number[]): boolean {
  return tracedToOneOf(value, probabilities)
}

function tracedToOneOf(value: number, allowed: readonly number[]): boolean {
  const magnitude = Math.abs(value)
  return allowed.some(raw => {
    const candidate = Math.abs(raw)
    return Math.abs(candidate - magnitude) < 0.05 ||
      Math.abs(Math.round(candidate) - magnitude) < 0.05 ||
      (Number.isInteger(magnitude) && !Number.isInteger(raw) &&
        (magnitude === Math.floor(candidate) || magnitude === Math.ceil(candidate))) ||
      Math.abs(Math.round(candidate * 10) / 10 - magnitude) < 0.001
  })
}

function conclusionProse(conclusion: AnalysisConclusion): string {
  return [
    conclusion.summary, conclusion.change, conclusion.causalChain,
    ...(conclusion.macro ? [conclusion.macro] : []),
    ...conclusion.conditions, ...(conclusion.evidenceStrength ? [conclusion.evidenceStrength] : []),
    ...conclusion.dataGaps
  ].join('\n')
}
