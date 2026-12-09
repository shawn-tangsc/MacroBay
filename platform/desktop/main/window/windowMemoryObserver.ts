import { app, webContents as allWebContents } from 'electron'

import type { AppLog } from '../../../observability/logging/appLog'
import {
  createWindowMemoryObservation,
  sanitizeWindowUrl,
  type WindowMemoryTarget,
  type WindowProcessMemory
} from '../../window/windowMemoryObservation'

/**
 * 内存观测的 Electron 取数侧：把「所有 webContents」翻成一次采样读数。
 *
 * 取数为什么不是 `webContents.getProcessMemoryInfo()`：**Electron 45 没有这个方法**——同名方法只挂在
 * `process` 上（只给主进程自己）。渲染进程的内存只能按 pid 从 `app.getAppMetrics()` 取
 * （`ProcessMetric.memory.workingSetSize`，KB 口径，与 `ProcessMemoryInfo` 同一套单位），
 * CPU 用同一个对象里的 `cpu.percentCPUUsage`（自上次调用以来的平均）。
 *
 * 为什么用 `webContents.getAllWebContents()` 而不是自己记窗口表：独立面板窗、内嵌视图
 * （`WebContentsView`）与主窗在宿主里是三种东西，各自登记就一定会漏掉后来新建的那一类；
 * 这个接口是 Electron 自己维护的全集，新开一个窗口不需要回来改这里。
 *
 * 不在这里起定时器、不在这里做脱敏：那两件事都归采样核心，本文件只负责取数。
 */
export function startWindowMemoryObservation(input: {
  log: AppLog['log']
  intervalMs?: number
}): () => void {
  const observation = createWindowMemoryObservation({
    listTargets: listTargets,
    readProcessMemory: readProcessMemory,
    log: input.log,
    intervalMs: input.intervalMs
  })
  return observation.start()
}

function listTargets(): readonly WindowMemoryTarget[] {
  const targets: WindowMemoryTarget[] = []
  for (const contents of allWebContents.getAllWebContents()) {
    if (contents.isDestroyed()) continue
    targets.push({
      webContentsId: contents.id,
      url: sanitizeWindowUrl(safeUrl(contents)),
      pid: safePid(contents)
    })
  }
  return targets
}

async function readProcessMemory(target: WindowMemoryTarget): Promise<WindowProcessMemory | null> {
  if (target.pid <= 0) return null
  const metric = app.getAppMetrics().find((entry) => entry.pid === target.pid)
  // 进程已经不在（刚关掉的窗口）：这一轮不打行，不要用 0 假装量到了。
  if (metric === undefined) return null
  return {
    residentKb: metric.memory.workingSetSize,
    cpuPercent: metric.cpu.percentCPUUsage
  }
}

function safeUrl(contents: { getURL: () => string }): string {
  try {
    return contents.getURL()
  } catch {
    return ''
  }
}

function safePid(contents: { getOSProcessId: () => number }): number {
  try {
    return contents.getOSProcessId()
  } catch {
    return -1
  }
}
