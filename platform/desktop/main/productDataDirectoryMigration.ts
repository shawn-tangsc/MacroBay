import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

export type ProductDataDirectoryMigrationResult = 'copied' | 'skipped' | 'failed'

/**
 * 一次性迁移产品数据目录：旧目录存在、新目录不存在时复制到临时目录再改名为新目录；
 * 旧目录保留不删。失败只记日志并返回 failed，不阻断启动。
 */
export function migrateLegacyProductDataDirectory(input: Readonly<{
  userDataPath: string
  productId: string
  legacyProductIds: readonly string[]
  log?: (level: 'info' | 'warn', event: string, fields?: Record<string, unknown>) => void
}>): ProductDataDirectoryMigrationResult {
  const productsDir = join(input.userDataPath, 'products')
  const target = join(productsDir, input.productId)
  if (existsSync(target)) return 'skipped'
  for (const legacyId of input.legacyProductIds) {
    if (legacyId === input.productId) continue
    const source = join(productsDir, legacyId)
    if (!existsSync(source)) continue
    const staging = `${target}.migrating`
    try {
      rmSync(staging, { recursive: true, force: true })
      mkdirSync(productsDir, { recursive: true })
      cpSync(source, staging, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true })
      renameSync(staging, target)
      input.log?.('info', 'product.data-dir-migrated', { from: legacyId, to: input.productId })
      return 'copied'
    } catch (error) {
      try {
        rmSync(staging, { recursive: true, force: true })
      } catch {
        /* staging 清理失败不影响启动 */
      }
      input.log?.('warn', 'product.data-dir-migrate-failed', {
        from: legacyId,
        to: input.productId,
        reason: error instanceof Error ? error.message : String(error)
      })
      return 'failed'
    }
  }
  return 'skipped'
}
