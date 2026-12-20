import type { OpenInterestHistoryResult, OpenInterestWindow } from '@capabilities/derivatives/browser'
import type { CapitalConditionsSnapshotResult, FundingRateHistoryResult } from '@capabilities/intelligence/browser'
import { signalWindow, type ModuleSignal } from '@capabilities/briefing/browser'
import type { SignalWithWindow } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import type { MacroCalendarProviderObservation } from '@capabilities/event-watch'
import { firstSeenReleaseWindowMs } from '../analysis/significanceChangeMatcher'
import { calendarSurpriseSignals, calendarUnavailableSignals } from './calendarSurpriseSignals'
import { buildEtfFlowAnomalySignal, etfFlowAnomalyUnavailableSignals } from '@capabilities/funds-ledger/browser'
import { etfFlowAnomalyPolicy } from '@capabilities/funds-ledger/browser'
import { openInterestSignalsFromHistory } from './openInterestSignals'
import { fundingSignFlipSignalsFromHistory } from './fundingSignFlipSignals'

/**
 * The signal reads the dashboard will call, one per leg that can answer today.
 *
 * It owns no rule of its own: it asks the same `queryOpenInterestHistory` the panel asks, so the
 * chip and the mark are computed from one read and cannot describe different buckets. When Q-1b
 * lands its ETF leg and the calendar leg gets its baseline, they join this list — the shape is a
 * list of signals for one instant, not a per-module tree.
 */
/**
 * 形状与窗口配对已上移到 `@capabilities/shared-contracts`（2026-12-19）：
 * 这里只再导出并把模块 id 收窄回本产品的闭集，信号腿的定义仍留在产品。
 */
import type {
  ModuleSignalProducer as SharedModuleSignalProducer,
  ModuleSignalQuery as SharedModuleSignalQuery
} from '@capabilities/shared-contracts'
import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'

import { withRuleWindow } from '@capabilities/shared-contracts'

export { withRuleWindow }
export type ModuleSignalQuery = SharedModuleSignalQuery<ModuleSignalModuleId>
export type ModuleSignalProducer = SharedModuleSignalProducer<ModuleSignalModuleId>

export function createOpenInterestSignalQuery(deps: Readonly<{
  readHistory: (input: Readonly<{ asOf: string; window: OpenInterestWindow }>) => Promise<OpenInterestHistoryResult>
}>): ModuleSignalQuery {
  return {
    async query(input) {
      try {
        // 判定窗口固定 24 小时，不跟卡片页签：历史在图上，现状在标题旁。
        const reading = await deps.readHistory({ asOf: input.asOf, window: '24h' })
        return withRuleWindow(openInterestSignalsFromHistory(reading, input.asOf), 1)
      } catch {
        // A thrown read is a failed read, not a quiet market: it must reach the card as `unavailable`
        // instead of an empty list, which is what a reader would read as "nothing happened".
        return withRuleWindow(openInterestSignalsFromHistory({ state: 'unavailable', failureCode: 'open-interest-history-query-unavailable' }, input.asOf), 1)
      }
    }
  }
}

/**
 * 费率符号反转这条腿：读的就是费率卡那张表的结算点。
 *
 * 窗口是**两个结算点**（`amount: 2`），因为规则本身比较的就是相邻两点；多给几个点不会改变判定
 * （规则只看最后两点），但会让牌子上「这个窗口」与规则实际读的东西对不上。
 */
export function createFundingSignFlipSignalQuery(deps: Readonly<{
  readHistory: (input: Readonly<{ asOf: string }>) => Promise<FundingRateHistoryResult>
}>): ModuleSignalQuery {
  return {
    async query(input) {
      try {
        const reading = await deps.readHistory({ asOf: input.asOf })
        return withRuleWindow(fundingSignFlipSignalsFromHistory(reading, input.asOf), 2)
      } catch {
        // A failed read is reported as failed, not as a quiet market: an empty list would claim the
        // funding rate never flipped.
        return withRuleWindow(fundingSignFlipSignalsFromHistory(
          { state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' },
          input.asOf
        ), 2)
      }
    }
  }
}

/**
 * The ETF leg, read at one instant.
 *
 * Its input is the same capital-conditions snapshot the panel reads: the panel's five- and
 * twenty-day rows and this three-day rule come from one store read, so the chip and the table
 * cannot describe different days. The rule itself is not reimplemented here — this producer maps
 * the snapshot onto the rule's own input and returns what the rule says.
 *
 * A failed read is `unavailable`, never an empty list: "we could not look" and "nothing happened"
 * are different facts, and the chip has to be able to say the first one.
 */
export function createEtfFlowAnomalySignalQuery(deps: Readonly<{
  readSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
}>): ModuleSignalQuery {
  return {
    async query(input) {
      try {
        const snapshot = await deps.readSnapshot({ asOf: input.asOf })
        if (snapshot.state !== 'available' || snapshot.etf.state !== 'available') {
          return withRuleWindow(etfFlowAnomalyUnavailableSignals(input.asOf), etfFlowAnomalyPolicy.windowDays)
        }
        const etf = snapshot.etf
        return withRuleWindow((['btc', 'eth'] as const).flatMap(asset => {
          const signal = buildEtfFlowAnomalySignal({ asset, rows: etf[asset].rows, asOf: input.asOf })
          return signal ? [signal] : []
        }), etfFlowAnomalyPolicy.windowDays)
      } catch {
        return withRuleWindow(etfFlowAnomalyUnavailableSignals(input.asOf), etfFlowAnomalyPolicy.windowDays)
      }
    }
  }
}

/**
 * The calendar leg, read at one instant.
 *
 * Two things are deliberately not decided here. Which releases count as a surprise stays with
 * `providerReleaseSurprisePolicy`, and which of them is "this time's" stays with the same 24-hour
 * bound the analysis uses to call a release new — a first sync of a month must not replay three
 * weeks of surprises onto today's chip, and a second number for that bound is how the two would
 * drift apart.
 *
 * The baseline is `null` on purpose: this read has no previous snapshot to compare against, and
 * `providerReleaseSurprises` treats a missing baseline as "not judged yet" rather than as "changed".
 */
export function createCalendarSignalQuery(deps: Readonly<{
  readObservations: (input: Readonly<{ asOf: string }>) => Promise<readonly MacroCalendarProviderObservation[]>
}>): ModuleSignalQuery {
  return {
    async query(input) {
      try {
        const observations = await deps.readObservations({ asOf: input.asOf })
        const recent = observations.filter(observation => isRecentRelease(observation, input.asOf))
        return withRuleWindow(calendarSurpriseSignals({ observations: recent, previous: null, previousAsOf: null, asOf: input.asOf }), 1)
      } catch {
        // A failed read is reported as failed; an empty list would claim the market was quiet.
        return withRuleWindow(calendarUnavailableSignals(input.asOf), 1)
      }
    }
  }
}

/** The same window the analysis uses to decide a release is new, not a second number. */
function isRecentRelease(observation: MacroCalendarProviderObservation, asOf: string): boolean {
  const scheduledAt = Date.parse(observation.scheduledAt ?? '')
  if (!Number.isFinite(scheduledAt)) return false
  return Math.abs(Date.parse(asOf) - scheduledAt) <= firstSeenReleaseWindowMs
}
