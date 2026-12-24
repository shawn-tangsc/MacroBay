import type { RawIntelligenceRecord } from '../schema/intelligenceRecord'

export type RawRecordDeleteResult = Readonly<{
  deletedIds: readonly string[]
  deletedPayloadFiles: number
  skippedIds: readonly string[]
}>

/** 按 rawRecordId 取删除前要备份的行（只返回存在的；顺序按入参去重后）。 */
export function listRawRecordsForRemoval(
  records: ReadonlyMap<string, RawIntelligenceRecord>,
  ids: readonly string[]
): RawIntelligenceRecord[] {
  const seen = new Set<string>()
  const found: RawIntelligenceRecord[] = []
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    const record = records.get(id)
    if (record !== undefined) found.push(record)
  }
  return found
}

/**
 * 按 rawRecordId 精确删除（r55 博主帖价值门槛的 drop 清理，2026-12-25）：
 * - 只删入参命中的行，不动其它来源；移出去重索引（让同一帖子能重新入）；
 * - payload 文件只在没有任何剩余记录引用同一 fileRef / 同一 payloadHash 时回收；
 * - 先写盘再删原文文件；写盘失败就回滚内存、不删文件；重复删返回 0，幂等。
 */
export function deleteRawRecordsByIdsFromState(
  input: Readonly<{
    records: Map<string, RawIntelligenceRecord>
    dedupeIndex: Map<string, string>
    persist: (options: Readonly<{ allowRecordDecrease: 'explicit-delete' }>) => void
    deletePayload?: (fileRef: string) => number | undefined
  }>,
  ids: readonly string[],
  options: Readonly<{ allowRecordDecrease: 'explicit-delete' }>
): RawRecordDeleteResult {
  if (options.allowRecordDecrease !== 'explicit-delete') {
    throw new Error('deleteRawRecordsByIds requires allowRecordDecrease: explicit-delete')
  }
  const removed: Array<Readonly<{ record: RawIntelligenceRecord; dedupeKey: string }>> = []
  const deletedIds: string[] = []
  const skippedIds: string[] = []
  const seen = new Set<string>()
  for (const rawRecordId of ids) {
    if (seen.has(rawRecordId)) {
      skippedIds.push(rawRecordId)
      continue
    }
    seen.add(rawRecordId)
    const record = input.records.get(rawRecordId)
    if (record === undefined) {
      skippedIds.push(rawRecordId)
      continue
    }
    const dedupeKey = `${record.sourceId}:${record.sourceDedupeKey}`
    removed.push({ record, dedupeKey })
    deletedIds.push(rawRecordId)
    input.records.delete(rawRecordId)
    if (input.dedupeIndex.get(dedupeKey) === rawRecordId) input.dedupeIndex.delete(dedupeKey)
  }
  if (removed.length === 0) {
    return Object.freeze({ deletedIds: Object.freeze([]), deletedPayloadFiles: 0, skippedIds: Object.freeze(skippedIds) })
  }
  try {
    input.persist({ allowRecordDecrease: 'explicit-delete' })
  } catch (error) {
    for (const entry of removed) {
      input.records.set(entry.record.rawRecordId, entry.record)
      input.dedupeIndex.set(entry.dedupeKey, entry.record.rawRecordId)
    }
    throw error
  }

  const referencedRefs = new Set<string>()
  const referencedHashes = new Set<string>()
  for (const record of input.records.values()) {
    if (record.payloadFileRef !== undefined) referencedRefs.add(record.payloadFileRef)
    if (record.payloadHash !== undefined) referencedHashes.add(record.payloadHash)
  }
  const deletedRefs = new Set<string>()
  let deletedPayloadFiles = 0
  if (input.deletePayload !== undefined) {
    for (const { record } of removed) {
      const ref = record.payloadFileRef
      if (ref === undefined || deletedRefs.has(ref)) continue
      if (referencedRefs.has(ref)) continue
      if (record.payloadHash !== undefined && referencedHashes.has(record.payloadHash)) continue
      const freed = input.deletePayload(ref)
      if (freed === undefined) continue
      deletedRefs.add(ref)
      deletedPayloadFiles += 1
    }
  }
  return Object.freeze({
    deletedIds: Object.freeze(deletedIds),
    deletedPayloadFiles,
    skippedIds: Object.freeze(skippedIds)
  })
}
