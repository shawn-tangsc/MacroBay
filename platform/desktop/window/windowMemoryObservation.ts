import type { AppLogLevel } from '../../observability/logging/appLog'

/**
 * 按窗口记内存：把「2.8GB」这种进程级数字对到**具体窗口/页面**上。
 *
 * 为什么需要它：`ps`/活动监视器只给 pid，看不出是主界面、哪个独立面板还是内嵌视图；
 * 只看 pid 就只能在代码里猜「谁可能持有大对象」。这一层把 pid ↔ webContentsId ↔ 地址
 * 三者记在同一行，读日志即可对齐。
 *
 * 口径：
 * - 每 `intervalMs`（默认 60 秒）采样一次，每个 webContents 一行 `window.memory`；
 * - 没有窗口时**一行都不打**（空采样不是观测事实）；
 * - 地址先脱敏：去掉 query 与 hash —— 令牌常挂在 query 上，日志不许带；
 * - 读失败只记 `window.memory-failed` 并继续下一个窗口，观测不许打断宿主。
 *
 * 本模块不 import electron：采样核心只认注入的取数函数，便于用例在无 Electron 环境跑；
 * Electron 侧的取数在 `main/window/windowMemoryObserver.ts`。
 */

/** 一个可观测窗口：地址已脱敏，pid 是渲染进程 pid。 */
export type WindowMemoryTarget = Readonly<{
  webContentsId: number
  /** 已脱敏地址（无 query/hash）；未知时为 `''`。 */
  url: string
  /** 渲染进程 pid；取不到时为 `-1`。 */
  pid: number
}>

/** 渲染进程内存读数，单位 KB，与 Electron 原生接口一致（不在这里换单位，换算只在出日志时做一次）。 */
export type WindowProcessMemory = Readonly<{
  /** 常驻内存（RSS）。Electron 在 macOS 上不保证给 `residentSet`，此时由 private+shared 得到。 */
  residentKb: number
  privateKb?: number
  sharedKb?: number
  cpuPercent?: number
}>

export type WindowMemorySample = Readonly<{
  webContentsId: number
  pid: number
  url: string
  rssMB: number
  privateMB?: number
  sharedMB?: number
  cpuPercent?: number
}>

export type WindowMemoryObservationOptions = Readonly<{
  listTargets: () => readonly WindowMemoryTarget[]
  readProcessMemory: (target: WindowMemoryTarget) => Promise<WindowProcessMemory | null>
  log: (level: AppLogLevel, event: string, fields?: Record<string, unknown>) => void
  /**
   * 一次采样开始前调用一次（整轮只调一次，不是每个窗口一次）。
   * 取数侧据此刷新「本轮共用」的进程表：`app.getAppMetrics()` 的 CPU 是「自上次调用以来」的平均，
   * 逐窗口各调一次会让后面的窗口拿到 ≈0 的假读数。
   */
  onSampleStart?: () => void
  intervalMs?: number
  schedule?: (run: () => void, intervalMs: number) => unknown
  cancel?: (handle: unknown) => void
}>

export type WindowMemoryObservation = Readonly<{
  /** 采一次并逐窗口落日志；返回本次实际采到的样本（用例直接断言它）。 */
  sampleOnce: () => Promise<readonly WindowMemorySample[]>
  /** 立刻采一次，之后每 `intervalMs` 采一次；返回取消函数（幂等）。 */
  start: () => () => void
}>

export const WINDOW_MEMORY_INTERVAL_MS = 60_000
const URL_MAX_LENGTH = 180

/**
 * 地址脱敏：去掉 query 与 hash（令牌通常在 query），保留协议/主机/路径用来区分窗口。
 * `file:` 与 `about:` 这类没有主机的地址原样保留路径。
 */
export function sanitizeWindowUrl(raw: string): string {
  if (raw === '') return ''
  const separator = raw.search(/[?#]/)
  const withoutQuery = separator === -1 ? raw : raw.slice(0, separator)
  const httpLike = /^(https?|wss?):\/\//i.test(withoutQuery)
  if (!httpLike) return truncate(withoutQuery)
  try {
    const parsed = new URL(withoutQuery)
    return truncate(`${parsed.protocol}//${parsed.host}${parsed.pathname}`)
  } catch {
    return truncate(withoutQuery)
  }
}

export function createWindowMemoryObservation(options: WindowMemoryObservationOptions): WindowMemoryObservation {
  const intervalMs = options.intervalMs ?? WINDOW_MEMORY_INTERVAL_MS
  const schedule =
    options.schedule ?? ((run: () => void, everyMs: number) => setInterval(run, everyMs) as unknown)
  const cancel =
    options.cancel ?? ((handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>))

  let handle: unknown = null
  let inFlight = false

  async function sampleOnce(): Promise<readonly WindowMemorySample[]> {
    const samples: WindowMemorySample[] = []
    options.onSampleStart?.()
    for (const target of options.listTargets()) {
      let memory: WindowProcessMemory | null
      try {
        memory = await options.readProcessMemory(target)
      } catch (error) {
        options.log('warn', 'window.memory-failed', {
          webContentsId: target.webContentsId,
          reason: error instanceof Error ? error.message : String(error)
        })
        continue
      }
      if (memory === null) continue
      const sample = toSample(target, memory)
      samples.push(sample)
      options.log('info', 'window.memory', { ...sample })
    }
    return samples
  }

  function stop(): void {
    if (handle === null) return
    cancel(handle)
    handle = null
  }

  function start(): () => void {
    if (handle !== null) return stop
    const tick = (): void => {
      // 上一轮还没读完就不叠加：观测不是业务，宁可少一行也不许堆任务。
      if (inFlight) return
      inFlight = true
      void sampleOnce()
        .catch(() => undefined)
        .finally(() => {
          inFlight = false
        })
    }
    tick()
    handle = schedule(tick, intervalMs)
    return stop
  }

  return { sampleOnce, start }
}

function toSample(target: WindowMemoryTarget, memory: WindowProcessMemory): WindowMemorySample {
  return {
    webContentsId: target.webContentsId,
    pid: target.pid,
    url: target.url,
    rssMB: toMegabytes(memory.residentKb),
    ...(memory.privateKb === undefined ? {} : { privateMB: toMegabytes(memory.privateKb) }),
    ...(memory.sharedKb === undefined ? {} : { sharedMB: toMegabytes(memory.sharedKb) }),
    ...(memory.cpuPercent === undefined ? {} : { cpuPercent: Math.round(memory.cpuPercent * 10) / 10 })
  }
}

function toMegabytes(kilobytes: number): number {
  return Math.round(kilobytes / 1024)
}

function truncate(value: string): string {
  return value.length <= URL_MAX_LENGTH ? value : `${value.slice(0, URL_MAX_LENGTH)}…`
}
