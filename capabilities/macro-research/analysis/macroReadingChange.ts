/**
 * 辰龙宏观解读的「有变化才写」判据（用户 2026-12-27）：
 * 对比最近一次已发布解读的冻结读数与当前读数；只有关键读数越过门槛（或出现新事实）才值得再写一份。
 *
 * 阈值沿用现有曲线/政策路径触发口径：2Y/10Y 8bp、10Y 实际利率 10bp、利差 5bp、
 * 政策概率 10pp；目标区间 / 票型 / 会议日期 / SEP 这类事实一有变化就算变化。
 */
import type { AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { AnalysisDomain } from '@capabilities/shared-contracts'
import { projectMacroRates } from '../public-query/macroRatesFactProjection'
import { projectPolicyPath } from '../public-query/policyPathFactProjection'

type Fact = AgentFact<AnalysisDomain>

const NUMERIC_THRESHOLDS: Readonly<Record<string, number>> = Object.freeze({
  'us-10y-yield': 0.08,
  'us-2y-yield': 0.08,
  'us-10y-real-yield': 0.10,
  'us-10y-2y-term-spread': 5,
  'policy-implied-probability': 10
})

const EXACT_METRICS: readonly string[] = Object.freeze([
  'policy-next-meeting-date',
  'policy-target-range',
  'policy-sep-median-current-year',
  'policy-sep-median-path',
  'policy-last-decision-vote'
])

const SELECTED_METRICS: ReadonlySet<string> = new Set([...Object.keys(NUMERIC_THRESHOLDS), ...EXACT_METRICS])

/** 当前读数 → 与快照 facts 同形状的事实（供对比用，不写库）。 */
export function macroReadingChangeFacts(input: Readonly<{
  asOf: string
  ratesSnapshot: unknown
  policyRead: unknown
}>): readonly Fact[] {
  const facts: Fact[] = []
  const caveats = new Set<string>()
  const observations = {} as Parameters<typeof projectMacroRates>[4]
  try {
    projectMacroRates(input.ratesSnapshot as never, input.asOf, facts, caveats, observations)
  } catch { /* 读数读不到就不算变化 */ }
  try {
    projectPolicyPath(input.policyRead as never, input.asOf, facts, caveats, observations)
  } catch { /* 同上 */ }
  return Object.freeze(facts)
}

function selectedValues(facts: readonly Readonly<{ metric?: unknown; subject?: unknown; value?: unknown }>[]): Readonly<Record<string, string>> {
  const values: Record<string, string> = {}
  for (const fact of facts) {
    const metric = typeof fact.metric === 'string' ? fact.metric : undefined
    if (metric === undefined || !SELECTED_METRICS.has(metric)) continue
    if (typeof fact.value !== 'number' && typeof fact.value !== 'string') continue
    const subject = typeof fact.subject === 'string' ? fact.subject : ''
    values[`${metric}|${subject}`] = String(fact.value)
  }
  return values
}

/** 与上一次已发布解读相比，关键读数是否发生了足以重写的改变。 */
export function macroReadingChanged(
  previousFacts: readonly Readonly<{ metric?: unknown; subject?: unknown; value?: unknown }>[],
  currentFacts: readonly Readonly<{ metric?: unknown; subject?: unknown; value?: unknown }>[]
): boolean {
  const previous = selectedValues(previousFacts)
  const current = selectedValues(currentFacts)
  if (Object.keys(current).length === 0) return false
  if (Object.keys(previous).length === 0) return true
  for (const [key, next] of Object.entries(current)) {
    const prior = previous[key]
    if (prior === undefined) return true
    const metric = key.split('|')[0] ?? ''
    const threshold = NUMERIC_THRESHOLDS[metric]
    if (threshold !== undefined) {
      const a = Number(prior)
      const b = Number(next)
      if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) >= threshold - 1e-9) return true
    } else if (prior !== next) {
      return true
    }
  }
  return false
}
