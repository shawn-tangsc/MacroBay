/**
 * 「写下一版」的产品薄壳：机制已搬 `@platform/agent-hall/runtime/versionedAppend`。
 * 签名保持原样（`workLog` store 作为第一参），所以 6 处调用方零改动。
 */
import {
  appendVersioned,
  nextRevisionOfFrom,
  type LatestPayload,
  type PayloadMerge,
  type VersionedStorePort
} from '@platform/agent-hall/runtime/versionedAppend'

import type { WorkLogEntryInput } from '../../../contracts/workLog'

export type { LatestPayload, PayloadMerge }

type AppendLike = VersionedStorePort

export function nextRevisionOf(workLog: Pick<VersionedStorePort, 'detail'>, workKey: string, fallback: number): number {
  return nextRevisionOfFrom(workLog, workKey, fallback)
}

export function appendNextVersion(
  workLog: AppendLike,
  entry: WorkLogEntryInput,
  options: Readonly<{
    fallbackRevision?: number
    log?: (event: string, fields?: Readonly<Record<string, unknown>>) => void
    throwOnFailure?: boolean
  }> = {}
): number | undefined {
  return appendVersioned(workLog, entry, () => entry.payload, options)
}

export function appendMergedVersion(
  workLog: AppendLike,
  entry: WorkLogEntryInput,
  merge: PayloadMerge,
  options: Readonly<{
    fallbackRevision?: number
    log?: (event: string, fields?: Readonly<Record<string, unknown>>) => void
    throwOnFailure?: boolean
  }> = {}
): number | undefined {
  return appendVersioned(workLog, entry, merge, options)
}
