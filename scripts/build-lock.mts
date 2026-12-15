/**
 * 构建互斥锁：**同一个检出里不允许两个构建同时写 `out/`**。
 *
 * 为什么需要（2026-12-13 第三次启动事故）：两个构建同时写 `out/main/chunks/`，一个把目录重建、
 * 另一个正好在里面 `mkdir`，用户屏幕上是 `ENOENT: no such file or directory, mkdir '…/out/main/chunks'`，
 * 接着启动失败。只拦「应用正在运行」拦不住这一半——撞车的是两个**构建**。
 *
 * 锁放在 `out/.build-lock`：它属于构建自己的目录、已被 gitignore；放 `os.tmpdir()` 不跨检出共享，
 * 放 `.git` 又不能跨 worktree。
 *
 * 判定拆成两个纯函数（`evaluateLock` / `canRelease`），IO 只在 `tryAcquire` / `releaseLock` 里，
 * 其余全是可注入的读取与时钟——用例不需要真的起构建。
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'

/** 超过这个时长仍没释放，判残锁：构建不可能跑 30 分钟还没结束。 */
export const STALE_AFTER_MS = 30 * 60_000

export type LockRecord = {
  readonly pid: number
  readonly startedAt: string
  readonly host: string
}

export type LockVerdict =
  | { readonly state: 'free' }
  | { readonly state: 'held'; readonly record: LockRecord }
  | { readonly state: 'stale'; readonly record: LockRecord; readonly why: 'dead-pid' | 'expired' }

/** 锁文件坏了（空、非 JSON、缺字段）按「不存在」处理：它已经提供不了任何信息。 */
export function parseLock(raw: string): LockRecord | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  if (typeof record.pid !== 'number' || typeof record.startedAt !== 'string' || typeof record.host !== 'string') {
    return null
  }
  return { pid: record.pid, startedAt: record.startedAt, host: record.host }
}

/**
 * 锁还能不能算数：
 * - 别的 host：本机看不到那边的 PID，只按时间判（跨机器共享目录时至少不会永久卡死）；
 * - 同 host：PID 已不存在 → 残锁；存在但超过 30 分钟 → 也判残（构建不会跑那么久）。
 */
export function evaluateLock(
  record: LockRecord | null,
  options: { now: number; host: string; pidAlive?: (pid: number) => boolean }
): LockVerdict {
  if (record === null) return { state: 'free' }
  const { now, host } = options
  const sameHost = record.host === host
  const alive = sameHost ? (options.pidAlive ?? processAlive)(record.pid) : true
  const startedAt = Date.parse(record.startedAt)
  const expired = Number.isFinite(startedAt) && now - startedAt > STALE_AFTER_MS

  if (sameHost && !alive) return { state: 'stale', record, why: 'dead-pid' }
  if (expired) return { state: 'stale', record, why: 'expired' }
  return { state: 'held', record }
}

/** `HH:MM:SS`（本地时区）：拒绝话里要说清「哪个进程、什么时候开始的」。 */
export function formatStartedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toTimeString().slice(0, 8)
}

/** 拒绝时的原话：说清「谁在写、从什么时候开始、下一步做什么」。 */
export function heldMessage(record: LockRecord, lockPath = 'out/.build-lock'): string {
  const who = record.host === hostname() ? `PID ${record.pid}` : `PID ${record.pid}（主机 ${record.host}）`
  return `另一个构建正在写 out/（${who}，开始于 ${formatStartedAt(record.startedAt)}）；等它结束，或确认它是残留后删掉 ${lockPath} 再试`
}

export function staleMessage(record: LockRecord, why: 'dead-pid' | 'expired'): string {
  const reason = why === 'dead-pid' ? '进程已不存在' : `超过 ${STALE_AFTER_MS / 60_000} 分钟没有释放`
  return `清掉了一个残留锁（PID ${record.pid}，开始于 ${formatStartedAt(record.startedAt)}）：${reason}`
}

function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM：进程存在但没权限发信号——仍然算活着。
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export type AcquireResult =
  | { readonly ok: true; readonly clearedStale: LockRecord | null; readonly why: 'dead-pid' | 'expired' | null }
  | { readonly ok: false; readonly held: LockRecord; readonly message: string }

/**
 * 取锁。`O_EXCL`（`wx`）保证两个进程同时抢时只有一个能写成；写不进去的一方重新读锁判残。
 */
