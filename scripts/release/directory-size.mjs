import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 目录体积（字节）：递归相加普通文件，不跟随符号链接（避免环）。
 * 用来替代 `du`——Windows 上没有 `du`，stage 脚本不能因为它挂。
 */
export function directorySizeBytes(root) {
  let total = 0
  const stack = [root]
  while (stack.length > 0) {
    const dir = stack.pop()
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) {
        try {
          total += statSync(full).size
        } catch {
          // 读到一半被删的临时文件不算体积。
        }
      }
    }
  }
  return total
}

/** 孟字节保留一位小数（与原来 `du -sk` 的展示同一粒度）。 */
export function megabytes(bytes) {
  return (bytes / 1048576).toFixed(1)
}
