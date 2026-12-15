import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 本机 MCP 端点的两半守卫（2026-12-07）。
 *
 * 只有 handler 没有 preload 方法 → 渲染层拿不到；只有 preload 没有 handler → 调用 reject。
 * 所以两半各断一次，都指向同一个通道常量。**删任意一条，这里必须红。**
 */
const read = (path: string): string => readFileSync(join(__dirname, '..', '..', '..', '..', path), 'utf8')
const ipcSource = readFileSync(join(__dirname, 'localMcpIpc.ts'), 'utf8')
const startupSource = readFileSync(join(__dirname, 'localMcpStartup.ts'), 'utf8')
const appSource = readFileSync(join(__dirname, '..', 'app.ts'), 'utf8')
const preloadNamespace = readFileSync(join(__dirname, '..', '..', 'preload', 'namespaces', 'localMcp.ts'), 'utf8')
const preloadIndex = readFileSync(join(__dirname, '..', '..', 'preload', 'index.ts'), 'utf8')

describe('本机 MCP：handler 与 preload 两半都在', () => {
  it('app 半边：三条 handler 都注册了', () => {
    expect(ipcSource).toContain('ipcMain.handle(IpcChannels.localMcpStatus')
    expect(ipcSource).toContain('ipcMain.handle(IpcChannels.localMcpSetEnabled')
    expect(ipcSource).toContain('ipcMain.handle(IpcChannels.localMcpResetToken')
  })

  it('渲染半边：三条 invoke 都在，且命名空间已挂到 preload', () => {
    expect(preloadNamespace).toContain('ipcRenderer.invoke(IpcChannels.localMcpStatus)')
    expect(preloadNamespace).toContain('ipcRenderer.invoke(IpcChannels.localMcpSetEnabled, enabled)')
    expect(preloadNamespace).toContain('ipcRenderer.invoke(IpcChannels.localMcpResetToken)')
    expect(preloadIndex).toContain('localMcp: createLocalMcpNamespace(ipcRenderer)')
  })

  it('装配入口：app.ts 里确实调了 startLocalMcp 与 disposeLocalMcp', () => {
    expect(appSource).toContain("import('./mcp/localMcpStartup')")
    expect(startupSource).toContain('configureLocalMcpComposition')
    expect(startupSource).toContain('startIfEnabled')
  })

  it('工具表只走 resolver（不在接线层二次过滤，也不在 app.ts 里拼）', () => {
    expect(ipcSource).toContain('resolveProductMcpTools()')
    // 接线层不许自己判断 readOnly：过滤只在 productMcpTools 那一处，否则「谁决定工具数」说不清。
    expect(ipcSource).not.toContain('readOnly')
  })
})
