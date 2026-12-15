import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 兜底路径的 Electron 接线：日志必须走**已有的那一个**平台日志写入器（不另开第二个写入器），
 * 失败页必须真的落到窗口上（有主窗用主窗，没有就开一个最小失败窗）。
 */

const state = vi.hoisted(() => ({
  windows: [] as Array<{ tag: string; isDestroyed: () => boolean }>,
  created: [] as Array<Record<string, unknown>>,
  logged: [] as unknown[][],
  shown: [] as unknown[][]
}))

vi.mock('electron', () => {
  class FakeBrowserWindow {
    readonly tag = 'created'
    constructor(options: Record<string, unknown>) {
      state.created.push(options)
    }
    isDestroyed(): boolean {
      return false
    }
    once(): void {
      // 失败窗在 'closed' 时会清掉引用；测试里不需要真的触发。
    }
  }
  Object.assign(FakeBrowserWindow, { getAllWindows: () => state.windows })
  return { BrowserWindow: FakeBrowserWindow, app: { getName: () => 'MacroBay' } }
})

vi.mock('./composition/platformCore', () => ({
  getPlatformLog: () => ({
    path: '/tmp/app.log',
    log: (...args: unknown[]) => state.logged.push(args)
  })
}))

vi.mock('./bootFailureWindow', () => ({
  showBootFailurePage: (...args: unknown[]) => state.shown.push(args)
}))

const { reportDesktopBootstrapFailureOnStartup } = await import('./desktopBootstrapFailureWiring')

beforeEach(() => {
  state.windows = []
  state.created = []
  state.logged = []
  state.shown = []
})

describe('入口兜底接线', () => {
  it('主窗在：日志走已有写入器，失败页显示在主窗上', () => {
    const main = { tag: 'main', isDestroyed: () => false }
    state.windows = [main]

    reportDesktopBootstrapFailureOnStartup(new Error('SKILL.md not found in …/Skills/product'))

    expect(state.logged).toHaveLength(1)
    expect(state.logged[0][0]).toBe('error')
    expect(state.logged[0][1]).toBe('app.desktop-bootstrap-failed')
    expect((state.logged[0][2] as Record<string, unknown>).code).toBe('desktop-bootstrap-failed')

    expect(state.shown).toHaveLength(1)
    expect(state.shown[0][0]).toBe(main)
    expect((state.shown[0][1] as { reason: string }).reason).toContain('SKILL.md not found')
    // 有主窗就不许再开第二个窗
    expect(state.created).toHaveLength(0)
  })

  it('一个窗口都没有：开一个只显示失败页的最小窗（不带渲染侧能力）', () => {
    reportDesktopBootstrapFailureOnStartup(new Error('boom'))

    expect(state.created).toHaveLength(1)
    const options = state.created[0] as { show?: boolean; webPreferences?: Record<string, unknown> }
    expect(options.show).toBe(true)
    expect(options.webPreferences?.nodeIntegration).toBe(false)
    expect(options.webPreferences?.contextIsolation).toBe(true)
    expect(options.webPreferences?.sandbox).toBe(true)
    expect(state.shown).toHaveLength(1)
    expect(state.shown[0][0]).toMatchObject({ tag: 'created' })
  })
})
