/**
 * 酉鸡 · 渲染层读口 client（完整分析 / 往期定调 / 手动重新判断）。
 *
 * 经平台 `invokeRegisteredMethod` 走产品 IPC；调用失败或答复形状不对一律回 `unavailable`，
 * 不当空态、不造数。
 */
import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import {
  ROOSTER_ANALYSIS_IPC_METHODS,
  type RoosterRecordsQuery,
  type RoosterRecordsView,
  type RoosterRefreshView,
  type RoosterRevisionRequest,
  type RoosterRevisionView,
  type RoosterTodayView
} from './roosterAnalysis'

type Invoke = (method: string, payload?: unknown) => Promise<unknown>

const unavailableToday: RoosterTodayView = Object.freeze({ state: 'unavailable', reasonCode: 'invoke-failed' })
const unavailableRevision = (reasonCode: string): RoosterRevisionView => ({
  recordId: '',
  version: 0,
  latestVersion: 0,
  versions: [],
  scheduledFor: '',
  publishedAt: '',
  dataCutoff: '',
  manualRefresh: false,
  canRefresh: false,
  generating: false,
  snapshot: { id: '', sha256: '' },
  calls: [],
  mainline: { state: 'unavailable', links: [], dominantDriver: null, impacts: [], reasonCode },
  tape: { state: 'unavailable', reasonCode },
  meeting: { state: 'unavailable', reasonCode },
  readings: { state: 'unavailable', reasonCode },
  charts: { state: 'unavailable', reasonCode },
  intraday: { state: 'unavailable', reasonCode },
  reviewSummary: { state: 'unavailable', reasonCode },
  missingData: [],
  diff: null
})

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasState(value: unknown, allowed: readonly string[]): value is { state: string } {
  return isObject(value) && typeof value.state === 'string' && allowed.includes(value.state)
}

export function createRoosterClient(invoke: Invoke = invokeRegisteredMethod) {
  const call = async <T,>(method: string, payload: unknown, check: (raw: unknown) => boolean, fallback: T): Promise<T> => {
    try {
      const raw = await invoke(method, payload)
      return check(raw) ? (raw as T) : fallback
    } catch {
      return fallback
    }
  }
  return {
    today(): Promise<RoosterTodayView> {
      return call(
        ROOSTER_ANALYSIS_IPC_METHODS.today,
        {},
        (raw) => hasState(raw, ['not-yet', 'failed', 'unavailable', 'published']),
        unavailableToday
      )
    },
    revision(request: RoosterRevisionRequest): Promise<RoosterRevisionView> {
      return call(
        ROOSTER_ANALYSIS_IPC_METHODS.revision,
        request,
        (raw) => isObject(raw) && typeof raw.recordId === 'string' && typeof raw.version === 'number',
        unavailableRevision('invoke-failed')
      )
    },
    records(query: RoosterRecordsQuery): Promise<RoosterRecordsView> {
      return call(
        ROOSTER_ANALYSIS_IPC_METHODS.records,
        query,
        (raw) => hasState(raw, ['available', 'empty', 'unavailable']),
        { state: 'unavailable', reasonCode: 'invoke-failed' } as RoosterRecordsView
      )
    },
    refresh(): Promise<RoosterRefreshView> {
      return call(
        ROOSTER_ANALYSIS_IPC_METHODS.refresh,
        {},
        (raw) => hasState(raw, ['queued', 'not-allowed', 'unavailable']),
        { state: 'unavailable', reasonCode: 'invoke-failed' } as RoosterRefreshView
      )
    }
  }
}

export const roosterClient = createRoosterClient()
export type RoosterClient = ReturnType<typeof createRoosterClient>
