import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { registerAgentWindowIpc } from './agentWindowIpc'

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8')

describe('独立 Agent 窗口的边界守卫', () => {
  it('主进程与壳层里不再有 new WebContentsView', () => {
    const sources = [
      'platform/desktop/main/window/agentWindow.ts',
      'platform/desktop/main/window/agentWindowController.ts',
      'apps/desktop-shell/src/renderer/src/shell/agentDock.tsx'
    ].map(read)
    expect(sources.some((s) => s.includes('new WebContentsView('))).toBe(false)
  })

  it('窗口工厂不给 preload、sandbox 开启、分区是内存态 agent-dsh', () => {
    const source = read('platform/desktop/main/window/agentWindow.ts')
    expect(source).toContain('partition: input.partition')
    expect(source).not.toMatch(/\bpreload\s*:/)
    expect(source).toContain('sandbox: true')
    expect(source).toContain('nodeIntegration: false')
    expect(source).toContain('contextIsolation: true')
    expect(source).toContain("setWindowOpenHandler(() => ({ action: 'deny' }))")
    expect(source).toContain("webContents.on('will-navigate'")
    expect(source).not.toContain('persist:')
  })

  it('浮钮不再是抽屉事件：点击直接调 agentWindow.open，AppShell 不再挂 DshDrawerHost', () => {
    const dock = read('apps/desktop-shell/src/renderer/src/shell/agentDock.tsx')
    expect(dock).toContain('window.platform.agentWindow.open()')
    expect(dock).not.toContain('DSH_DRAWER_EVENT')
    const shell = read('apps/desktop-shell/src/renderer/src/shell/AppShellView.tsx')
    expect(shell).not.toContain('DshDrawerHost')
    expect(shell).not.toContain('DshPage')
  })

  it('三条窗口 IPC 只认主窗发来的调用', async () => {
    const handlers = new Map<string, (event: unknown) => unknown>()
    const main = { webContents: {} as never }
    registerAgentWindowIpc(
      { handle: ((channel: string, handler: (event: unknown) => unknown) => { handlers.set(channel, handler) }) as never },
      {
        controller: {
          open: async () => ({ status: 'open' }),
          status: () => ({ status: 'idle' }),
          retry: async () => ({ status: 'open' }),
          focus: () => false,
          dispose: () => undefined
        },
        getMainWindow: () => main
      }
    )
    const open = handlers.get('platform:agent-window-open')!
    await expect(open({ sender: main.webContents })).resolves.toEqual({ status: 'open' })
    await expect(async () => await open({ sender: {} })).rejects.toThrow('agent-window-main-window-only')
  })
})