export function tryAcquire(options: {
  lockPath: string
  pid?: number
  host?: string
  now?: number
  pidAlive?: (pid: number) => boolean
}): AcquireResult {
  const lockPath = options.lockPath
  const pid = options.pid ?? process.pid
  const host = options.host ?? hostname()
  const now = options.now ?? Date.now()
  const startedAt = new Date(now).toISOString()

  mkdirSync(dirname(lockPath), { recursive: true })

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(lockPath, JSON.stringify({ pid, startedAt, host }), { flag: 'wx' })
      return { ok: true, clearedStale: null, why: null }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }

    const record = parseLock(readFileSync(lockPath, 'utf8'))
    const verdict = evaluateLock(record, { now, host, ...(options.pidAlive === undefined ? {} : { pidAlive: options.pidAlive }) })
    if (verdict.state === 'free') continue // 对方刚好释放
    if (verdict.state === 'held') {
      return { ok: false, held: verdict.record, message: heldMessage(verdict.record, lockPath) }
    }

    // 残锁：删掉再抢一次。删之前再确认一次仍是同一条残锁，避免把刚拿到锁的人删掉。
    const again = parseLock(readFileSync(lockPath, 'utf8'))
    if (again !== null && again.pid === verdict.record.pid && again.startedAt === verdict.record.startedAt) {
      unlinkSync(lockPath)
      const retried = tryWrite(lockPath, { pid, startedAt, host })
      if (retried) return { ok: true, clearedStale: verdict.record, why: verdict.why }
    }
  }

  const record = (() => {
    try {
      return parseLock(readFileSync(lockPath, 'utf8'))
    } catch {
      return null
    }
  })()
  if (record === null) return { ok: true, clearedStale: null, why: null }
  return { ok: false, held: record, message: heldMessage(record, lockPath) }
}

function tryWrite(lockPath: string, record: LockRecord): boolean {
  try {
    writeFileSync(lockPath, JSON.stringify(record), { flag: 'wx' })
    return true
  } catch {
    return false
  }
}

/** 只删自己那把锁：别人的 PID 一律不碰（否则两个构建会互相删锁）。 */
export function canRelease(record: LockRecord | null, pid: number): boolean {
  return record !== null && record.pid === pid
}

export function releaseLock(options: { lockPath: string; pid?: number }): boolean {
  const pid = options.pid ?? process.pid
  if (!existsSync(options.lockPath)) return false
  let record: LockRecord | null = null
  try {
    record = parseLock(readFileSync(options.lockPath, 'utf8'))
  } catch {
    return false
  }
  if (!canRelease(record, pid)) return false
  try {
    unlinkSync(options.lockPath)
    return true
  } catch {
    return false
  }
}

/** 默认锁路径：相对仓库根。 */
export function defaultLockPath(repoRoot: string): string {
  return join(repoRoot, 'out', '.build-lock')
}

// ── CLI：`node scripts/build-lock.mts -- <command…>` 取锁 → 跑命令 → 退出时释放 ──────────────
const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href

if (invokedDirectly) {
  const argv = process.argv.slice(2)
  const separator = argv.indexOf('--')
  const command = separator === -1 ? [] : argv.slice(separator + 1)
  if (command.length === 0) {
    console.error('usage: node scripts/build-lock.mts -- <command…>')
    process.exit(2)
  }

  const repoRoot = process.cwd()
  const lockPath = defaultLockPath(repoRoot)

  if (process.env.SKIP_BUILD_LOCK === '1') {
    console.log('已跳过构建锁（SKIP_BUILD_LOCK=1）')
    run(command, null)
  } else {
    const result = tryAcquire({ lockPath })
    if (!result.ok) {
      console.error(`✗ ${result.message}`)
      process.exit(1)
    }
    if (result.clearedStale !== null && result.why !== null) {
      console.log(staleMessage(result.clearedStale, result.why))
    }
    run(command, lockPath)
  }
}

/**
 * 子进程怎么起：**Windows 上 `pnpm` 只有 `.cmd`/`.ps1` 入口，没有 `.exe`**。`spawn` 不走 PATHEXT，
 * 直接调 `pnpm` 会以 `ENOENT` 失败（0.5.0 的 Windows 作业就红在 Build）；过一层 shell 才解析得到
 * `pnpm.cmd`。同 `scripts/verify-run.mts` 的写法，参数都是 `package.json` 里的字面量，不经引号拼接。
 * POSIX 上保持 `shell: false`——不经 shell，信号与退出码都按 child 原样传。
 */
export function spawnPlan(
  command: readonly string[],
  platform: NodeJS.Platform = process.platform
): { file: string; args: readonly string[]; shell: boolean } {
  return { file: command[0] ?? '', args: command.slice(1), shell: platform === 'win32' }
}

function run(command: readonly string[], lockPath: string | null): void {
  const released = { done: false }
  const release = (): void => {
    if (released.done || lockPath === null) return
    released.done = true
    releaseLock({ lockPath })
  }

  const plan = spawnPlan(command)
  const child = spawn(plan.file, [...plan.args], { stdio: 'inherit', cwd: process.cwd(), shell: plan.shell })
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      release()
      child.kill(signal)
    })
  }
  process.on('exit', release)
  child.on('exit', (code, signal) => {
    release()
    if (signal !== null) process.kill(process.pid, signal)
    else process.exit(code ?? 1)
  })
}
