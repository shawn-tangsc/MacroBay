/**
 * DSH 用户数据目录迁移（N2）：`<userData>/bypass-embed` → `<userData>/agents/dsh`。
 *
 * 旧目录**保留**，不删不改：回退版本时旧路径仍然完整；新目录成功落地后，后续启动只认新目录。
 * 迁移是复制到同级的临时目录再原子改名，半截复制不会留下一个看起来可用的新目录；
 * 失败时旧目录保持原样，调用方记具名错误（`dsh.data-dir-migration-failed`）。
 *
 * 只搬 DSH 自己的这一份数据（`dsh-home`、名册、工作区等）。会话分区 `agent-dsh` 是内存态，
 * 不落盘，没有需要搬的目录。工具调用记录里的归属身份串 `bypass-embed` 不在此范围。
 */
import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

export const LEGACY_DSH_USER_DATA_DIR = 'bypass-embed'
export const DSH_USER_DATA_DIR = join('agents', 'dsh')

export type DshUserDataMigrationStatus = 'none' | 'already-migrated' | 'migrated' | 'failed'

export type DshUserDataMigrationResult = Readonly<{
  status: DshUserDataMigrationStatus
  from: string
  to: string
  reason?: string
}>

type DshUserDataMigrationFs = Readonly<{
  existsSync: (path: string) => boolean
  mkdirSync: (path: string, options: { recursive: true }) => void
  cpSync: (
    source: string,
    destination: string,
    options: { recursive: true; force: boolean; errorOnExist: boolean; preserveTimestamps: boolean }
  ) => void
  renameSync: (oldPath: string, newPath: string) => void
  rmSync: (path: string, options: { recursive: true; force: true }) => void
}>

const DEFAULT_FS: DshUserDataMigrationFs = {
  existsSync: (path) => existsSync(path),
  mkdirSync: (path, options) => { mkdirSync(path, options) },
  cpSync: (source, destination, options) => { cpSync(source, destination, options) },
  renameSync: (oldPath, newPath) => { renameSync(oldPath, newPath) },
  rmSync: (path, options) => { rmSync(path, options) }
}

/**
 * 幂等：新目录已存在就什么都不做（绝不覆盖或合并）。旧目录不存在就返回 `none`，
 * 新目录由 DSH 首次启动自己创建。返回 `failed` 时调用方只记录错误，不假定数据已迁移。
 */
export function migrateLegacyDshUserData(input: {
  userDataPath: string
  fs?: Partial<DshUserDataMigrationFs>
}): DshUserDataMigrationResult {
  const fs = { ...DEFAULT_FS, ...input.fs }
  const from = join(input.userDataPath, LEGACY_DSH_USER_DATA_DIR)
  const to = join(input.userDataPath, DSH_USER_DATA_DIR)
  if (fs.existsSync(to)) return { status: 'already-migrated', from, to }
  if (!fs.existsSync(from)) return { status: 'none', from, to }

  const staging = join(input.userDataPath, 'agents', `.dsh-migrating-${process.pid}-${Date.now()}`)
  try {
    fs.mkdirSync(join(input.userDataPath, 'agents'), { recursive: true })
    fs.cpSync(from, staging, { recursive: true, force: false, errorOnExist: true, preserveTimestamps: true })
    fs.renameSync(staging, to)
    return { status: 'migrated', from, to }
  } catch (error) {
    try {
      if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true })
    } catch {
      // 清理失败不覆盖原始错误；旧目录仍然完整。
    }
    return { status: 'failed', from, to, reason: error instanceof Error ? error.message : String(error) }
  }
}
