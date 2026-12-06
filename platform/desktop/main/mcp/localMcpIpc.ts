/**
 * Owner: platform/desktop/main/mcp。
 *
 * 本机 MCP 端点的**接线**：三条 IPC + 启动即按开关恢复监听 + 退出即停。
 *
 * ## 为什么不在 app.ts 里拼
 *
 * `app.ts` 是受保护接缝（只减不增）。这里按既有 `registerNotificationIpcHandlers` 的做法：
 * 一个模块负责「注册三条 handler」，`app.ts` 只留一行调用（与一行的退出清理）。
 *
 * ## 工具表从哪来
 *
 * `resolveProductMcpTools()` 已经做了只读过滤（只读标记不为真的一律不映射，含写类入参
 * `productMcpTools.ts:51`），所以这里**不再过滤一次**——两层过滤会让「谁决定工具数」说不清。
 * 也就是说：工具数由产品清单 + 那道只读过滤共同决定，本模块只负责把它们交给服务器。
 */

import type { IpcMain } from 'electron'

import { IpcChannels } from '../../ipc/channels'
import { resolveProductMcpTools } from './productMcpTools'
import { createLocalMcpService, type LocalMcpStatus } from './localMcpService'
import { createMcpHttpServer } from '../../../mcp/server'

type Runtime = {
  service: ReturnType<typeof createLocalMcpService>
}

let runtime: Runtime | null = null

export function getLocalMcpRuntime(): Runtime | null {
  return runtime
}

/**
 * 装配并注册三条 IPC。
 *
 * 调用点：`app.ts` 里与 `getBypassEmbedComposition().register(ipcMain)` 相邻——同属平台能力接线。
 */
export function configureLocalMcpComposition(input: { userDataDir: string }): {
  register: (ipcMain: IpcMain) => void
  startIfEnabled: () => Promise<LocalMcpStatus>
  dispose: () => Promise<void>
} {
  const service = createLocalMcpService({
    root: input.userDataDir,
    // 只读由 resolveProductMcpTools 保证；这里不再二次过滤。
    tools: () => resolveProductMcpTools(),
    createServer: async ({ port, token, tools, serverInfo }) => {
      const handle = await createMcpHttpServer({ serverInfo, tools, token, port })
      return handle
    }
  })
  runtime = { service }

  return {
    register: (ipcMain: IpcMain) => {
      ipcMain.handle(IpcChannels.localMcpStatus, () => service.status())
      ipcMain.handle(IpcChannels.localMcpSetEnabled, (_event, enabled: unknown) =>
        service.setEnabled(enabled === true)
      )
      ipcMain.handle(IpcChannels.localMcpResetToken, () => service.resetToken())
    },
    startIfEnabled: () => service.startIfEnabled(),
    dispose: () => service.stop()
  }
}
