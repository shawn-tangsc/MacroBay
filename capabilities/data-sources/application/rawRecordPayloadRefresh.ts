import type { AppendRawRecordInput, RawIntelligenceRecord } from '../schema/intelligenceRecord'

/**
 * raw record payload 外置与原地刷新的纯函数部分（store 只保留查找/写盘/持久化）。
 *
 * 原文外置：inline body 一律落文件（不设阈值）；写失败整条不落库/不替换，不留「有记录、原文读不到」的行。
 */
export type RawPayloadExternalizeContext = Readonly<{
  payloadDirectory?: string
  writeVerifiedPayload?: (input: Readonly<{
    directory: string
    body: string
    expectedHash: string
    temporarySequence: number
  }>) => Readonly<{ state: 'written' | 'reused'; fileRef: string }> | Readonly<{ state: 'failed'; reason: string }>
  temporarySequence: number
}>

export type ExternalizedPayload =
  | Readonly<{ ok: true; payloadRefType: RawIntelligenceRecord['payloadRefType']; payloadBody?: string; payloadFileRef?: string }>
  | Readonly<{ ok: false }>

export function externalizeRawRecordPayload(
  input: Readonly<{
    sourceId: string
    payloadRefType: RawIntelligenceRecord['payloadRefType']
    payloadBody?: string
    payloadFileRef?: string
    payloadHash: string
  }>,
  context: RawPayloadExternalizeContext
): ExternalizedPayload {
  let payloadRefType = input.payloadRefType
  let payloadBody = input.payloadBody
  let payloadFileRef = input.payloadFileRef
  if (payloadRefType === 'inline' && payloadBody !== undefined
    && context.payloadDirectory !== undefined && context.writeVerifiedPayload !== undefined) {
    const written = context.writeVerifiedPayload({
      directory: context.payloadDirectory,
      body: payloadBody,
      expectedHash: input.payloadHash,
      temporarySequence: context.temporarySequence
    })
    if (written.state === 'failed') {
      console.warn(JSON.stringify({
        marker: 'RAW_RECORD_PAYLOAD_WRITE_FAILED', sourceId: input.sourceId,
        reason: written.reason, payloadHash: input.payloadHash.slice(0, 8)
      }))
      return { ok: false }
    }
    payloadRefType = 'file'
    payloadFileRef = written.fileRef
    payloadBody = undefined
  }
  return {
    ok: true,
    payloadRefType,
    ...(payloadBody === undefined ? {} : { payloadBody }),
    ...(payloadFileRef === undefined ? {} : { payloadFileRef })
  }
}

export type ReplaceRawPayloadInput = Readonly<{
  rawRecordId: string
  expectedPayloadHash: string
  payloadBody: string
  payloadHash: string
  parserVersion: string
  payloadMetaJson?: string
  runId?: string
}>

/**
 * 校验旧 hash、外置新 payload、构造替换后的记录（保留 rawRecordId/detectedAt/去重键，不改保留期）。
 * 返回 undefined 表示不应替换（记录缺失/hash 不符/新 payload 写失败），调用方保持旧记录原样。
 */
export function replacedRawRecordFor(
  existing: RawIntelligenceRecord | undefined,
  input: ReplaceRawPayloadInput,
  context: RawPayloadExternalizeContext
): Readonly<{ record: RawIntelligenceRecord; previousFileRef?: string }> | undefined {
  if (existing === undefined) return undefined
  if (existing.payloadHash !== input.expectedPayloadHash) return undefined
  const payload = externalizeRawRecordPayload({
    sourceId: existing.sourceId,
    payloadRefType: 'inline',
    payloadBody: input.payloadBody,
    payloadHash: input.payloadHash
  }, context)
  if (!payload.ok) return undefined
  const { payloadBody: _oldBody, payloadFileRef: _oldFileRef, errorMessage: _oldError, ...rest } = existing
  const record: RawIntelligenceRecord = {
    ...rest,
    ...(input.runId === undefined ? {} : { runId: input.runId }),
    payloadRefType: payload.payloadRefType,
    ...(payload.payloadBody === undefined ? {} : { payloadBody: payload.payloadBody }),
    ...(payload.payloadFileRef === undefined ? {} : { payloadFileRef: payload.payloadFileRef }),
    payloadHash: input.payloadHash,
    ...(input.payloadMetaJson === undefined ? {} : { payloadMetaJson: input.payloadMetaJson }),
    parserVersion: input.parserVersion,
    processingState: 'received'
  }
  return {
    record,
    ...(existing.payloadFileRef === undefined ? {} : { previousFileRef: existing.payloadFileRef })
  }
}

export function appendPayloadContext(input: AppendRawRecordInput, context: RawPayloadExternalizeContext): ExternalizedPayload {
  return externalizeRawRecordPayload({
    sourceId: input.sourceId,
    payloadRefType: input.payloadRefType,
    ...(input.payloadBody === undefined ? {} : { payloadBody: input.payloadBody }),
    ...(input.payloadFileRef === undefined ? {} : { payloadFileRef: input.payloadFileRef }),
    payloadHash: input.payloadHash
  }, context)
}
