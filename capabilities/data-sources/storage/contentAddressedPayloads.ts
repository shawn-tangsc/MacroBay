import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * **内容寻址的原文落盘原语**（用户 2026-11-20，架构师方案 §1）：日历档案已经做对了这件事
 * （`<sha256>.bin`、`wx` 临时文件 + `rename`、写后读回校验 hash 与字节数、同 hash 复用、失败清理），
 * 现在把它抽出来给通用采集共用——**全仓只此一份**，不再写第二个迁移脚本或第二份写实现。
 *
 * 三条不变量：
 * - 文件名就是内容哈希：同内容永远落到同一个文件，天然去重；
 * - **写后必须读回校验**（hash + 字节数）：写进去的和记录的必须是同一份；
 * - 读不到与 hash 不符**分开报**（`missing` / `hash-mismatch`），不许合并成「没有」。
 */
export const contentAddressedPayloadPolicy = Object.freeze({
  /**
   * 文件名 = 内容哈希 + 编码扩展名。`.bin` 是**未压缩的 UTF-8 正文**（老载荷，必须一直能读）；
   * `.gz` 是 gzip 之后的字节——**哈希算的是写进磁盘的那份字节**，不是解压后的明文
   * （内容寻址的语义是「同一个文件」，不是「同一段正文」）。
   */
  filePattern: /^[a-f0-9]{64}\.(bin|gz)$/
})

/** 载荷的存储编码。老载荷没有这一列，读侧按 `none` 处理。 */
export type ContentPayloadCodec = 'none' | 'gzip'

export function codecOfFileRef(fileRef: string): ContentPayloadCodec {
  return fileRef.endsWith('.gz') ? 'gzip' : 'none'
}

/** sha256（hex，小写）——文件名、记录里的 `payloadHash`、写后校验都用它，只有这一处口径。 */
export function payloadHash(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex')
}

/** 二进制载荷的哈希（压缩后的字节走这一条；与 `payloadHash` 同一个算法、同一处口径）。 */
export function payloadBytesHash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export type WriteVerifiedPayloadResult =
  | Readonly<{ state: 'written' | 'reused'; fileRef: string }>
  | Readonly<{ state: 'failed'; reason: 'hash-mismatch' | 'verify-failed' }>

/** 按内容寻址写入 UTF-8 正文；已存在同 hash 文件时复用（不覆盖，仍做读回校验）。 */
export function writeVerifiedPayload(input: Readonly<{
  directory: string
  body: string
  expectedHash: string
  temporarySequence: number
}>): WriteVerifiedPayloadResult {
  const bytes = Buffer.from(input.body, 'utf8')
  return writeVerifiedBytes({ ...input, bytes, extension: 'bin' })
}

/**
 * 按内容寻址写入**二进制**正文（压缩载荷走这一条）。哈希校验的是写进磁盘的那份字节。
 * 与 `writeVerifiedPayload` 共用同一段落盘与读回逻辑——两套写实现迟早有一套忘了校验。
 */
export function writeVerifiedPayloadBytes(input: Readonly<{
  directory: string
  bytes: Uint8Array
  expectedHash: string
  temporarySequence: number
  extension: 'bin' | 'gz'
}>): WriteVerifiedPayloadResult {
  return writeVerifiedBytes({ ...input, bytes: Buffer.from(input.bytes) })
}

function writeVerifiedBytes(input: Readonly<{
  directory: string
  bytes: Buffer
  expectedHash: string
  temporarySequence: number
  extension: 'bin' | 'gz'
}>): WriteVerifiedPayloadResult {
  if (payloadBytesHash(input.bytes) !== input.expectedHash) return { state: 'failed', reason: 'hash-mismatch' }
  /* **目录由写入点自己建**（用户 2026-11-20）：原语返回 `failed` 时调用方的规则是「整条记录不落库」，
     所以目录缺失的后果不是「慢一点」，而是**静默丢数据**；而迁移是第二个调用方，漏建一次就是
     7654 条全变「未迁移」。前置条件归写入点自己负责，不让两个调用方各写一遍。 */
  try { mkdirSync(input.directory, { recursive: true }) } catch { return { state: 'failed', reason: 'verify-failed' } }
  const fileRef = `${input.expectedHash}.${input.extension}`
  const path = join(input.directory, fileRef)
  const existed = existsSync(path)
  const temporaryPath = `${path}.${process.pid}.${input.temporarySequence}.tmp`
  try {
    if (!existed) {
      writeFileSync(temporaryPath, input.bytes, { flag: 'wx' })
      renameSync(temporaryPath, path)
    }
    const stored = readFileSync(path)
    const verified = payloadBytesHash(stored) === input.expectedHash
      && stored.byteLength === input.bytes.byteLength
    return verified ? { state: existed ? 'reused' : 'written', fileRef } : { state: 'failed', reason: 'verify-failed' }
  } catch {
    return { state: 'failed', reason: 'verify-failed' }
  } finally {
    try { rmSync(temporaryPath, { force: true }) } catch { /* keep the original result */ }
  }
}

export type ReadPayloadResult =
  | Readonly<{ state: 'found'; body: string }>
  | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'hash-mismatch' }>

export type ReadPayloadBytesResult =
  | Readonly<{ state: 'found'; bytes: Buffer }>
  | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'hash-mismatch' }>

/** 读回 UTF-8 正文并校验（老 `.bin` 载荷就走这条）。 */
export function readPayload(input: Readonly<{
  directory: string
  fileRef: string
  expectedHash?: string
}>): ReadPayloadResult {
  const read = readPayloadBytes(input)
  if (read.state !== 'found') return read
  return { state: 'found', body: read.bytes.toString('utf8') }
}

/** 读回**原始字节**并校验：压缩载荷先读字节再解压，`.bin` 老载荷也照样能读。 */
export function readPayloadBytes(input: Readonly<{
  directory: string
  fileRef: string
  expectedHash?: string
}>): ReadPayloadBytesResult {
  if (!contentAddressedPayloadPolicy.filePattern.test(input.fileRef)) return { state: 'missing' }
  try {
    const bytes = readFileSync(join(input.directory, input.fileRef))
    if (input.expectedHash !== undefined && payloadBytesHash(bytes) !== input.expectedHash) {
      return { state: 'hash-mismatch' }
    }
    return { state: 'found', bytes }
  } catch {
    return { state: 'missing' }
  }
}

/**
 * **owner → 原文目录（一张表）**：只查表，不猜、不 try 两个目录。
 * 日历沿用既有 `macro-calendar-evidence/`（那批 `file` 引用不搬）；通用采集用自己的目录。
 */
export function resolvePayloadDirectory(owner: string, dataDir: string): string | undefined {
  const byOwner: Readonly<Record<string, string>> = Object.freeze({
    'macro-calendar': 'macro-calendar-evidence',
    'generic-intelligence': 'intelligence-payloads/generic-intelligence'
  })
  const relative = byOwner[owner]
  return relative === undefined ? undefined : join(dataDir, relative)
}
