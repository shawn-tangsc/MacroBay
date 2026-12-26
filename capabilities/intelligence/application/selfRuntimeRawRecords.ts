import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import {
  contentAddressedPayloadPolicy,
  createRawRecordJsonStorage,
  createRawRecordStore,
  readPayload as readContentAddressedPayload,
  readRawRecordSnapshotSync,
  resolvePayloadDirectory,
  writeVerifiedPayload
} from '@capabilities/data-sources'

/**
 * 自建运行时的 raw record 存储装配（快照 + 内容寻址 payload 目录）。
 *
 * 抽出来只为让 `intelligenceSelfRuntime.ts` 保持在体积门禁内；创建顺序与降级语义不变：
 * payload 目录建不起来就退化为只写 raw 快照，删除/列举失败各自返回 `undefined`。
 */
export function createSelfRuntimeRawRecordStore(dataDir: string): ReturnType<typeof createRawRecordStore> {
  const rawRecordStorage = createRawRecordJsonStorage(join(dataDir, 'intelligence-raw-records.json'))
  const payloadDirectory = resolvePayloadDirectory('generic-intelligence', dataDir)
  if (payloadDirectory !== undefined) {
    try { mkdirSync(payloadDirectory, { recursive: true }) } catch { /* payload externalization is best-effort */ }
  }
  return createRawRecordStore({
    storage: rawRecordStorage,
    snapshot: readRawRecordSnapshotSync(join(dataDir, 'intelligence-raw-records.json')),
    ...(payloadDirectory === undefined ? {} : { payloadDirectory, writeVerifiedPayload }),
    ...(payloadDirectory === undefined ? {} : {
      readPayload: ({ fileRef, expectedHash }: Readonly<{ fileRef: string; expectedHash?: string }>) => {
        const read = readContentAddressedPayload({
          directory: payloadDirectory,
          fileRef,
          ...(expectedHash === undefined ? {} : { expectedHash })
        })
        return read.state === 'found' ? { state: 'found' as const, body: read.body } : read
      }
    }),
    ...(payloadDirectory === undefined ? {} : {
      deletePayload: (fileRef: string) => {
        try {
          const target = join(payloadDirectory, fileRef)
          const bytes = statSync(target).size
          unlinkSync(target)
          return bytes
        } catch { return undefined }
      },
      listPayloadFiles: () => {
        try { return readdirSync(payloadDirectory).filter((name) => contentAddressedPayloadPolicy.filePattern.test(name)) }
        catch { return undefined }
      }
    })
  })
}
