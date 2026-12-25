// @vitest-environment happy-dom
/**
 * 首页 zsh 分页 hook 的并发/失败判据：
 *  - loadOlder 与 pullNewer 并发，两种完成顺序都不丢更早页、游标不跳；
 *  - loadOlder 失败进入错误态，retry 只重取更早页并恢复；
 *  - loadInitial 重试期间旧的 pullNewer 响应不覆盖新的首屏/错误状态。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { HallLine, HallStreamPage, HallStreamQuery } from '@platform/agent-hall/runtime/hallStreamLog'

import { useHomeStreamLog, type HomeStreamLogPorts, type HomeStreamLogState } from './useHomeStreamLog'

const T = '2026-12-17T10:00:00.000Z'

function line(seq: number, text = `line-${seq}`): HallLine {
  return { seq, at: T, text }
}

function pageOf(
  lines: readonly HallLine[],
  over: Partial<HallStreamPage> = {}
): HallStreamPage {
  return {
    lines,
    nextBeforeSeq: null,
    nextAfterSeq: null,
    hasMoreBefore: false,
    hasMoreAfter: false,
    ...over
  }
}

function descendingSeqs(...groups: readonly (readonly HallLine[])[]): number[] {
  return groups.flat().map((entry) => entry.seq).sort((a, b) => b - a)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

let host: HTMLDivElement | undefined
let root: Root | undefined

afterEach(async () => {
  if (root !== undefined) {
    const current = root
    root = undefined
    await act(async () => { current.unmount() })
  }
  host?.remove()
  host = undefined
  document.body.replaceChildren()
})

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function mount(ports: HomeStreamLogPorts): Promise<{
  read: () => HomeStreamLogState
  api: () => ReturnType<typeof useHomeStreamLog>
}> {
  let current: ReturnType<typeof useHomeStreamLog> | undefined
  function Harness(): React.ReactElement {
    current = useHomeStreamLog({ ports, active: true })
    return createElement('div', { 'data-status': current.state.status })
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => { root!.render(createElement(Harness)) })
  await act(async () => { await current!.loadInitial() })
  await flush()
  return {
    read: () => current!.state,
    api: () => current!
  }
}

function portsOf(input: Readonly<{
  streamPage: (query?: HallStreamQuery) => Promise<HallStreamPage>
  onSubscribe?: (handler: (payload: unknown) => void) => void
}>): HomeStreamLogPorts {
  return {
    stream: async () => [],
    streamPage: input.streamPage,
    subscribeStream: (handler) => {
      input.onSubscribe?.(handler)
      return () => undefined
    }
  }
}

describe('useHomeStreamLog 并发与失败', () => {
  it.each(['older-first', 'newer-first'] as const)(
    'loadOlder 挂起期间来实时增量（%s）：两种完成顺序最终都保留两页且游标不跳',
    async (order) => {
      const initial = Array.from({ length: 10 }, (_, index) => line(index + 11))
      const older = Array.from({ length: 10 }, (_, index) => line(index + 1))
      const newer = [line(21), line(22)]
      const olderGate = deferred<HallStreamPage>()
      const newerGate = deferred<HallStreamPage>()
      let emit: ((payload: unknown) => void) | undefined
      let newerEnabled = false
      const ports = portsOf({
        onSubscribe: (handler) => { emit = handler },
        streamPage: async (query) => {
          if (query?.afterSeq !== undefined) {
            if (!newerEnabled) return pageOf([])
            return newerGate.promise
          }
          if (query?.beforeSeq !== undefined) return olderGate.promise
          return pageOf(initial, { nextBeforeSeq: 11, hasMoreBefore: true })
        }
      })
      const mounted = await mount(ports)
      expect(mounted.read().lines.map((entry) => entry.seq)).toEqual(descendingSeqs(initial))

      await act(async () => { mounted.api().loadOlder() })
      newerEnabled = true
      await act(async () => { emit?.({}) })
      await act(async () => { await Promise.resolve() })

      if (order === 'older-first') {
        await act(async () => { olderGate.resolve(pageOf(older, { hasMoreBefore: false })) })
        await flush()
        await act(async () => { newerGate.resolve(pageOf(newer)) })
        await flush()
      } else {
        await act(async () => { newerGate.resolve(pageOf(newer)) })
        await flush()
        await act(async () => { olderGate.resolve(pageOf(older, { hasMoreBefore: false })) })
        await flush()
      }

      const state = mounted.read()
      expect(state.status).toBe('ready')
      expect(state.lines.map((entry) => entry.seq)).toEqual(descendingSeqs(older, initial, newer))
      expect(state.hasMoreBefore).toBe(false)
      expect(state.loadingOlder).toBe(false)
    }
  )

  it('loadOlder 失败进入错误态并保留已读行；retry 只重取更早页后恢复', async () => {
    const initial = Array.from({ length: 10 }, (_, index) => line(index + 11))
    const older = Array.from({ length: 10 }, (_, index) => line(index + 1))
    let beforeCalls = 0
    const ports = portsOf({
      streamPage: async (query) => {
        if (query?.afterSeq !== undefined) return pageOf([])
        if (query?.beforeSeq !== undefined) {
          beforeCalls += 1
          if (beforeCalls === 1) throw new Error('older unreadable')
          return pageOf(older, { hasMoreBefore: false })
        }
        return pageOf(initial, { nextBeforeSeq: 11, hasMoreBefore: true })
      }
    })
    const mounted = await mount(ports)
    await act(async () => { mounted.api().loadOlder() })
    await flush()
    const failed = mounted.read()
    expect(failed.status).toBe('error')
    expect(failed.reason).toContain('older unreadable')
    expect(failed.failedPage).toBe('older')
    expect(failed.lines.map((entry) => entry.seq)).toEqual(descendingSeqs(initial))

    await act(async () => { mounted.api().retry() })
    await flush()
    const recovered = mounted.read()
    expect(recovered.status).toBe('ready')
    expect(recovered.reason).toBeUndefined()
    expect(recovered.lines.map((entry) => entry.seq)).toEqual(descendingSeqs(older, initial))
    expect(beforeCalls).toBe(2)
  })

  it('loadInitial 重试期间旧的 pullNewer 响应不覆盖新的首屏状态', async () => {
    const initial = [line(11), line(12)]
    const retried = [line(31), line(32)]
    const newerGate = deferred<HallStreamPage>()
    let initialCalls = 0
    let afterCalls = 0
    let newerEnabled = false
    let emit: ((payload: unknown) => void) | undefined
    const ports = portsOf({
      onSubscribe: (handler) => { emit = handler },
      streamPage: async (query) => {
        if (query?.afterSeq !== undefined) {
          if (!newerEnabled) return pageOf([])
          afterCalls += 1
          if (afterCalls === 1) return newerGate.promise
          return pageOf([])
        }
        initialCalls += 1
        return pageOf(initialCalls === 1 ? initial : retried)
      }
    })
    const mounted = await mount(ports)
    newerEnabled = true
    await act(async () => { emit?.({}) })
    await act(async () => { await Promise.resolve() })
    await act(async () => { await mounted.api().loadInitial() })
    await flush()
    await act(async () => { newerGate.resolve(pageOf([line(13)])) })
    await flush()
    expect(mounted.read().lines.map((entry) => entry.seq)).toEqual([32, 31])
  })

  it('错误态期间到达的新行在重试成功后补拉出现', async () => {
    const initial = Array.from({ length: 10 }, (_, index) => line(index + 11))
    const older = Array.from({ length: 10 }, (_, index) => line(index + 1))
    let failOlder = true
    let newLineReady = false
    let emit: ((payload: unknown) => void) | undefined
    const ports = portsOf({
      onSubscribe: (handler) => { emit = handler },
      streamPage: async (query) => {
        if (query?.afterSeq !== undefined) return pageOf(newLineReady ? [line(21)] : [])
        if (query?.beforeSeq !== undefined) {
          if (failOlder) {
            failOlder = false
            throw new Error('older failed')
          }
          return pageOf(older, { hasMoreBefore: false })
        }
        return pageOf(initial, { nextBeforeSeq: 11, hasMoreBefore: true })
      }
    })
    const mounted = await mount(ports)
    await act(async () => { mounted.api().loadOlder() })
    await flush()
    expect(mounted.read().status).toBe('error')

    newLineReady = true
    await act(async () => { emit?.({}) })
    await flush()
    expect(mounted.read().status).toBe('error')

    await act(async () => { mounted.api().retry() })
    await flush()
    await flush()
    const state = mounted.read()
    expect(state.status).toBe('ready')
    expect(state.lines.map((entry) => entry.seq)).toContain(21)
    expect(state.lines.map((entry) => entry.seq)).toEqual(descendingSeqs(older, initial, [line(21)]))
  })


  it('初始为空后第一笔实时新行仍按降序（最新在上、最旧在下）', async () => {
    let lines: HallLine[] = []
    let emit: ((payload: unknown) => void) | undefined
    const ports = portsOf({
      onSubscribe: (handler) => { emit = handler },
      streamPage: async (query) => {
        if (query?.afterSeq !== undefined) return pageOf([])
        return pageOf(lines)
      }
    })
    const mounted = await mount(ports)
    expect(mounted.read().lines).toEqual([])
    lines = [line(21), line(22)]
    await act(async () => { emit?.({}) })
    await flush()
    expect(mounted.read().lines.map((entry) => entry.seq)).toEqual([22, 21])
  })

})
