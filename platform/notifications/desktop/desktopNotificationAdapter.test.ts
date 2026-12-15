import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * 通知适配器必须**如实**报「这次没弹出来」。
 *
 * 由来：Electron 42 起 macOS 改用 UNNotification，未签名的应用系统直接拒收，而且只在 `failed`
 * 事件里说。此前适配器 `show()` 无条件 `return { ok: true }`——于是「一条通知都没弹出来」和
 * 「弹了」在记录里长得一模一样，运行时的 `platform.desktop.blocked` 永远不会被提交，读者也看不到
 * 「桌面通知没有弹出来」。
 *
 * 判据是行为：拒收必须变成 `ok:false` 且带原因；弹出来了就得是 `ok:true`；两者都没回话时不许冒充
 * 「已弹出」（带 `no-confirmation`）。
 */

type Listener = (...args: unknown[]) => void

/**
 * 假 Notification：`vi.mock` 会被提升到 import 之前，所以这里必须用 `vi.hoisted` 定义，
 * 否则工厂里引用到的是还没初始化的绑定。
 */
const { FakeNotification } = vi.hoisted(() => {
  class FakeNotification {
    static supported = true
    static instances: FakeNotification[] = []
    static isSupported = () => FakeNotification.supported

    readonly title: string
    readonly body: string | undefined
    readonly listeners = new Map<string, Listener[]>()

    constructor(options: { title: string; body?: string }) {
      this.title = options.title
      this.body = options.body
      FakeNotification.instances.push(this)
    }

    on(event: string, listener: Listener): this {
      const current = this.listeners.get(event) ?? []
      current.push(listener)
      this.listeners.set(event, current)
      return this
    }

    removeListener(event: string, listener: Listener): this {
      const current = this.listeners.get(event) ?? []
      this.listeners.set(event, current.filter((entry) => entry !== listener))
      return this
    }

    emit(event: string, ...args: unknown[]): void {
      for (const listener of [...(this.listeners.get(event) ?? [])]) listener(...args)
    }

    show(): void {}
  }
  return { FakeNotification }
})

vi.mock('electron', () => ({ Notification: FakeNotification }))

import { createDesktopNotificationAdapter } from './desktopNotificationAdapter'

const lastNotification = () => {
  const instance = FakeNotification.instances.at(-1)
  if (instance === undefined) throw new Error('没有创建 Notification 实例')
  return instance
}

describe('desktopNotificationAdapter.show', () => {
  afterEach(() => {
    FakeNotification.instances = []
    FakeNotification.supported = true
    vi.useRealTimers()
  })

  it('系统拒收（failed）→ ok:false 且原因带原文，不再是无声的成功', async () => {
    const adapter = createDesktopNotificationAdapter({ confirmationTimeoutMs: 50 })
    const pending = adapter.show({ title: '日报已完成', body: '今天的这一期好了' })

    // 监听必须在 show() 之前就挂上，否则拒收事件会被丢掉。
    lastNotification().emit('failed', {}, 'The notification was rejected by the system')

    await expect(pending).resolves.toEqual({
      ok: false,
      reason: 'system-rejected: The notification was rejected by the system'
    })
  })

  it('failed 没有 error 文本时也给原因，不退回成功', async () => {
    const adapter = createDesktopNotificationAdapter({ confirmationTimeoutMs: 50 })
    const pending = adapter.show({ title: 'x' })
    lastNotification().emit('failed', {}, undefined)
    await expect(pending).resolves.toEqual({ ok: false, reason: 'system-rejected' })
  })

  it('真的弹出来了（show）→ ok:true', async () => {
    const adapter = createDesktopNotificationAdapter({ confirmationTimeoutMs: 50 })
    const pending = adapter.show({ title: 'x' })
    lastNotification().emit('show')
    await expect(pending).resolves.toEqual({ ok: true })
  })

  it('两个事件都没来 → 不冒充「已弹出」：ok:true 但带 no-confirmation', async () => {
    vi.useFakeTimers()
    const adapter = createDesktopNotificationAdapter({ confirmationTimeoutMs: 1500 })
    const pending = adapter.show({ title: 'x' })
    await vi.advanceTimersByTimeAsync(1500)
    await expect(pending).resolves.toEqual({ ok: true, reason: 'no-confirmation' })
  })

  it('事件先到就不再等超时（超时不会把已成功的那次改成 no-confirmation）', async () => {
    vi.useFakeTimers()
    const adapter = createDesktopNotificationAdapter({ confirmationTimeoutMs: 1500 })
    const pending = adapter.show({ title: 'x' })
    lastNotification().emit('show')
    await vi.advanceTimersByTimeAsync(5000)
    await expect(pending).resolves.toEqual({ ok: true })
  })

  it('平台不支持 → ok:false unsupported，且不创建 Notification', async () => {
    FakeNotification.supported = false
    const adapter = createDesktopNotificationAdapter({ confirmationTimeoutMs: 50 })
    await expect(adapter.show({ title: 'x' })).resolves.toEqual({ ok: false, reason: 'unsupported' })
    expect(FakeNotification.instances).toHaveLength(0)
  })
})
