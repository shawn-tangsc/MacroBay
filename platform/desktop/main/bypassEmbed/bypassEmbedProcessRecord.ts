/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 子进程记录（`<root>/process.json`）：**只记 pid / 启动时刻 / 命令**，不记地址与令牌。
 *
 * 两个真机教训：
 *  1. `writeFileSync` 是先截断再写，进程在两步之间死掉会留下 **0 字节**文件（2026-12-05 见过）。
 *     所以写盘是原子的（临时文件 + rename）。
 *  2. 清理只认「三者全同」：pid 活着、命令行与启动时刻都与记录一致。launcher 会 exec 成 Electron，
 *     拿 launcher 路径去 includes 永远不中——命令必须取 `ps` 里的真实值。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'

export type ProcessRecord = { pid: number; startedAt: string; command: string }

export type ProcessRecordStore = {
  write: (record: ProcessRecord) => void
  remove: () => void
  /** 只清「三者全同」的残留；记录本身无论清没清掉进程都要删。 */
  cleanupStale: (
    readProcess: (pid: number) => { command: string; startedAt: string } | null,
    kill: (pid: number, signal: NodeJS.Signals) => void
  ) => void
}

export function createProcessRecordStore(input: { recordPath: string; root: string }): ProcessRecordStore {
  const { recordPath } = input

  const remove = (): void => {
    // `force` 只压 ENOENT，压不住 ENOTDIR（私有根被占成文件）：那种情况下清理自己也会炸。
    try {
      rmSync(recordPath, { force: true })
    } catch {
      /* 父路径都不是目录：这本来就是要报的那件事 */
    }
  }

  return {
    write: (record) => {
      mkdirSync(input.root, { recursive: true })
      const temp = `${recordPath}.${process.pid}.tmp`
      try {
        writeFileSync(temp, JSON.stringify(record), 'utf8')
        renameSync(temp, recordPath)
      } catch {
        try { rmSync(temp, { force: true }) } catch { /* 不影响启动 */ }
      }
    },
    remove,
    cleanupStale: (readProcess, kill) => {
      const exists = existsSync(recordPath)
      if (!exists) return
      let record: Partial<ProcessRecord> | null = null
      try {
        record = JSON.parse(readFileSync(recordPath, 'utf8')) as Partial<ProcessRecord>
      } catch {
        record = null
      }
      if (
        record !== null
        && typeof record.pid === 'number'
        && typeof record.startedAt === 'string'
        && typeof record.command === 'string'
      ) {
        const actual = readProcess(record.pid)
        if (actual !== null && actual.startedAt === record.startedAt && actual.command === record.command) {
          try { kill(record.pid, 'SIGTERM') } catch { /* 已经退出 */ }
        }
      }
      // 记录本身无论清没清掉进程都要删：留着只会让下一次启动再判断同一个死 pid。
      remove()
    }
  }
}
