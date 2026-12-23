import { describe, expect, it } from 'vitest'

import {
  validateAnalysisOutput,
  type OutputValidatorConfig
} from './outputValidator'
import { marketAnalysisConclusionFields, marketAnalysisSectionFields } from '../read/marketAnalysisSectionFields'

const TOP_LEVEL_KEYS = [
  'conclusion', 'knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence', 'counterEvidence',
  'scenarios', 'directions', 'nextCatalysts', 'dataCaveats', 'evidenceRefs', 'divergences', 'sessionPlan'
] as const

const REQUIRED_TOP_LEVEL_KEYS = TOP_LEVEL_KEYS.filter(key => key !== 'divergences' && key !== 'sessionPlan')

const configOf = (directionRequired?: boolean): OutputValidatorConfig => ({
  errorCodes: { invalidJson: 'invalid-json', invalidOutputSchema: 'invalid-schema', missingEvidence: 'missing-evidence' },
  maximumOutputBytes: 1_000_000,
  maximumFieldCharacters: 2000,
  maximumCollectionItems: 160,
  scenarioHorizons: ['0-15m', '15m-2h', '2h-24h', '1d-3d'],
  directionHorizons: ['short', 'medium', 'long'],
  analysisDirectionKeys: ['bullish', 'bearish', 'range', 'undecided', 'mixed'],
  directionAdviceKeys: ['bullish', 'bearish', 'range'],
  directionConfidences: ['low', 'medium', 'high'],
  modelPredictionStatus: 'pending',
  scenarioAssets: ['BTC', 'ETH'],
  sectionFields: marketAnalysisSectionFields,
  conclusionWrittenKeys: marketAnalysisConclusionFields.writtenKeys,
  topLevelKeys: TOP_LEVEL_KEYS,
  requiredOutputKeys: REQUIRED_TOP_LEVEL_KEYS,
  ...(directionRequired === undefined ? {} : { directionRequired }),
  unsafeOutput: { redactionToken: '[removed]', prohibitedPatterns: [], redactionMarker: 'REDACTED' },
  internalReasonCodes: [],
  probabilityCitation: {
    policyProbabilityMetric: 'unused-probability',
    defects: { absent: 'absent', conclusionPercentage: 'conclusion-pct', proseNumberNotInSnapshot: 'prose-pct' }
  },
  contentChecks: [],
  isMarketReactionFact: () => false
})

const evidence = { facts: [], evidenceRefs: [{ evidenceRefId: 'e1' }] }

const conclusion = (direction?: string): Record<string, unknown> => ({
  ...(direction === undefined ? {} : { direction }),
  summary: '别追多。',
  change: '持仓在增。',
  causalChain: '杠杆回补推高价格。',
  conditions: [],
  macro: null,
  evidenceStrength: null,
  dataGaps: []
})

const direction = (horizon: string, value: string): Record<string, unknown> => ({
  horizon, direction: value, rationale: '基于本次证据。', confidence: 'medium', evidenceRefIds: ['e1']
})

const outputOf = (options: Readonly<{ direction?: string; directions?: unknown[] }>): Record<string, unknown> => ({
  conclusion: conclusion(options.direction),
  knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
  scenarios: [],
  ...(options.directions === undefined ? {} : { directions: options.directions }),
  nextCatalysts: [], dataCaveats: [], evidenceRefs: ['e1']
})

const validate = (output: Record<string, unknown>, directionRequired?: boolean) =>
  validateAnalysisOutput(JSON.stringify(output), evidence, configOf(directionRequired))

describe('outputValidator：没有方向题的档（directionRequired=false）', () => {
  it('conclusion 不带 direction、顶层不带 directions 时通过，且不补出 direction/directions', () => {
    const result = validate(outputOf({}), false)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const value = result.value as { conclusion: Record<string, unknown>; directions?: unknown }
    expect('direction' in value.conclusion).toBe(false)
    expect('directions' in value).toBe(false)
  })

  it('directions 在但为空数组时通过；带完整三档且五词合法时也通过', () => {
    expect(validate(outputOf({ directions: [] }), false).ok).toBe(true)
    const full = validate(outputOf({
      direction: 'bullish',
      directions: [direction('short', 'bullish'), direction('medium', 'range'), direction('long', 'bearish')]
    }), false)
    expect(full.ok).toBe(true)
  })

  it('若仍写方向字段，脏值或非五词闭集仍被拒', () => {
    const badConclusion = validate(outputOf({ direction: 'sideways' }), false)
    expect(badConclusion).toMatchObject({ ok: false, rule: 'shape:conclusion' })
    const badAdvice = validate(outputOf({ directions: [direction('short', 'undecided'), direction('medium', 'range'), direction('long', 'bearish')] }), false)
    expect(badAdvice).toMatchObject({ ok: false, rule: 'analysis-direction-not-allowed' })
    const partial = validate(outputOf({ directions: [direction('short', 'bullish')] }), false)
    expect(partial).toMatchObject({ ok: false, rule: 'direction-horizons-incomplete' })
  })
})

describe('outputValidator：旧档行为不变', () => {
  it('缺省 directionRequired 时 conclusion.direction 与顶层 directions 仍必填', () => {
    const missingConclusionDirection = validate(outputOf({ direction: undefined, directions: [] }))
    expect(missingConclusionDirection).toMatchObject({ ok: false, rule: 'shape:conclusion' })
    const missingDirections = validate(outputOf({ direction: 'bullish' }))
    expect(missingDirections).toMatchObject({ ok: false, rule: 'shape:top-level:missing-directions' })
    const complete = validate(outputOf({
      direction: 'bullish',
      directions: [direction('short', 'bullish'), direction('medium', 'range'), direction('long', 'bearish')]
    }))
    expect(complete.ok).toBe(true)
  })
})
