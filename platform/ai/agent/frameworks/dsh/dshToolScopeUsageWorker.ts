/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期：**后台用量扫描 worker**（短生命周期；只在 DSH ready 后跑一次，不阻塞主进程）。
 * 与 `dshDailyUsageWorker.ts` 同模式：主进程按 `__dirname/dshToolScopeUsageWorker.js` 起，
 * 结果回传后写缓存，下次启动使用。只读 sessions/state，不写 DS Bot 状态。
 */
import { parentPort, workerData } from 'node:worker_threads'

import { scanToolScopeUsage } from './dshToolScopeUsage.ts'

const data = (workerData ?? {}) as { dshHome?: unknown; root?: unknown; now?: unknown }
try {
  const result = scanToolScopeUsage({
    dshHome: typeof data.dshHome === 'string' ? data.dshHome : '',
    root: typeof data.root === 'string' ? data.root : '',
    ...(typeof data.now === 'number' ? { now: data.now } : {})
  })
  parentPort?.postMessage({ ok: true, result })
} catch (error) {
  parentPort?.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) })
}
