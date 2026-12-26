import type { StatusPillTone } from '@platform/ui/components/status-pill'

import type {
  RoosterConfidence,
  RoosterDirection,
  RoosterIntradayStandingView,
  RoosterVerdictStatus
} from './roosterAnalysis'

export function directionTone(direction: RoosterDirection): StatusPillTone {
  switch (direction) {
    case 'bullish': return 'ok'
    case 'bearish': return 'bad'
    case 'range': return 'info'
    case 'no-call': return 'muted'
  }
}

export function verdictStatusTone(status: RoosterVerdictStatus): StatusPillTone {
  switch (status) {
    case 'invalidated': return 'bad'
    case 'expired': return 'muted'
    case 'pending-review': return 'info'
  }
}

export function confidenceTone(confidence: RoosterConfidence): StatusPillTone {
  switch (confidence) {
    case 'high': return 'ok'
    case 'medium': return 'info'
    case 'low': return 'warn'
  }
}

export function standingTone(verdict: RoosterIntradayStandingView['verdict']): StatusPillTone {
  switch (verdict) {
    case 'holds': return 'ok'
    case 'not-holds': return 'bad'
    case 'unclear': return 'warn'
  }
}

/** 置信理由：原因码 → 文案键。缺域数 / 支持反对数由读模型给。 */
export type RoosterConfidenceReason = Readonly<{ key: string; params: Readonly<Record<string, string>> }>

export function confidenceReasonKeys(call: Readonly<{
  confidenceReasonCodes: readonly string[]
  confidenceMissingDomains?: number
  confidenceSupportDomains?: number
  confidenceOpposeDomains?: number
}>): readonly RoosterConfidenceReason[] {
  return call.confidenceReasonCodes.map((code): RoosterConfidenceReason => {
    switch (code) {
      case 'aligned-and-complete': return { key: 'alignedComplete', params: {} }
      case 'direction-opposite': return { key: 'directionOpposite', params: {} }
      case 'missing-domains': return { key: 'missingDomains', params: { n: String(call.confidenceMissingDomains ?? 0) } }
      case 'inconsistent': return { key: 'inconsistent', params: {} }
      case 'support-oppose': return {
        key: 'supportOppose',
        params: { support: String(call.confidenceSupportDomains ?? 0), oppose: String(call.confidenceOpposeDomains ?? 0) }
      }
      case 'few-support': return { key: 'fewSupport', params: { n: String(call.confidenceSupportDomains ?? 0) } }
      case 'oppose-not-less': return { key: 'opposeNotLess', params: {} }
      default: return { key: code, params: {} }
    }
  })
}
