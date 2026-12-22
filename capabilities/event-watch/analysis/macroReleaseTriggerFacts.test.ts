import { describe, expect, it } from 'vitest'

import { macroReleaseTriggerFactsVerdict } from './macroReleaseTriggerFacts'

/**
 * 宏观发布档的触发判据（R44）：语义（引用那场发布）+ 覆盖（三条读数进输出），同一个码。
 *
 * 判据只读结构化引用：论证区的证据引用看「这场发布被引用」，factId 位置（knownFacts /
 * marketReaction.factIds）看「三条读数都进了输出」。不改「登记不算回答」那条原则——覆盖是形状判据。
 */
const eventKey = 'US.CPI.RELEASE.2026-M08'
const ref = `macro-calendar:official:${eventKey}`
const fact = (metric: string, factId: string) => ({ factId, metric, evidenceRefId: ref })

const facts = [
  fact('actual', 'mi-fact-macro-economic-indicator-actual-US-CPI-RELEASE-2026-M08'),
  fact('consensus', 'mi-fact-macro-economic-indicator-consensus-US-CPI-RELEASE-2026-M08'),
  fact('previous', 'mi-fact-macro-economic-indicator-previous-US-CPI-RELEASE-2026-M08'),
  fact('scheduled-at', 'mi-fact-macro-economic-indicator-scheduled-at-US-CPI-RELEASE-2026-M08'),
  { factId: 'mi-fact-rates', metric: 'us10y', evidenceRefId: 'query:rates' }
]
const actualId = facts[0]!.factId
const consensusId = facts[1]!.factId
const previousId = facts[2]!.factId

const trigger = { moduleId: 'macro-calendar' as const, triggerKey: 'signal.macro-calendar.release-initial', triggerEventKey: eventKey }

function output(input: Readonly<{ reasoningRefs?: readonly string[]; knownFactIds?: readonly string[]; reactionFactIds?: readonly string[] }>) {
  return {
    transmissionHypotheses: input.reasoningRefs === undefined ? [] : [{ evidenceRefIds: [...input.reasoningRefs] }],
    marketReaction: input.reactionFactIds === undefined ? [] : [{ factIds: [...input.reactionFactIds], evidenceRefIds: [] }],
    supportingEvidence: [],
    counterEvidence: [],
    directions: [],
    nextCatalysts: [],
    knownFacts: (input.knownFactIds ?? []).map(factId => ({ factId, evidenceRefIds: [ref] }))
  }
}

describe('macro release trigger facts verdict', () => {
  it('passes when the release is cited and all three readings are in fact positions', () => {
    expect(macroReleaseTriggerFactsVerdict(
      output({ reasoningRefs: [ref], knownFactIds: [actualId, consensusId, previousId] }),
      facts, trigger
    )).toEqual({ kind: 'cited' })
  })

  it('accepts a reading placed by marketReaction factIds too', () => {
    // 覆盖判据认「任何一个接收 factId 的位置」：knownFacts 与 marketReaction.factIds 都算。
    expect(macroReleaseTriggerFactsVerdict(
      output({ reasoningRefs: [ref], knownFactIds: [actualId, previousId], reactionFactIds: [consensusId] }),
      facts, trigger
    )).toEqual({ kind: 'cited' })
  })

  it('names the reading that never reaches the output', () => {
    expect(macroReleaseTriggerFactsVerdict(
      output({ reasoningRefs: [ref], knownFactIds: [actualId, previousId] }),
      facts, trigger
    )).toEqual({ kind: 'missing', detail: 'missing:consensus' })
  })

  it('names all three when none of them reaches the output', () => {
    expect(macroReleaseTriggerFactsVerdict(output({ reasoningRefs: [ref] }), facts, trigger))
      .toEqual({ kind: 'missing', detail: 'missing:actual,consensus,previous' })
  })

  it('refuses an argument that never cites the release itself', () => {
    expect(macroReleaseTriggerFactsVerdict(
      output({ reasoningRefs: ['query:rates'], knownFactIds: [actualId, consensusId, previousId] }),
      facts, trigger
    )).toEqual({ kind: 'missing', detail: `release-event:${eventKey}` })
  })

  it('does not judge a release whose expectation never existed', () => {
    // 没有预期时投影不出 consensus 事实（改挂 caveat）：记不适用、写明，不拒。
    const withoutConsensus = facts.filter(entry => entry.metric !== 'consensus')
    expect(macroReleaseTriggerFactsVerdict(output({ reasoningRefs: [ref] }), withoutConsensus, trigger))
      .toEqual({ kind: 'not-applicable', note: { rule: 'analysis-macro-release-missing-field', reasonCode: 'macro-release-consensus-absent' } })
  })

  it('says so when the snapshot carried no facts for the release at all', () => {
    expect(macroReleaseTriggerFactsVerdict(output({}), [{ factId: 'x', metric: 'us10y', evidenceRefId: 'query:rates' }], trigger))
      .toEqual({ kind: 'not-applicable', note: { rule: 'analysis-macro-release-missing-field', reasonCode: 'macro-release-event-facts-absent' } })
  })

  it('leaves other lines alone, and old runs without an event key', () => {
    expect(macroReleaseTriggerFactsVerdict(output({}), facts, { moduleId: 'capital', triggerKey: 'signal.capital.x' })).toEqual({ kind: 'cited' })
    expect(macroReleaseTriggerFactsVerdict(output({}), facts, { ...trigger, triggerEventKey: undefined })).toEqual({ kind: 'cited' })
  })
})
