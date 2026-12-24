import type { AppendRawRecordInput } from '../schema/intelligenceRecord'
import type { RawRecordStore } from './rawRecordStore'

/**
 * `collectSourceOnce` 的 raw record 读/写口接线：
 * 去重查询、旧 parserVersion 查询/列表（供 payload 回填），以及带 `refreshExisting` 的原地刷新。
 */
export function rawRecordCollectionCallbacks(store: RawRecordStore) {
  return {
    hasRawRecord: (sourceId: string, sourceDedupeKey: string) =>
      store.findBySourceDedupeKey(sourceId, sourceDedupeKey) !== undefined,
    existingRawRecordParserVersion: (sourceId: string, sourceDedupeKey: string) =>
      store.findBySourceDedupeKey(sourceId, sourceDedupeKey)?.parserVersion,
    listExistingRawRecords: (sourceId: string) =>
      store.listBySourceId(sourceId).map((record) => ({
        sourceDedupeKey: record.sourceDedupeKey,
        parserVersion: record.parserVersion
      })),
    appendRawRecord: (rawInput: AppendRawRecordInput) => store.appendRawRecord(rawInput),
    replaceRawRecord: (rawInput: AppendRawRecordInput) => {
      const existing = store.findBySourceDedupeKey(rawInput.sourceId, rawInput.sourceDedupeKey)
      if (existing === undefined) return store.appendRawRecord(rawInput)
      if (rawInput.payloadBody === undefined) return undefined
      return store.replaceRawRecordPayload({
        rawRecordId: existing.rawRecordId,
        expectedPayloadHash: existing.payloadHash,
        payloadBody: rawInput.payloadBody,
        payloadHash: rawInput.payloadHash,
        parserVersion: rawInput.parserVersion,
        ...(rawInput.payloadMetaJson === undefined ? {} : { payloadMetaJson: rawInput.payloadMetaJson }),
        runId: rawInput.runId
      })
    }
  }
}
