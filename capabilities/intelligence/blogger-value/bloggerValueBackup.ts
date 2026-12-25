import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * `drop` 帖删除前的本地备份（r55 §十二 / 技术设计 §4.2）。
 *
 * 路径 `<dataDir>/backups/blogger-value-purge/<batchId>/<postId>.json`：目录 0700、文件 0600，
 * tmp+rename 原子写。备份保留 7 天（与 x-bloggers raw 保留期一致），由闸门 job 顺带清理。
 * 备份内容含 raw record 原行 + payload 原文、价值判定/审计、lead 判定行、x-post lead 行（若有）。
 */
export const BLOGGER_VALUE_BACKUP_DIR = 'backups/blogger-value-purge'

export type BloggerValueBackup = Readonly<{
  version: 1
  batchId: string
  postId: string
  postKey: string
  handle?: string
  url?: string
  verdict: 'drop'
  contentSig: string
  judgedAt: string
  rawRecord?: unknown
  payloadBody?: string
  leadJudgment?: unknown
  handoffLead?: unknown
  /** drop 帖的计数样本与最新计数（与 raw 同批备份，便于审计恢复）。 */
  metricSamples?: readonly unknown[]
  latestMetrics?: unknown
  audit?: readonly unknown[]
  backedUpAt: string
}>

function safeSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]/gu, '_').replace(/^\.+/u, '')
  return cleaned.length === 0 ? 'post' : cleaned
}

/** 相对 `dataDir` 的备份路径（写进判定行 `backup_ref`）。 */
export function bloggerValueBackupRef(batchId: string, postId: string): string {
  return `${BLOGGER_VALUE_BACKUP_DIR}/${safeSegment(batchId)}/${safeSegment(postId)}.json`
}

export function writeBloggerValueBackup(input: Readonly<{
  dataDir: string
  batchId: string
  postId: string
  backup: BloggerValueBackup
}>): Readonly<{ ref: string; path: string }> {
  const ref = bloggerValueBackupRef(input.batchId, input.postId)
  const path = join(input.dataDir, ref)
  const dir = dirname(path)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    chmodSync(dir, 0o700)
  } catch {
    /* best-effort：目录权限在支持 chmod 的平台收紧；失败不挡备份内容本身。 */
  }
  const temporary = `${path}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(temporary, JSON.stringify(input.backup, null, 2), { encoding: 'utf8', mode: 0o600 })
  renameSync(temporary, path)
  return { ref, path }
}

/** 清掉 mtime 早于 `cutoffMs` 的备份文件与空批次目录；返回删掉的文件数。 */
export function pruneBloggerValueBackups(dataDir: string, cutoffMs: number): number {
  const root = join(dataDir, BLOGGER_VALUE_BACKUP_DIR)
  if (!existsSync(root)) return 0
  let deleted = 0
  for (const batch of readdirSync(root)) {
    const batchDir = join(root, batch)
    let batchStat: ReturnType<typeof statSync>
    try {
      batchStat = statSync(batchDir)
    } catch {
      continue
    }
    if (!batchStat.isDirectory()) continue
    for (const file of readdirSync(batchDir)) {
      const path = join(batchDir, file)
      try {
        const stat = statSync(path)
        if (!stat.isFile()) continue
        if (stat.mtimeMs < cutoffMs) {
          unlinkSync(path)
          deleted += 1
        }
      } catch {
        /* 单个文件失败不影响其它文件；下一轮再试。 */
      }
    }
    try {
      if (readdirSync(batchDir).length === 0) rmdirSync(batchDir)
    } catch {
      /* 目录非空/被占用：留着，下一轮再看。 */
    }
  }
  return deleted
}
