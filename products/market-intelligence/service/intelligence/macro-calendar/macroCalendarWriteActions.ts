import type {
  DashboardSourceConnectionResult,
  MacroCalendarProviderActionResult,
  MacroEconomicCalendarManualValueResult,
  MacroEconomicCalendarReleaseTimeResult,
  ManualBlsIcsImportResult,
  ManualBlsIcsPreview,
  RefreshBlsEmploymentReleaseResult,
  RefreshFedFomcDecisionResult,
  SyncBlsScheduleAndValuesResult
} from '../../../contracts/macro/economicCalendarQueryContracts'
import type { BlsEmploymentMvpRefreshService } from './bls-employment-refresh/blsEmploymentMvpRefreshService'
import { isBlsOfficialCalendarUnavailable } from './bls-schedule-catch-up/blsOfficialCalendarAvailability'
import type { BlsScheduleAndValuesSyncWorkflow } from './bls-schedule-catch-up/blsScheduleAndLatestValuesSyncWorkflow'
import type { ManualBlsIcsImportService } from './bls-ics-manual/blsManualIcsImportService'
import type { FedFomcManualRefreshService } from './fed-statements/fedFomcManualRefreshService'
import type { MacroCalendarProviderSettingsService } from './macroCalendarProviderSettingsService'
import type {
  MacroCalendarReleaseTimeOverrideCache,
  MacroCalendarReleaseTimeOverrideStore
} from './macroCalendarReleaseTimeOverrideStore'
import type { MacroCalendarValueOverrideStore, MacroCalendarValueOverrides } from './macroCalendarValueOverrideStore'
import { calendarValueKey } from './macroCalendarManualValues'
import {
  dashboardConnectionUnavailable,
  isClearManualValueInput,
  isClearReleaseTimeInput,
  isProviderInput,
  isReleaseTimeInput,
  isSaveProviderInput,
  isSetManualValueInput,
  providerUnavailableAction,
  safeBlsEmploymentRefresh,
  safeBlsEmploymentSchedule,
  safeDashboardConnection,
  safeFedFomcRefresh,
  safeManualImport,
  safeManualPreview,
  safeProviderAction
} from './macroCalendarResultGuards'

export type MacroCalendarWriteConnection = {
  testProviderConnection?: (providerId: unknown) => unknown
  /** The reader's own release times: the durable store, and the synchronous view queries read. */
  releaseTimeOverrides?: MacroCalendarReleaseTimeOverrideCache
  releaseTimeOverrideStore?: MacroCalendarReleaseTimeOverrideStore
  /** The reader's own consensus / actual numbers: the durable store, and the view queries read. */
  valueOverrides?: MacroCalendarValueOverrides
  valueOverrideStore?: MacroCalendarValueOverrideStore
}

export type MacroCalendarWriteDependencies = {
  manualBlsIcs: ManualBlsIcsImportService
  providerSettings?: MacroCalendarProviderSettingsService
  connection?: MacroCalendarWriteConnection
  blsEmploymentRefresh?: BlsEmploymentMvpRefreshService
  blsEmploymentSchedule?: BlsScheduleAndValuesSyncWorkflow
  fedFomcRefresh?: FedFomcManualRefreshService
}

/**
 * The one implementation of every calendar write.
 *
 * `registerMacroEconomicCalendarIpc` and the agent facade both call this factory,
 * so the two surfaces cannot drift on validation, cache application, or on what a
 * domain rejection looks like. A rejected release-time pair and a failed provider
 * action keep their result shapes; neither is converted into an exception.
 */
export type MacroCalendarWriteActions = {
  saveProviderProfile(payload: unknown): Promise<MacroCalendarProviderActionResult>
  runProviderNow(payload: unknown): Promise<MacroCalendarProviderActionResult>
  testProviderConnection(payload: unknown): Promise<DashboardSourceConnectionResult>
  setReleaseTime(payload: unknown): Promise<MacroEconomicCalendarReleaseTimeResult>
  clearReleaseTime(payload: unknown): Promise<MacroEconomicCalendarReleaseTimeResult>
  setManualValue(payload: unknown): Promise<MacroEconomicCalendarManualValueResult>
  clearManualValue(payload: unknown): Promise<MacroEconomicCalendarManualValueResult>
  refreshBlsEmployment(payload: unknown): Promise<RefreshBlsEmploymentReleaseResult>
  refreshFedFomc(payload: unknown): Promise<RefreshFedFomcDecisionResult>
  syncBlsSchedule(payload: unknown): Promise<SyncBlsScheduleAndValuesResult>
  previewManualIcs(payload: unknown): Promise<ManualBlsIcsPreview>
  importManualIcs(payload: unknown): Promise<ManualBlsIcsImportResult>
}

