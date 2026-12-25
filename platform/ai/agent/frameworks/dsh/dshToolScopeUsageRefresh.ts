/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期（架构师复核阻断 2 修订）：**启动只用缓存或冻结快照，7 天用量扫描放到 DSH ready
 * 之后的后台 worker**，下次启动生效。主进程启动路径不再同步扫会话（实测 2500+ 文件约 8 秒）。
 *
 * worker 是短生命周期线程（同 dshDailyUsageWorker 模式），不是新服务/独立 job/定时器；一次进程只起一次。
 * 失败/超时只记一行日志，保留旧缓存，不影响当前进程（当前进程用启动时读到的缓存/快照）。
 */

import { Worker } from 'node:worker_threads'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { TOOL_SCOPE_BLOCK_BEGIN } from './dshPatchWriter.ts'
import {
  TOOL_SCOPE_USAGE_CACHE_FILE_NAME,
  TOOL_SCOPE_USAGE_CACHE_TTL_MS,
  readToolScopeUsageCache,
  writeToolScopeUsageCache
} from './dshToolScopeUsageCache.ts'
import type { ToolScopeUsageScan } from './dshToolScopeUsage.ts'

export type ToolScopeUsageRefreshResult = Readonly<{
  ok: boolean
  skipped?: boolean
  reason?: string
  files?: number
  mapped?: number
  roles?: number
}>

export type ToolScopeUsageWorkerLike = {
  on: (event: string, listener: (...args: unknown[]) => void) => unknown
  terminate: () => unknown
}

export type ToolScopeUsageSpawn = (workerData: { dshHome: string; root: string; now: number }) => ToolScopeUsageWorkerLike

const DEFAULT_TIMEOUT_MS = 30_000
let refreshStarted = false

/** 只给用例：复位「每进程只起一次」的闸。 */
export function resetToolScopeUsageRefreshGateForTest(): void {
  refreshStarted = false
}

function cachePathOf(input: { dshHome: string; profile?: string }): string {
  return join(input.dshHome, 'profiles', input.profile ?? 'web', TOOL_SCOPE_USAGE_CACHE_FILE_NAME)
}

/**
 * DSH ready 后调用一次：缓存 6 小时内就跳过；否则后台起 worker 扫 7 天用量、成功写缓存。
 * 返回的 Promise 永远 resolve（调用方不必 catch），失败只带回 reason。
 */
export function startToolScopeUsageRefresh(input: {
  dshHome: string
  root: string
  profile?: string
  now?: number
  timeoutMs?: number
  spawn?: ToolScopeUsageSpawn
}): Promise<ToolScopeUsageRefreshResult> {
  if (refreshStarted) return Promise.resolve({ ok: true, skipped: true, reason: 'already-started' })
  const profileDir = join(input.dshHome, 'profiles', input.profile ?? 'web')
  try {
    if (!existsSync(join(profileDir, 'macrobay-tool-scope.json')) ||
        !readFileSync(join(profileDir, 'cordis.patch.yml'), 'utf8').includes(TOOL_SCOPE_BLOCK_BEGIN)) {
      return Promise.resolve({ ok: true, skipped: true, reason: 'scope-not-ready' })
    }
  } catch {
    return Promise.resolve({ ok: true, skipped: true, reason: 'scope-not-ready' })
  }
  const now = input.now ?? Date.now()
  const cached = readToolScopeUsageCache(cachePathOf(input))
  const fresh = cached !== undefined && now - cached.scannedAt >= 0 && now - cached.scannedAt < TOOL_SCOPE_USAGE_CACHE_TTL_MS
  if (fresh) {
    refreshStarted = true
    return Promise.resolve({ ok: true, skipped: true, reason: 'cache-fresh' })
  }
  refreshStarted = true
  return runToolScopeUsageRefresh(input)
}

export function runToolScopeUsageRefresh(input: {
  dshHome: string
  root: string
  profile?: string
  now?: number
  timeoutMs?: number
  spawn?: ToolScopeUsageSpawn
}): Promise<ToolScopeUsageRefreshResult> {
  const now = input.now ?? Date.now()
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const cacheFile = cachePathOf(input)
  const spawn: ToolScopeUsageSpawn = input.spawn ?? ((workerData) =>
    new Worker(join(__dirname, 'dshToolScopeUsageWorker.js'), { workerData }) as unknown as ToolScopeUsageWorkerLike)
  let worker: ToolScopeUsageWorkerLike
  try {
    worker = spawn({ dshHome: input.dshHome, root: input.root, now })
  } catch (error) {
    return Promise.resolve({ ok: false, reason: `spawn-failed: ${error instanceof Error ? error.message : String(error)}` })
  }
  return new Promise<ToolScopeUsageRefreshResult>((resolve) => {
    let settled = false
    const finish = (result: ToolScopeUsageRefreshResult, terminate = false): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (terminate) {
        try { worker.terminate() } catch { /* ignore */ }
      }
      resolve(result)
    }
    const timer = setTimeout(() => finish({ ok: false, reason: 'usage-refresh-timeout' }, true), timeoutMs)
    worker.on('message', (message: unknown) => {
      const payload = message !== null && typeof message === 'object'
        ? message as { ok?: unknown; result?: ToolScopeUsageScan; error?: unknown }
        : undefined
      if (payload?.ok !== true || payload.result === undefined || payload.result.ok !== true) {
        finish({ ok: false, reason: `usage-refresh-failed: ${String(payload?.error ?? payload?.result?.reason ?? 'unknown')}` })
        return
      }
      writeToolScopeUsageCache(cacheFile, now, payload.result.usage)
      finish({
        ok: true,
        files: payload.result.files,
        mapped: payload.result.mappedSessions,
        roles: Object.keys(payload.result.usage).length
      })
    })
    worker.on('error', (error: unknown) => finish({ ok: false, reason: `worker-error: ${error instanceof Error ? error.message : String(error)}` }))
    worker.on('exit', (code: unknown) => finish({ ok: false, reason: `worker-exit: ${String(code ?? 'unknown')}` }))
  })
}
