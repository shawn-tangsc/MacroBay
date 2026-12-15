import { EventEmitter } from 'node:events'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { terminateChild } from './bypassEmbedChildKill.ts'

type FakeChild = EventEmitter & { pid: number }

function fakeChild(pid = 4321): FakeChild {
  return Object.assign(new EventEmitter(), { pid }) as FakeChild
}

describe('收子进程', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('先 SIGTERM；宽限期后仍在就 SIGKILL', () => {
    const child = fakeChild()
    const signals: string[] = []
    terminateChild({
      child: child as never,
      kill: (_pid, signal) => { signals.push(signal) },
      graceMs: 2_000,
      markIntentional: () => undefined
    })
    expect(signals).toEqual(['SIGTERM'])
    vi.advanceTimersByTime(2_000)
    expect(signals).toEqual(['SIGTERM', 'SIGKILL'])
  })

  it('进程在宽限期内退出 → 不再补 SIGKILL，定时器被清掉', () => {
    const child = fakeChild()
    const signals: string[] = []
    terminateChild({
      child: child as never,
      kill: (_pid, signal) => { signals.push(signal) },
      graceMs: 2_000,
      markIntentional: () => undefined
    })
    child.emit('exit', 0, null)
    vi.advanceTimersByTime(5_000)
    expect(signals).toEqual(['SIGTERM'])
  })

  it('「这次是我们杀的」记在进程对象自己身上，不是共享标记', () => {
    const child = fakeChild()
    const marked: unknown[] = []
    terminateChild({
      child: child as never,
      kill: () => undefined,
      graceMs: 2_000,
      markIntentional: (target) => { marked.push(target) }
    })
    expect(marked).toEqual([child])
  })

  it('没有子进程时什么都不做（幂等）', () => {
    const kill = vi.fn()
    terminateChild({ child: null, kill, graceMs: 2_000, markIntentional: () => undefined })
    expect(kill).not.toHaveBeenCalled()
  })
})
