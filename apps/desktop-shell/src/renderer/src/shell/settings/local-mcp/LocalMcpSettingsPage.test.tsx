// @vitest-environment happy-dom

import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderWithConfirm } from '@platform/ui/components/confirm/confirmTestSupport'

import type { LocalMcpBridge, LocalMcpStatus } from './localMcpBridge'
import { LocalMcpSettingsPage } from './LocalMcpSettingsPage'

/**
 * 这一屏的判据都是**读者能看见的行为**，不是内部函数被调了几次：
 * 首帧不先画结论、关着时不显示上一次的令牌、掩码态复制的是真值、
 * 「没接线」不给动作而「读不出」给重试。
 */

const URL = 'http://127.0.0.1:8790/mcp'
const TOKEN = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4'
const NEXT_TOKEN = 'ffffffffffffffffffffffffffffffffffffffffffffffff'

function status(overrides: Partial<LocalMcpStatus> = {}): LocalMcpStatus {
  return {
    enabled: true,
    running: true,
    url: URL,
    token: TOKEN,
    toolCount: 31,
    lastError: null,
    ...overrides
  }
}

function bridge(overrides: Partial<LocalMcpBridge> = {}): LocalMcpBridge {
  return {
    status: vi.fn(async () => status()),
    setEnabled: vi.fn(async (enabled: boolean) => status({ enabled, running: enabled })),
    resetToken: vi.fn(async () => status({ token: NEXT_TOKEN })),
    ...overrides
  }
}

function mount(client: LocalMcpBridge | null): ReturnType<typeof renderWithConfirm> {
  return renderWithConfirm(<LocalMcpSettingsPage language="zh-CN" client={client} />)
}

