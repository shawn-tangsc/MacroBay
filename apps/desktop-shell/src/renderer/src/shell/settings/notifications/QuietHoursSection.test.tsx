// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { QuietHoursSection } from './QuietHoursSection'
import type { QuietHoursClient } from './useQuietHoursSettings'

/**
 * 免打扰时段这一组的行为判据（用户 2026-12-07）。
 *
 * 断言的都是读者能看见的处境，不是「函数被调用了几次」：
 * 默认不显示时间输入、开着没填全不写盘且明说没生效、起止相同按关闭保存、读不到设置是错误态。
 */

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function mount(client: QuietHoursClient): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<QuietHoursSection client={client} language="zh-CN" />)
  })
  return host
}

function client(overrides: Partial<QuietHoursClient> = {}): QuietHoursClient & {
  updateSettings: ReturnType<typeof vi.fn>
} {
  return {
    getSettings: vi.fn(async () => ({ notifications: {} })),
    updateSettings: vi.fn(async () => ({ ok: true })),
    ...overrides
  } as QuietHoursClient & { updateSettings: ReturnType<typeof vi.fn> }
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

/** React 的受控输入：直接改 value 不会被它的 value tracker 认到，必须走原生 setter。 */
async function typeTime(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
  await act(async () => {
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const switchOf = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-quiet-hours-switch]')
const startOf = (host: HTMLElement) => host.querySelector<HTMLInputElement>('[data-quiet-hours-start]')
const endOf = (host: HTMLElement) => host.querySelector<HTMLInputElement>('[data-quiet-hours-end]')

describe('免打扰时段', () => {
  it('没设置时：开关是关的，也没有时间输入，更没有任何预设窗口', async () => {
    const host = await mount(client())

    expect(host.querySelector('[data-quiet-hours-behavior]')?.textContent).toContain('关闭时任何时间都推手机')
    expect(switchOf(host)?.getAttribute('aria-checked')).toBe('false')
    expect(startOf(host)).toBeNull()
    expect(endOf(host)).toBeNull()
    // 反向：这里若冒出 22:00 / 08:00，就是「静悄悄替你挡通知」。
    expect(host.textContent).not.toContain('22:00')
    expect(host.textContent).not.toContain('08:00')
  })

  it('打开但没填时间：一个字都不写，并且明说还没生效', async () => {
    const fake = client()
    const host = await mount(fake)

    await click(switchOf(host)!)
    await act(async () => undefined)

    expect(startOf(host)).not.toBeNull()
    expect(fake.updateSettings).not.toHaveBeenCalled()
    expect(host.textContent).toContain('还没生效')
  })

  it('填全起止就保存一次，带的是开着的窗口', async () => {
    const fake = client()
    const host = await mount(fake)

    await click(switchOf(host)!)
    await act(async () => undefined)
    await typeTime(startOf(host)!, '22:00')
    await typeTime(endOf(host)!, '08:00')

    expect(fake.updateSettings).toHaveBeenCalledTimes(1)
    expect(fake.updateSettings).toHaveBeenCalledWith({
      notifications: { quietHours: { enabled: true, startLocalTime: '22:00', endLocalTime: '08:00' } }
    })
    expect(host.textContent).not.toContain('还没生效')
  })

  it('起止相同：按关闭保存并提示，不留下一个「显示开启、其实不挡」的开关', async () => {
    const fake = client()
    const host = await mount(fake)

    await click(switchOf(host)!)
    await act(async () => undefined)
    await typeTime(startOf(host)!, '22:00')
    await typeTime(endOf(host)!, '22:00')

    expect(fake.updateSettings).toHaveBeenLastCalledWith({
      notifications: { quietHours: { enabled: false, startLocalTime: '22:00', endLocalTime: '22:00' } }
    })
    expect(host.textContent).toContain('等于不设免打扰')
  })

  it('关掉之后收起时间输入', async () => {
    const fake = client({
      getSettings: vi.fn(async () => ({
        notifications: { quietHours: { enabled: true, startLocalTime: '22:00', endLocalTime: '08:00' } }
      }))
    })
    const host = await mount(fake)
    expect(startOf(host)).not.toBeNull()

    await click(switchOf(host)!)
    await act(async () => undefined)

    expect(startOf(host)).toBeNull()
    expect(fake.updateSettings).toHaveBeenCalledWith({
      notifications: { quietHours: { enabled: false, startLocalTime: '22:00', endLocalTime: '08:00' } }
    })
  })

  it('读不到设置：是错误态加重试，不是「开启」也不是「关闭」', async () => {
    const fake = client({ getSettings: vi.fn(async () => Promise.reject(new Error('ipc down'))) })
    const host = await mount(fake)
    await act(async () => undefined)

    expect(host.textContent).toContain('读取失败')
    expect(host.textContent).toContain('重试')
    expect(switchOf(host)).toBeNull()
  })

  it('写失败：回到上一次保存的值，并说这次没存上', async () => {
    const fake = client({
      getSettings: vi.fn(async () => ({
        notifications: { quietHours: { enabled: true, startLocalTime: '22:00', endLocalTime: '08:00' } }
      })),
      updateSettings: vi.fn(async () => Promise.reject(new Error('write failed')))
    })
    const host = await mount(fake)

    await click(switchOf(host)!)
    await act(async () => undefined)

    expect(host.textContent).toContain('这次没有保存上')
    expect(switchOf(host)?.getAttribute('aria-checked')).toBe('true')
    expect(startOf(host)?.value).toBe('22:00')
  })
})