export function createMacroCalendarWriteActions(
  deps: MacroCalendarWriteDependencies
): MacroCalendarWriteActions {
  return {
    async saveProviderProfile(payload) {
      if (!deps.providerSettings || !isSaveProviderInput(payload)) return providerUnavailableAction()
      return safeProviderAction(() => deps.providerSettings!.saveProfile(payload), payload.providerId)
    },
    async runProviderNow(payload) {
      if (!deps.providerSettings || !isProviderInput(payload)) return providerUnavailableAction()
      return safeProviderAction(() => deps.providerSettings!.runProviderNow(payload.providerId), payload.providerId)
    },
    async testProviderConnection(payload) {
      if (!isProviderInput(payload) || !deps.connection?.testProviderConnection) return dashboardConnectionUnavailable()
      return safeDashboardConnection(() => deps.connection!.testProviderConnection!(payload.providerId))
    },
    async setReleaseTime(payload) {
      const store = deps.connection?.releaseTimeOverrideStore
      const cache = deps.connection?.releaseTimeOverrides
      if (!store || !isReleaseTimeInput(payload)) return { state: 'rejected' }
      try {
        const saved = await store.set({ ...payload, updatedAt: new Date().toISOString() })
        if (!saved) return { state: 'rejected' }
        // The synchronous calendar view reads the cache, not the store; an edit that skipped
        // `apply` would be durable and invisible until the next process start.
        cache?.apply(saved)
        return { state: 'saved', scheduledAt: saved.scheduledAt, scheduledDate: saved.scheduledDate }
      } catch {
        return { state: 'rejected' }
      }
    },
    /**
     * 读者自己填的两个数。写成功才动内存视图：写失败要说 `rejected`，绝不能让界面以为存上了。
     * 两侧都空在这条路上就是「清除」（store 不落空对象），所以返回 `cleared` 而不是 `saved`。
     */
    async setManualValue(payload) {
      const store = deps.connection?.valueOverrideStore
      const cache = deps.connection?.valueOverrides
      if (!store || !isSetManualValueInput(payload)) return { state: 'rejected' }
      // 身份三段由服务端拼成键：分隔符不上线，拼法只有 `calendarValueKey` 一处。
      const valueKey = calendarValueKey(payload)
      if (valueKey === undefined) return { state: 'rejected' }
      try {
        const result = await store.set({
          valueKey,
          ...(payload.consensus === undefined ? {} : { consensus: payload.consensus }),
          ...(payload.actual === undefined ? {} : { actual: payload.actual }),
          updatedAt: new Date().toISOString()
        })
        if (result.state === 'rejected') return { state: 'rejected' }
        if (result.state === 'cleared') {
          cache?.remove(valueKey)
          return { state: 'cleared' }
        }
        // The synchronous calendar view reads the cache, not the store: a write that skipped
        // `apply` would be durable and invisible until the next process start.
        cache?.apply(result.override)
        return { state: 'saved' }
      } catch {
        return { state: 'rejected' }
      }
    },
    async clearManualValue(payload) {
      const store = deps.connection?.valueOverrideStore
      if (!store || !isClearManualValueInput(payload)) return { state: 'rejected' }
      const valueKey = calendarValueKey(payload)
      if (valueKey === undefined) return { state: 'rejected' }
      try {
        const cleared = await store.clear(valueKey)
        // Clearing an event nobody edited is not an error: the row keeps showing what it showed.
        if (cleared) deps.connection?.valueOverrides?.remove(valueKey)
        return { state: 'cleared' }
      } catch {
        return { state: 'rejected' }
      }
    },
    async clearReleaseTime(payload) {
      const store = deps.connection?.releaseTimeOverrideStore
      if (!store || !isClearReleaseTimeInput(payload)) return { state: 'rejected' }
      try {
        const cleared = await store.clear(payload.eventKey)
        if (cleared) deps.connection?.releaseTimeOverrides?.remove(payload.eventKey)
        // Clearing an event nobody edited is not an error: the row simply keeps showing what it showed.
        return { state: 'cleared' }
      } catch {
        return { state: 'rejected' }
      }
    },
    /**
     * BLS 手动入口：不可用时**立刻返回「读不到」，不发请求**。
     *
     * 留一个点了必然失败的入口，就是把「8 次失败」换成「每次点击都失败」；而返回一个假的成功
     * 更糟。理由与自动同步停用同源（`blsOfficialCalendarAvailability.ts`）。
     */
    refreshBlsEmployment: (payload) => isBlsOfficialCalendarUnavailable()
      ? Promise.resolve({ state: 'unavailable' as const })
      : safeBlsEmploymentRefresh(deps.blsEmploymentRefresh, payload),
    refreshFedFomc: (payload) => safeFedFomcRefresh(deps.fedFomcRefresh, payload),
    syncBlsSchedule: (payload) => isBlsOfficialCalendarUnavailable()
      ? Promise.resolve({ state: 'unavailable' as const })
      : safeBlsEmploymentSchedule(deps.blsEmploymentSchedule, payload),
    async previewManualIcs(payload) {
      return safeManualPreview(() => deps.manualBlsIcs.preview(payload))
    },
    async importManualIcs(payload) {
      return safeManualImport(() => deps.manualBlsIcs.import(payload))
    }
  }
}
