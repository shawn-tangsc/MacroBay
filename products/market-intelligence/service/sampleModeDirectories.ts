import { statSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

/**
 * 开发期的示例目录（2026-12-09 从 `bootstrap.ts` 搬出来，语义不变）。
 *
 * 只有从源码运行时才走磁盘，打包后一律用构建期打平的 JSON；改一份示例 JSON 不必重启主进程。
 */
export function sampleModeScenarioDirectory(): string | undefined {
  if (typeof app?.getAppPath !== 'function' || app.isPackaged) return undefined
  const directory = join(app.getAppPath(), 'products/market-intelligence/demo/scenarios')
  try {
    return statSync(directory).isDirectory() ? directory : undefined
  } catch {
    return undefined
  }
}

export function sampleModeRecorderDirectory(): string | undefined {
  if (process.env.MB_SAMPLE_RECORD !== '1') return undefined
  if (typeof app?.getAppPath !== 'function' || app.isPackaged) return undefined
  return join(app.getAppPath(), 'products/market-intelligence/demo/raw')
}
