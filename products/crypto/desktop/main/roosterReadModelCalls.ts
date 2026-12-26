/**
 * 酉鸡 · 产品读模型：逐只定调与和上次比。
 */
import {
  conditionSentenceOf,
  observedValueLabelOf,
  verdictStatusOf,
  type ConditionSentenceLanguage
} from '@capabilities/market-open/browser'
import type { RecordRevision } from '@capabilities/market-open/browser'

import type { RoosterCallView } from '../shared/rooster/roosterAnalysis'
import {
  levelsOf,
  modelNoCallText,
  noCallCodeOf,
  type InvalidationCheckShape,
  type InvalidationEventShape
} from './roosterReadModelShapes'
import { fallbackChangeText, readableSources } from './roosterReadModelLabels'

export function mapCalls(
  revision: RecordRevision,
  previous: RecordRevision | null,
  previousUnreadable: boolean,
  invalidations: readonly InvalidationEventShape[],
  checks: readonly InvalidationCheckShape[],
  language: ConditionSentenceLanguage,
  now: string,
  sourceByRef: ReadonlyMap<string, string>
): readonly RoosterCallView[] {
  return revision.instruments.map((instrument): RoosterCallView => {
    const main = instrument.horizons.find((horizon) => horizon.horizon === '24h')
    const h7 = instrument.horizons.find((horizon) => horizon.horizon === '7d')
    const h30 = instrument.horizons.find((horizon) => horizon.horizon === '30d')
    if (main === undefined) throw new Error('market-open revision missing 24h horizon')
    const event = invalidations.find((entry) => entry.instrument === instrument.instrument && entry.horizon === '24h')
    const status = verdictStatusOf({
      expiresAt: main.expiresAt,
      invalidated: event !== undefined,
      now
    })
    const levels = levelsOf(instrument)
    const invalidation = main.invalidation.map((entry, index) => {
      const check = checks.find((candidate) => candidate.instrument === instrument.instrument && candidate.conditionIndex === index)
      const notYet = check?.reasonCode === 'close-not-yet' || check?.reasonCode === 'reading-not-yet'
      return {
        sentence: conditionSentenceOf(entry as never, levels, language),
        ...(check === undefined || notYet ? {} : {
          checkState: check.state === 'undetermined' ? 'undetermined' as const : 'pending' as const,
          ...(check.reasonCode === undefined ? {} : { checkReasonCode: check.reasonCode })
        })
      }
    })
    const triggeredCondition = event === undefined ? undefined : main.invalidation[event.conditionIndex]
    const triggered = event === undefined ? null : {
      triggeredAt: event.triggeredAt,
      sentence: triggeredCondition === undefined
        ? ''
        : conditionSentenceOf(triggeredCondition as never, levels, language),
      observedValue: event.observedValue,
      observedAt: event.observedAt,
      observedKind: triggeredCondition?.condition.kind === 'price' ? 'price' as const : 'reading' as const,
      observedText: (event.readable?.[language]?.observed)
        ?? observedValueLabelOf(
          triggeredCondition?.condition.kind === 'price'
            ? (event.confirmation === '1h-close' || event.confirmation === 'utc-day-close' ? event.confirmation : 'quote')
            : 'reading',
          event.observedValue,
          language
        )
    }
    const previousInstrument = previous?.instruments.find((entry) => entry.instrument === instrument.instrument)
    const previousMain = previousInstrument?.horizons.find((horizon) => horizon.horizon === '24h')
    const change = instrument.changeSinceLast
    let changeSinceLast: RoosterCallView['changeSinceLast']
    if (change?.state === 'present') {
      const previousDirection = previousMain?.direction
      const flipped = previousDirection !== undefined && previousDirection !== main.direction
      if (flipped && previousDirection !== undefined) {
        changeSinceLast = {
          kind: 'flip',
          text: change.why !== '' ? change.why : fallbackChangeText('flip', previousDirection, main.direction, language),
          previousDirection,
          currentDirection: main.direction
        }
      } else {
        changeSinceLast = {
          kind: 'hold',
          text: change.why !== '' ? change.why : fallbackChangeText('hold', previousDirection, main.direction, language),
          allocationChanged: change.changed.includes('allocation')
        }
      }
    } else if (change?.state === 'unreadable') {
      changeSinceLast = { kind: 'unread' }
    } else if (previousUnreadable) {
      changeSinceLast = { kind: 'unread' }
    } else if (previous === null) {
      changeSinceLast = { kind: 'first' }
    } else if (previousMain !== undefined) {
      changeSinceLast = previousMain.direction === main.direction
        ? { kind: 'hold', text: fallbackChangeText('hold', previousMain.direction, main.direction, language), allocationChanged: false }
        : {
          kind: 'flip',
          text: fallbackChangeText('flip', previousMain.direction, main.direction, language),
          previousDirection: previousMain.direction,
          currentDirection: main.direction
        }
    } else {
      changeSinceLast = { kind: 'unread' }
    }
    const missingDomains = instrument.confidenceReasons.find((reason) => reason.code === 'missing-domains')?.missingDomains
    const supportDomains = instrument.confidenceReasons.find((reason) => typeof reason.supportDomains === 'number')?.supportDomains
    const opposeDomains = instrument.confidenceReasons.find((reason) => typeof reason.opposeDomains === 'number')?.opposeDomains
    return {
      instrument: instrument.instrument,
      symbol: instrument.priceBasis.symbol,
      priceBasis: { kind: instrument.priceBasis.kind, quoteCurrency: instrument.priceBasis.quoteCurrency },
      startPrice: instrument.startPrice ?? null,
      direction24h: main.direction,
      allocation24h: main.allocation,
      noCallReason24h: modelNoCallText(main.noCallReason),
      noCallReason24hCode: noCallCodeOf(main.noCallReason),
      direction7d: h7?.direction ?? 'no-call',
      direction30d: h30?.direction ?? 'no-call',
      confidence: instrument.confidence,
      confidenceReasonCodes: instrument.confidenceReasons.map((reason) => reason.code),
      ...(missingDomains === undefined ? {} : { confidenceMissingDomains: missingDomains }),
      ...(supportDomains === undefined ? {} : { confidenceSupportDomains: supportDomains }),
      ...(opposeDomains === undefined ? {} : { confidenceOpposeDomains: opposeDomains }),
      keyLevels: {
        above: instrument.keyLevels.above === null ? null : { price: instrument.keyLevels.above.price, basis: instrument.keyLevels.above.basis, observedAt: instrument.keyLevels.above.observedAt },
        below: instrument.keyLevels.below === null ? null : { price: instrument.keyLevels.below.price, basis: instrument.keyLevels.below.basis, observedAt: instrument.keyLevels.below.observedAt }
      },
      invalidation,
      status,
      statusDetail: triggered,
      why: instrument.why.text,
      watchpoints: instrument.horizons.flatMap((horizon) =>
        horizon.watchpoints.map((point) => ({ horizon: horizon.horizon, text: point.text, windowEnd: point.windowEnd }))
      ),
      counterEvidence: instrument.counterEvidence === undefined
        ? null
        : { text: instrument.counterEvidence.text, sources: readableSources(instrument.counterEvidence.readingRefs, language, sourceByRef) },
      weighBack: instrument.weighBack ?? null,
      flipConditions: (instrument.flipConditions ?? []).map((condition) => ({
        text: condition.text,
        toDirection: condition.toDirection,
        sources: readableSources(condition.readingRefs, language, sourceByRef)
      })),
      changeSinceLast,
      comparison: previousMain === undefined || previousInstrument === undefined
        ? null
        : {
          previous: {
            direction24h: previousMain.direction,
            allocation24h: previousMain.allocation,
            upper: previousInstrument.keyLevels.above?.price ?? null,
            lower: previousInstrument.keyLevels.below?.price ?? null,
            why: previousInstrument.why.text
          },
          current: {
            direction24h: main.direction,
            allocation24h: main.allocation,
            upper: instrument.keyLevels.above?.price ?? null,
            lower: instrument.keyLevels.below?.price ?? null,
            why: instrument.why.text
          }
        },
      expiresAt: {
        '24h': main.expiresAt,
        '7d': h7?.expiresAt ?? main.expiresAt,
        '30d': h30?.expiresAt ?? main.expiresAt
      }
    }
  })
}
