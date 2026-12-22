import {
  appendVersioned,
  type PayloadMerge,
  type VersionedAppendOptions,
  type VersionedStorePort
} from '@platform/agent-hall/runtime/versionedAppend'

import type { WorkLogEntryInput } from '@platform/agent-hall/contracts/workLog'

/**
 * 「下一版」写入的两个薄包装（2026-12-18 W2b）。
 *
 * 机制在 `@platform/agent-hall/runtime/versionedAppend`；产品那个同名壳
 * （`askbot/workLogAppendNext`）的作用只是把 `merge` 省掉。能力包不能 import 产品文件，
 * 所以在这里保留同一签名——行为一字不差，调用方零改动。
 */
export function appendNextVersion(
  store: VersionedStorePort,
  entry: WorkLogEntryInput,
  options: VersionedAppendOptions = {}
): number | undefined {
  return appendVersioned(store, entry, () => entry.payload, options)
}

export function appendMergedVersion(
  store: VersionedStorePort,
  entry: WorkLogEntryInput,
  merge: PayloadMerge,
  options: VersionedAppendOptions = {}
): number | undefined {
  return appendVersioned(store, entry, merge, options)
}
