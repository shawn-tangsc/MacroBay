import { describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'

import type { BootFailureDetail } from './failurePresentation'
import {
  DESKTOP_BOOTSTRAP_FAILED_CODE,
  DESKTOP_BOOTSTRAP_FAILED_EVENT,
  DESKTOP_BOOTSTRAP_STAGE,
  describeBootstrapReason,
  describeDesktopBootstrapFailure,
  reportDesktopBootstrapFailure
} from './desktopBootstrapFailure'

/**
 * 引导链的兜底（0.5.1 黑屏那次）：`bootstrapDesktopApp` 里任何一步抛出，都不许变成
 * 「未处理的 rejection + 停在 about:blank 的纯黑窗口」。
 *
 * 这里钉三条判据：
 *  1. 稳定错误码进日志（`app.desktop-bootstrap-failed` + `desktop-bootstrap-failed`）；
 *  2. 有窗口就把失败页显示在那个窗口上，一个窗口都没有就另开一个失败窗；
 *  3. 兜底路径自己再出错也不许抛出去——否则等于把黑屏换成崩溃。
 */

interface FakeWindow {
  readonly tag: string
  isDestroyed: () => boolean
}

function fakeWindow(tag: string, destroyed = false): FakeWindow {
  return { tag, isDestroyed: () => destroyed }
}

type LogFn = (level: 'error', event: string, fields?: Record<string, unknown>) => void

type TestDeps = {
  log: Mock<LogFn>
  windows: () => readonly FakeWindow[]
  showFailurePage: Mock<(window: FakeWindow, detail: BootFailureDetail) => void>
  openFailureWindow: Mock<(detail: BootFailureDetail) => void>
  reportSecondaryFailure: Mock<(what: string, error: unknown) => void>
}

function deps(overrides: Partial<TestDeps> = {}): TestDeps {
  return {
    log: vi.fn<LogFn>(),
    windows: () => [fakeWindow('main')],
    showFailurePage: vi.fn(),
    openFailureWindow: vi.fn(),
    reportSecondaryFailure: vi.fn(),
    ...overrides
  }
}

describe('引导失败的描述', () => {
  it('错误码与阶段是固定值，产品 id 不猜', () => {
    const detail = describeDesktopBootstrapFailure(new Error('SKILL.md not found in /Users/x/Skills/product'))
    expect(detail.code).toBe('desktop-bootstrap-failed')
    expect(detail.code).toBe(DESKTOP_BOOTSTRAP_FAILED_CODE)
    expect(detail.stage).toBe(DESKTOP_BOOTSTRAP_STAGE)
    expect(detail.productId).toBeNull()
    expect(detail.reason).toContain('SKILL.md not found')
  })

  it('抛出来的不是 Error 也要有一句人能读的原因', () => {
    expect(describeBootstrapReason('挂在内置技能同步')).toBe('挂在内置技能同步')
    expect(describeBootstrapReason({ code: 'x' })).toBe('{"code":"x"}')
    expect(describeBootstrapReason(new Error(''))).toBe('Error')
    expect(describeBootstrapReason(undefined)).not.toBe('')
  })
})

describe('引导失败要落地：日志 + 失败页', () => {
  it('有主窗：写稳定错误码日志，并把失败页显示在主窗上', () => {
    const d = deps()
    const detail = reportDesktopBootstrapFailure(new Error('boom'), d)

    expect(d.log).toHaveBeenCalledTimes(1)
    const [level, event, fields] = d.log.mock.calls[0]
    expect(level).toBe('error')
    expect(event).toBe(DESKTOP_BOOTSTRAP_FAILED_EVENT)
    expect(fields?.code).toBe(DESKTOP_BOOTSTRAP_FAILED_CODE)
    expect(fields?.stage).toBe(DESKTOP_BOOTSTRAP_STAGE)
    expect(fields?.message).toBe('boom')

    expect(d.showFailurePage).toHaveBeenCalledTimes(1)
    const [window, shown] = d.showFailurePage.mock.calls[0]
    expect(window.tag).toBe('main')
    expect(shown).toEqual(detail)
    expect(d.openFailureWindow).not.toHaveBeenCalled()
  })

  it('一个窗口都没有：另开一个失败窗，而不是只写日志', () => {
    const d = deps({ windows: () => [] as readonly FakeWindow[] })
    const detail = reportDesktopBootstrapFailure(new Error('boom'), d)
    expect(d.openFailureWindow).toHaveBeenCalledWith(detail)
    expect(d.showFailurePage).not.toHaveBeenCalled()
  })

  it('窗口已销毁：跳过它，用下一个活着的', () => {
    const d = deps({ windows: () => [fakeWindow('dead', true), fakeWindow('alive')] as readonly FakeWindow[] })
    reportDesktopBootstrapFailure(new Error('boom'), d)
    expect(d.showFailurePage.mock.calls[0][0].tag).toBe('alive')
  })

  it('主窗上显示失败页失败（窗口刚好被关）：退到新开一个失败窗', () => {
    const d = deps({ showFailurePage: vi.fn(() => { throw new Error('window gone') }) })
    reportDesktopBootstrapFailure(new Error('boom'), d)
    expect(d.openFailureWindow).toHaveBeenCalledTimes(1)
    expect(d.reportSecondaryFailure).toHaveBeenCalled()
  })

  it('日志口自己抛错：失败页仍然要显示，且绝不把异常抛回入口', () => {
    const d = deps({ log: vi.fn<LogFn>(() => { throw new Error('log disk full') }) })
    expect(() => reportDesktopBootstrapFailure(new Error('boom'), d)).not.toThrow()
    expect(d.showFailurePage).toHaveBeenCalledTimes(1)
    expect(d.reportSecondaryFailure).toHaveBeenCalled()
  })

  it('开窗也失败：不抛（入口是 `void` 的 catch，再抛回去就是未处理 rejection）', () => {
    const d = deps({
      windows: () => [] as readonly FakeWindow[],
      openFailureWindow: vi.fn(() => { throw new Error('no display') })
    })
    expect(() => reportDesktopBootstrapFailure(new Error('boom'), d)).not.toThrow()
  })
})
