/**
 * Owner: platform/desktop/main/mcp。
 *
 * 本机 MCP 端点的**启动/退出入口**（app.ts 只留两处单行调用）。
 *
 * 为什么单独一个模块：`app.ts` 是受保护接缝且有体积基线，接线不能在那里长出来。
 * 这里持有装配出来的那一个实例，`startLocalMcp()` 负责「装配 + 注册三条 IPC + 按开关恢复监听」，
 * `disposeLocalMcp()` 负责退出时停监听（不留孤儿 8790 端口）。
 */

import type { IpcMain } from 'electron'

import { configureLocalMcpComposition } from './localMcpIpc'

type LocalMcpRuntime = {
  dispose: () => Promise<void>
}

let runtime: LocalMcpRuntime | null = null

export function startLocalMcp(ipcMain: IpcMain, userDataDir: string): void {
  if (runtime !== null) return
  const composition = configureLocalMcpComposition({ userDataDir })
  composition.register(ipcMain)
  runtime = { dispose: composition.dispose }
  // 开关默认 off：这里只是「按开关恢复」，off 时什么也不做。
  void composition.startIfEnabled()
}

export async function disposeLocalMcp(): Promise<void> {
  const current = runtime
  runtime = null
  await current?.dispose()
}