function buttonByText(host: HTMLElement, label: string): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => (candidate.textContent ?? '').replace(/\s+/gu, '') === label
  )
  if (button === undefined) throw new Error(`no button labelled ${label}`)
  return button
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('本机 MCP 设置页', () => {
  it('首帧只说「正在读」，不先把结论画出来', async () => {
    let resolveRead: (value: unknown) => void = () => undefined
    const readStatus = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          resolveRead = resolve
        })
    )
    const view = mount(bridge({ status: readStatus }))
    await view.settle()

    expect(view.host.textContent).toContain('正在读取本机 MCP 状态…')
    expect(view.host.textContent).not.toContain('未监听')
    expect(view.host.querySelector('[data-row-switch="local-mcp"]')).toBeNull()

    await act(async () => resolveRead(status()))
    await view.settle()

    expect(view.host.querySelector('[data-row-switch="local-mcp"]')).not.toBeNull()
    expect(view.host.textContent).toContain('正在监听')
    await view.unmount()
  })

  it('三条 IPC 没接时不画开关：说清「平台侧还没接通」，一个动作都不给', async () => {
    const view = mount(null)
    await view.settle()

    expect(view.host.textContent).toContain('这项能力平台侧还没接通')
    expect(view.host.querySelector('[data-row-switch="local-mcp"]')).toBeNull()
    expect(buttonByText.bind(null, view.host, '重试')).toThrow()
    await view.unmount()
  })

  it('开关点了就写一次，勾选以主进程回的现状为准（不在本地先翻转）', async () => {
    const setEnabled = vi.fn(async (enabled: boolean) => status({ enabled, running: enabled }))
    const view = mount(bridge({ setEnabled }))
    await view.settle()

    const toggle = view.host.querySelector<HTMLElement>('[data-row-switch="local-mcp"]')
    expect(toggle?.getAttribute('aria-checked')).toBe('true')

    await click(toggle!)
    await view.settle()

    expect(setEnabled).toHaveBeenCalledTimes(1)
    expect(setEnabled).toHaveBeenCalledWith(false)
    expect(toggle?.getAttribute('aria-checked')).toBe('false')
    await view.unmount()
  })

  it('令牌默认掩码，展开可见，复制的是真值而不是掩码', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const view = mount(bridge())
    await view.settle()

    expect(view.host.querySelector('[data-local-mcp-token]')?.textContent).toBe('••••••••')

    await click(view.host.querySelector<HTMLElement>('[aria-label="显示令牌"]')!)
    await view.settle()
    expect(view.host.querySelector('[data-local-mcp-token]')?.textContent).toBe(TOKEN)

    await click(view.host.querySelector<HTMLElement>('[aria-label="复制令牌"]')!)
    await view.settle()
    expect(writeText).toHaveBeenCalledWith(TOKEN)
    expect(writeText).not.toHaveBeenCalledWith('••••••••')
    await view.unmount()
  })

  it('关着时地址就在（弱化、可复制），令牌不出现——盘上那枚旧令牌不外露', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const view = mount(
      bridge({ status: vi.fn(async () => status({ enabled: false, running: false, token: '' })) })
    )
    await view.settle()

    const address = view.host.querySelector('[data-local-mcp-address]')
    expect(address?.textContent).toBe(URL)
    expect(address?.getAttribute('data-muted')).toBe('true')
    expect(view.host.querySelector('[data-local-mcp-token]')).toBeNull()
    expect(view.host.textContent).not.toContain(TOKEN)

    // 关着也能把地址抄走：这正是「先填客户端配置、再打开开关」那一步。
    await click(view.host.querySelector<HTMLElement>('[aria-label="复制地址"]')!)
    await view.settle()
    expect(writeText).toHaveBeenCalledWith(URL)
    await view.unmount()
  })

  it('打开后地址不再弱化，令牌也出现（同一条用例钉住两端）', async () => {
    const view = mount(bridge())
    await view.settle()

    expect(view.host.querySelector('[data-local-mcp-address]')?.getAttribute('data-muted')).toBe('false')
    expect(view.host.querySelector('[data-local-mcp-token]')).not.toBeNull()
    await view.unmount()
  })

  it('重置令牌：先问一次，确认后只写一次，并且说清旧令牌立即失效', async () => {
    const resetToken = vi.fn(async () => status({ token: NEXT_TOKEN }))
    const view = mount(bridge({ resetToken }))
    await view.settle()

    await click(view.host.querySelector<HTMLElement>('[data-row-action="reset-token"]')!)
    const dialog = await view.waitForDialog()
    expect(dialog?.textContent).toContain('旧令牌立即失效')
    expect(resetToken).not.toHaveBeenCalled()

    await view.clickDialogButton('重置令牌')
    await view.settle()

    expect(resetToken).toHaveBeenCalledTimes(1)
    expect(view.host.textContent).toContain('令牌已重置，旧令牌立即失效。')
    await view.unmount()
  })

  it('端口被占用：点名那个端口，并给重试（腾出端口之后重试真的能成）', async () => {
    const busyStatus = status({ enabled: true, running: false, lastError: 'port-in-use: 8790' })
    const setEnabled = vi.fn(async (enabled: boolean) => busyStatus)
    const view = mount(bridge({ status: vi.fn(async () => busyStatus), setEnabled }))
    await view.settle()

    expect(view.host.textContent).toContain('端口 8790 被占用')
    expect(view.host.textContent).toContain('未监听')

    await click(buttonByText(view.host, '重试'))
    await view.settle()
    expect(setEnabled).toHaveBeenCalledTimes(1)
    expect(setEnabled).toHaveBeenCalledWith(true)
    await view.unmount()
  })

  it('读不出来是错误态加重试，不是白屏也不是「未启用」', async () => {
    const view = mount(bridge({ status: vi.fn(async () => Promise.reject(new Error('ipc down'))) }))
    await view.settle()

    expect(view.host.textContent).toContain('读取失败')
    expect(view.host.textContent).toContain('重试')
    expect(view.host.querySelector('[data-row-switch="local-mcp"]')).toBeNull()
    await view.unmount()
  })

  it('开关没存上：开关留在原位，只说这次没保存上，不显示内部码', async () => {
    const setEnabled = vi.fn(async () => Promise.reject(new Error('write failed')))
    const view = mount(bridge({ setEnabled }))
    await view.settle()

    const toggle = view.host.querySelector<HTMLElement>('[data-row-switch="local-mcp"]')
    await click(toggle!)
    await view.settle()

    expect(view.host.textContent).toContain('这次没有保存上')
    expect(view.host.textContent).not.toContain('write failed')
    expect(toggle?.getAttribute('aria-checked')).toBe('true')
    await view.unmount()
  })
})