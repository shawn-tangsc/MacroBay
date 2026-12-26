import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { ROOSTER_ANALYSIS_IPC_METHODS } from '../shared/rooster/roosterAnalysis'
import {
  readRoosterRecords,
  readRoosterRevision,
  readRoosterToday,
  type RoosterReadDeps
} from './roosterReadModel'

const PRODUCT_ID = 'crypto'

function revisionInputOf(payload: unknown): Readonly<{ recordId: string; version: number }> | null {
  if (payload === null || typeof payload !== 'object') return null
  const recordId = (payload as { recordId?: unknown }).recordId
  const version = (payload as { version?: unknown }).version
  if (typeof recordId !== 'string' || recordId === '') return null
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return null
  return { recordId, version }
}

export function registerRoosterAnalysisIpc(
  register: ProductIpcRegistrar,
  deps: RoosterReadDeps,
  requestRefresh?: () => Promise<{ state: 'queued' } | { state: 'not-allowed'; reasonCode: string } | { state: 'unavailable'; reasonCode: string }>
): void {
  register(PRODUCT_ID, ROOSTER_ANALYSIS_IPC_METHODS.today, async () => readRoosterToday(deps))
  register(PRODUCT_ID, ROOSTER_ANALYSIS_IPC_METHODS.revision, async (payload) => {
    const input = revisionInputOf(payload)
    if (input === null) return null
    return readRoosterRevision(deps, input)
  })
  register(PRODUCT_ID, ROOSTER_ANALYSIS_IPC_METHODS.records, async (payload) => {
    const query = payload !== null && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
    return readRoosterRecords(deps, {
      ...((query.instrument === 'btc' || query.instrument === 'eth') ? { instrument: query.instrument } : {}),
      ...((query.direction === 'bullish' || query.direction === 'bearish' || query.direction === 'range' || query.direction === 'no-call') ? { direction: query.direction } : {}),
      ...((query.status === 'pending-review' || query.status === 'invalidated' || query.status === 'expired') ? { status: query.status } : {}),
      ...(typeof query.cursor === 'string' && query.cursor !== '' ? { cursor: query.cursor } : {}),
      ...(typeof query.limit === 'number' ? { limit: query.limit } : {})
    })
  })
  register(PRODUCT_ID, ROOSTER_ANALYSIS_IPC_METHODS.refresh, async () => {
    if (requestRefresh === undefined) return { state: 'unavailable', reasonCode: 'refresh-not-wired' }
    try {
      return await requestRefresh()
    } catch {
      return { state: 'unavailable', reasonCode: 'refresh-failed' }
    }
  })
}
