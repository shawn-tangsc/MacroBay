/**
 * Seed 写入的 instructions 指纹（FNV-1a，纯 JS，不引 node:crypto）。
 *
 * 用来判断一条 agent 的 instructions **还是不是我们当初写进去的那份**：
 * 只有「没被读者手改过」才允许随 seed 升级覆盖；手改过的一律保留。
 * 同一算法在 seed 生成侧与合并侧共用，两处各写一份就会永远判「已手改」。
 */
export function seededInstructionsHash(instructions: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < instructions.length; index += 1) {
    hash ^= instructions.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** agent 的 configuration 里我们写的那几个键（扩展字段，不新增 schema）。 */
export type SeedConfigurationKeys = Readonly<{
  seededVersion?: number
  seededSignature?: string
  seededInstructionsHash?: string
}>
