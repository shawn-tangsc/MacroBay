import { appendFileSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

export type AppLogLevel = 'info' | 'warn' | 'error'

export interface AppLogLimits {
  /** 单文件上限：超过就滚动。 */
  maxFileBytes: number
  /** 滚动保留个数（不含当前的 `app.log`）。 */
  maxRolledFiles: number
  /** 滚动文件（不含活动文件）的合计上限：超过就从最旧的一端删。 */
  maxRotatedBytes: number
}

export const APP_LOG_LIMITS: AppLogLimits = Object.freeze({
  maxFileBytes: 5 * 1024 * 1024,
  maxRolledFiles: 3,
  maxRotatedBytes: 15 * 1024 * 1024
})

/** 落盘前的最后一道处理。写入器自己不做脱敏，但缺了它一律不写（fail-closed）。 */
export type AppLogRedactor = (text: string) => string

/** 缓冲到定时 flush；错误行不等定时器（见 `log`）。 */
export const APP_LOG_FLUSH_INTERVAL_MS = 250
/** 待写行数上限：突发日志（一次几百条）不等定时器，攒到这么多就先写一轮，内存有界。 */
export const APP_LOG_MAX_PENDING_LINES = 64

export interface AppLog {
  /** 追加一条结构化日志；任何写入失败都只上报到控制台，不打断调用方。 */
  log: (level: AppLogLevel, event: string, fields?: Record<string, unknown>) => void
  /** 把缓冲区同步写盘。退出前与需要立即对账的测试用它；平常由定时器与阈值触发。 */
  flush: () => void
  /** 当前写入的文件路径，便于诊断与自检。 */
  path: string
}

export interface CreateAppLogOptions {
  directory: string
  redact: AppLogRedactor
  limits?: Partial<AppLogLimits>
  now?: () => Date
}

const CURRENT_LOG_FILE_NAME = 'app.log'

function rolledLogFileName(index: number): string {
  return `app.${index}.log`
}

/**
 * 追加写 `directory/app.log`，轮转在写入器内部完成：写满 `maxFileBytes` 就把
 * `app.log` 滚成 `app.1.log`（旧的依次后移，超出 `maxRolledFiles` 的最旧一个删除），
 * 再按 `maxRotatedBytes` 从最旧的一端削滚动文件。
 *
 * 上限口径：滚动文件合计 ≤ 15 MiB，活动文件 ≤ 5 MiB，稳态磁盘峰值 ≤ 20 MiB。
 * `maxRotatedBytes` 只管滚动文件，不含正在写的 `app.log`——15 MiB 恰好是 3 × 5 MiB，
 * 若把它当成含活动文件的总量，第三次滚动永远够不到这条线，实现就只能假装守住了 15。
 * 翻案条件：真要 15 MiB 的整体硬上限，就得在**写前**按磁盘总量判一次，代价是每次写
 * 多一次 stat 与并发竞态处理；日志路径的纪律是「不许成为延迟和竞争的来源」，判不值。
 *
 * **写盘是攒批的**（2026-12-18，主线程卡顿排查）：
 * 原来每一条日志都 `appendFileSync` 一次（开/写/关三个系统调用都在主线程上）。真机一天
 * 7483 行里 3312 条是每轮轮询都记的 `dsh.channel-late-reply-feed`，这些同步 IO 与界面 IPC
 * 挤在同一条线程上。现在 `log()` 只做序列化与脱敏，把行放进缓冲；定时器（`APP_LOG_FLUSH_INTERVAL_MS`）
 * 或攒够 `APP_LOG_MAX_PENDING_LINES` 行时**一次**写入整批——同一时刻的多条日志只付一次开/关。
 *
 * 三条边界，缺一条都会让「异步」变成「丢日志」：
 *  - **错误行立即落盘**：`level === 'error'` 当场 flush，它是事后最需要还在的那一条；
 *  - **退出前 flush**：`process.once('exit')` 把每个写入器的缓冲同步写完（一次注册，按实例收集）；
 *  - **时间戳在调用时取**：行在 `log()` 里就序列化好，缓冲不会把时间改成 flush 时刻。
 *
 * 不注册常驻定时器：只有存在待写行时才挂一个 `unref()` 的短定时器，写完即清。
 */
export function createAppLog(options: CreateAppLogOptions): AppLog {
  if (typeof options.redact !== 'function') {
    throw new Error('createAppLog requires a redactor: refusing to write log lines that were not redacted.')
  }

  const limits: AppLogLimits = { ...APP_LOG_LIMITS, ...options.limits }
  const currentPath = join(options.directory, CURRENT_LOG_FILE_NAME)
  const now = options.now ?? (() => new Date())
  let currentBytes: number | null = null
  /** 已序列化、已脱敏、待写盘的行。缓冲只为了把多次开/写/关合成一次。 */
  let pending: string[] = []
  let pendingBytes = 0
  let flushTimer: ReturnType<typeof setTimeout> | null = null

  function ensureDirectory(): void {
    mkdirSync(options.directory, { recursive: true })
  }

  function rotate(): void {
    // 最旧的先删除，再把其余文件依次后移，最后把当前文件滚成 `app.1.log`。
    removeIfExists(join(options.directory, rolledLogFileName(limits.maxRolledFiles)))
    for (let index = limits.maxRolledFiles - 1; index >= 1; index--) {
      renameIfExists(
        join(options.directory, rolledLogFileName(index)),
        join(options.directory, rolledLogFileName(index + 1))
      )
    }
    renameIfExists(currentPath, join(options.directory, rolledLogFileName(1)))
    currentBytes = 0
  }

  /** 只修剪滚动文件：活动文件始终保留，它的上限由 `maxFileBytes` 单独管。 */
  function pruneRolledFilesToBudget(): void {
    const rolled = Array.from({ length: limits.maxRolledFiles }, (_, offset) => {
      const path = join(options.directory, rolledLogFileName(offset + 1))
      return { path, size: fileSize(path) }
    }).filter((entry) => entry.size > 0)

    let total = rolled.reduce((sum, entry) => sum + entry.size, 0)
    // 最旧的一端在数组末尾（`app.1.log` 比 `app.2.log` 新）。
    for (let index = rolled.length - 1; index >= 0 && total > limits.maxRotatedBytes; index--) {
      unlinkSync(rolled[index].path)
      total -= rolled[index].size
    }
  }

  function writeBatch(lines: readonly string[], bytes: number): void {
    ensureDirectory()
    if (currentBytes === null) currentBytes = fileSize(currentPath)
    let size = currentBytes
    // 常见路径：整批放进当前文件，一次 open/write/close。
    if (size > 0 && size + bytes <= limits.maxFileBytes) {
      appendFileSync(currentPath, lines.join(''), 'utf8')
      currentBytes = size + bytes
      return
    }
    // 跨过滚动线：只能在行边界滚，逐行写（滚动是低频事件，不值得为它设计更复杂的批量）。
    for (const line of lines) {
      const lineBytes = Buffer.byteLength(line, 'utf8')
      let rotated = false
      if (size > 0 && size + lineBytes > limits.maxFileBytes) {
        rotate()
        size = 0
        rotated = true
      }
      appendFileSync(currentPath, line, 'utf8')
      size += lineBytes
      currentBytes = size
      if (rotated) pruneRolledFilesToBudget()
    }
  }

  function flush(): void {
    if (flushTimer !== null) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    if (pending.length === 0) return
    const lines = pending
    const bytes = pendingBytes
    pending = []
    pendingBytes = 0
    try {
      writeBatch(lines, bytes)
    } catch (error) {
      // 写失败不打断调用方，也不把这一批塞回缓冲（回填会在磁盘满时无限增长）。
      console.error('[platform] failed to write the application log', error)
    }
  }

  function scheduleFlush(): void {
    if (flushTimer !== null) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      flush()
    }, APP_LOG_FLUSH_INTERVAL_MS)
    // 一条待写日志不许拖住进程退出：到点没 flush 也会在 'exit' 钩子里写掉。
    flushTimer.unref?.()
  }

  function log(level: AppLogLevel, event: string, fields?: Record<string, unknown>): void {
    try {
      const line = `${options.redact(
        // 信封字段写在最后：载荷里的同名字段不能改写时间、级别与事件名。
        JSON.stringify({ ...fields, time: now().toISOString(), level, event })
      )}\n`
      pending.push(line)
      pendingBytes += Buffer.byteLength(line, 'utf8')
      if (level === 'error' || pending.length >= APP_LOG_MAX_PENDING_LINES) {
        flush()
        return
      }
      scheduleFlush()
    } catch (error) {
      console.error('[platform] failed to write the application log', error)
    }
  }

  registerExitFlush(flush)
  return { path: currentPath, log, flush }
}

/**
 * 退出前把每个写入器的缓冲写完。
 *
 * 每个实例各自的 `flush` 收在一个集合里，`process.once('exit')` 只注册一次——按实例各注册一个
 * 监听器会在测试里堆出几十个，触发 MaxListeners 警告，也把「只写一次」变成了 O(n) 个钩子。
 */
const liveFlushes = new Set<() => void>()
let exitFlushInstalled = false

function registerExitFlush(flush: () => void): void {
  liveFlushes.add(flush)
  if (exitFlushInstalled) return
  exitFlushInstalled = true
  process.once('exit', () => {
    for (const flushOne of liveFlushes) {
      try {
        flushOne()
      } catch {
        // 退出期写不进去也不能抛：退出码与清理比最后一行日志重要。
      }
    }
  })
}

function fileSize(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

function removeIfExists(path: string): void {
  try {
    unlinkSync(path)
  } catch {
    // 文件本来就不存在：轮转没有历史文件是正常状态。
  }
}

function renameIfExists(from: string, to: string): void {
  try {
    renameSync(from, to)
  } catch {
    // 来源不在就跳过这一步，轮转链在该位置上自然断开。
  }
}
