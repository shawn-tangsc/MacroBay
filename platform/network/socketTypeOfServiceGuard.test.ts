import { describe, expect, it, vi } from 'vitest'

import { installSocketTypeOfServiceGuard } from './socketTypeOfServiceGuard'

type FakeTarget = {
  setTypeOfService?: (this: unknown, ...args: unknown[]) => unknown
}

function einval(): Error & { code?: string; errno?: number; syscall?: string } {
  const error = new Error('setTypeOfService EINVAL') as Error & {
    code?: string
    errno?: number
    syscall?: string
  }
  error.code = 'EINVAL'
  error.errno = -22
  error.syscall = 'setTypeOfService'
  return error
}

function throwingTarget(): FakeTarget {
  return {
    setTypeOfService() {
      throw einval()
    }
  }
}

describe('socket type-of-service guard', () => {
  it('red proof: without the guard the fake EINVAL escapes the call', () => {
    // 这条不是守卫的行为，而是它要兜住的事实：Node 24 的 undici 在 writeH1 里无保护地调它，
    // 假实现抛 EINVAL 时异常会原样冒泡（真实栈见 report）。
    const target = throwingTarget()
    expect(() => target.setTypeOfService!(0)).toThrowError(/setTypeOfService EINVAL/)
  })

  it('swallows the syscall failure, returns the socket itself, and logs only once', () => {
    const target = throwingTarget()
    const log = vi.fn()
    const handle = installSocketTypeOfServiceGuard({ target, log })

    expect(handle.installed).toBe(true)
    expect(target.setTypeOfService!.call(target, 0)).toBe(target)
    expect(target.setTypeOfService!.call(target, 0)).toBe(target)
    expect(handle.failureCount()).toBe(2)
    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith(
      'warn',
      'platform.network.socket-tos-guard',
      expect.objectContaining({ count: 1, errorCode: 'EINVAL', message: expect.stringContaining('EINVAL') })
    )
    handle.uninstall()
  })

  it('still calls a healthy implementation exactly once and keeps its return value', () => {
    const original = vi.fn(function (this: unknown) {
      return this
    })
    const target: FakeTarget = { setTypeOfService: original }
    const log = vi.fn()
    const handle = installSocketTypeOfServiceGuard({ target, log })

    const socket = { port: 443 }
    expect(target.setTypeOfService!.call(socket, 7)).toBe(socket)
    expect(original).toHaveBeenCalledTimes(1)
    expect(log).not.toHaveBeenCalled()
    expect(handle.failureCount()).toBe(0)
    handle.uninstall()
  })

  it('installs at most once per target: a second call must not double-wrap', () => {
    const original = vi.fn(function (this: unknown) {
      return this
    })
    const target: FakeTarget = { setTypeOfService: original }
    const first = installSocketTypeOfServiceGuard({ target })
    const second = installSocketTypeOfServiceGuard({ target })

    expect(first).toBe(second)
    target.setTypeOfService!.call(target, 0)
    expect(original).toHaveBeenCalledTimes(1)
    first.uninstall()
  })

  it('is a no-op when the runtime has no such method', () => {
    const target: FakeTarget = {}
    const handle = installSocketTypeOfServiceGuard({ target })
    expect(handle.installed).toBe(false)
    expect(handle.failureCount()).toBe(0)
    expect(target).not.toHaveProperty('setTypeOfService')
  })

  it('does not touch any other socket method, and restores the original on uninstall', () => {
    const original = () => 0
    const target = { setTypeOfService: original, getTypeOfService: () => 0 }
    const get = target.getTypeOfService
    const handle = installSocketTypeOfServiceGuard({ target })
    expect(target.getTypeOfService).toBe(get)
    expect(target.setTypeOfService).not.toBe(original)
    handle.uninstall()
    expect(target.setTypeOfService).toBe(original)
  })
})
