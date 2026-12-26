// @vitest-environment happy-dom
/**
 * 首页 DSH 全天用量 hook 的加载/刷新/竞态判据：
 *  - 首载 loading→ready；缺端口/失败 unavailable（不带 0）；
 *  - days 为空不发请求；真零来自 available 的 0；
 *  - 飞行中再触发只补跑一次；旧响应按代数丢弃不覆盖新结果；
 *  - active false→true 触发刷新。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import {
  HOME_DSH_USAGE_RETRY_DELAY_MS,
  useHomeDshDailyUsage,
  type HomeDshDailyUsagePorts,
  type HomeDshDailyUsageRequest,
  type HomeDshDailyUsageResponse
} from './useHomeDshDailyUsage'
import type { HomeDshUsageView } from './homeDshUsageTypes'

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

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function wait(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

async function mount(ports: HomeDshDailyUsagePorts, input: Readonly<{
  timeZone?: string
  days: readonly string[]
  active?: boolean
  refreshKey?: string | number
}>): Promise<{
  read: () => HomeDshUsageView
  rerender: (next: Readonly<{ timeZone?: string; days: readonly string[]; active?: boolean; refreshKey?: string | number }>) => Promise<void>
  unmount: () => Promise<void>
}> {
  let latest: HomeDshUsageView = { status: 'loading' }
  function Harness(props: Readonly<{ timeZone?: string; days: readonly string[]; active?: boolean; refreshKey?: string | number }>): React.ReactElement {
    latest = useHomeDshDailyUsage({ ports, ...props, active: props.active ?? true })
    return createElement('div', { 'data-status': latest.status })
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => { root!.render(createElement(Harness, input)) })
  await flush()
  return {
    read: () => latest,
    rerender: async (next) => {
      await act(async () => { root!.render(createElement(Harness, next)) })
      await flush()
    },
    unmount: async () => {
      if (root === undefined) return
      const current = root
      root = undefined
      await act(async () => { current.unmount() })
    }
  }
}

describe('useHomeDshDailyUsage', () => {
  it('旧端口无 dshDailyUsage → unavailable，不发请求、不显示 0', async () => {
    const mounted = await mount({}, { days: ['2026-12-26'] })
    expect(mounted.read().status).toBe('unavailable')
    expect('byDay' in mounted.read()).toBe(false)
  })

  it('首载 loading→ready；days 空不发请求；真零显示为 0', async () => {
    const calls: HomeDshDailyUsageRequest[] = []
    const gate = deferred<HomeDshDailyUsageResponse>()
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async (input) => {
        calls.push(input)
        return gate.promise
      }
    }
    const mounted = await mount(ports, { timeZone: 'Asia/Shanghai', days: ['2026-12-26'] })
    expect(mounted.read().status).toBe('loading')
    await act(async () => { gate.resolve({ state: 'available', days: [{ day: '2026-12-26', totalTokens: 0, calls: 0 }] }) })
    await flush()
    expect(mounted.read()).toEqual({
      status: 'ready',
      byDay: { '2026-12-26': { totalTokens: 0, calls: 0 } }
    })
    expect(calls[0]).toEqual({ timeZone: 'Asia/Shanghai', days: ['2026-12-26'] })
  })

  it('空 days 不发请求且保持 loading；days 从空变非空先 loading 再 ready', async () => {
    let calls = 0
    const gate = deferred<HomeDshDailyUsageResponse>()
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async () => {
        calls += 1
        return gate.promise
      }
    }
    const mounted = await mount(ports, { days: [] })
    expect(mounted.read()).toEqual({ status: 'loading' })
    expect(calls).toBe(0)
    await mounted.rerender({ days: ['2026-12-26'] })
    expect(mounted.read()).toEqual({ status: 'loading' })
    expect(calls).toBe(1)
    await act(async () => { gate.resolve({ state: 'available', days: [{ day: '2026-12-26', totalTokens: 7, calls: 1 }] }) })
    await flush()
    expect(mounted.read()).toEqual({ status: 'ready', byDay: { '2026-12-26': { totalTokens: 7, calls: 1 } } })
  })

  it('刷新期间保留旧值，失败切 unavailable；飞行中再次触发只补跑一次', async () => {
    let calls = 0
    const first = deferred<HomeDshDailyUsageResponse>()
    const second = deferred<HomeDshDailyUsageResponse>()
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async () => {
        calls += 1
        if (calls === 1) return first.promise
        if (calls === 2) return second.promise
        return { state: 'unavailable', reasonCode: 'usage-db-missing' }
      }
    }
    const mounted = await mount(ports, { days: ['2026-12-26'], refreshKey: 1 })
    await act(async () => { first.resolve({ state: 'available', days: [{ day: '2026-12-26', totalTokens: 120, calls: 3 }] }) })
    await flush()
    expect(mounted.read().status).toBe('ready')

    await mounted.rerender({ days: ['2026-12-26'], refreshKey: 2 })
    expect(mounted.read().status).toBe('ready')
    await mounted.rerender({ days: ['2026-12-26'], refreshKey: 3 })
    expect(calls).toBe(2)
    await act(async () => { second.resolve({ state: 'unavailable', reasonCode: 'usage-db-missing' }) })
    await flush()
    expect(calls).toBe(3)
    expect(mounted.read()).toEqual({ status: 'unavailable', reasonCode: 'usage-db-missing' })
  })

  it('days 变化时旧响应按代数丢弃，不覆盖新请求结果', async () => {
    const oldGate = deferred<HomeDshDailyUsageResponse>()
    const newGate = deferred<HomeDshDailyUsageResponse>()
    let calls = 0
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async () => {
        calls += 1
        return calls === 1 ? oldGate.promise : newGate.promise
      }
    }
    const mounted = await mount(ports, { days: ['2026-12-25'] })
    await mounted.rerender({ days: ['2026-12-26'] })
    // 请求键变化先切 loading（不保留旧日期值）；单飞：旧请求未回时先记补跑。
    expect(mounted.read()).toEqual({ status: 'loading' })
    expect(calls).toBe(1)
    await act(async () => { oldGate.resolve({ state: 'available', days: [{ day: '2026-12-25', totalTokens: 999, calls: 9 }] }) })
    await flush()
    expect(calls).toBe(2)
    await act(async () => { newGate.resolve({ state: 'available', days: [{ day: '2026-12-26', totalTokens: 9, calls: 1 }] }) })
    await flush()
    expect(mounted.read()).toEqual({
      status: 'ready',
      byDay: { '2026-12-26': { totalTokens: 9, calls: 1 } }
    })
  })

  it('页签从非激活切回激活时刷新一次', async () => {
    let calls = 0
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async () => {
        calls += 1
        return { state: 'available', days: [{ day: '2026-12-26', totalTokens: calls, calls: 1 }] }
      }
    }
    const mounted = await mount(ports, { days: ['2026-12-26'], active: false })
    expect(calls).toBe(1)
    await mounted.rerender({ days: ['2026-12-26'], active: true })
    expect(calls).toBe(2)
  })

  it('首次 usage-query-timeout → 约 1s 后重试一次 → ready；重试前不先切读不到', async () => {
    let calls = 0
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async () => {
        calls += 1
        if (calls === 1) return { state: 'unavailable', reasonCode: 'usage-query-timeout' }
        return { state: 'available', days: [{ day: '2026-12-26', totalTokens: 42, calls: 2 }] }
      }
    }
    const mounted = await mount(ports, { days: ['2026-12-26'] })
    expect(calls).toBe(1)
    expect(mounted.read()).toEqual({ status: 'loading' })
    await wait(HOME_DSH_USAGE_RETRY_DELAY_MS + 50)
    await flush()
    expect(calls).toBe(2)
    expect(mounted.read()).toEqual({
      status: 'ready',
      byDay: { '2026-12-26': { totalTokens: 42, calls: 2 } }
    })
  })

  it('usage-db-busy 同样只重试一次', async () => {
    let calls = 0
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async () => {
        calls += 1
        if (calls === 1) return { state: 'unavailable', reasonCode: 'usage-db-busy' }
        return { state: 'available', days: [{ day: '2026-12-26', totalTokens: 1, calls: 1 }] }
      }
    }
    const mounted = await mount(ports, { days: ['2026-12-26'] })
    expect(mounted.read().status).toBe('loading')
    await wait(HOME_DSH_USAGE_RETRY_DELAY_MS + 50)
    await flush()
    expect(calls).toBe(2)
    expect(mounted.read().status).toBe('ready')
  })

  it('重试仍超时 → unavailable 并停（不再继续重试）', async () => {
    let calls = 0
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async () => {
        calls += 1
        return { state: 'unavailable', reasonCode: 'usage-query-timeout' }
      }
    }
    const mounted = await mount(ports, { days: ['2026-12-26'] })
    expect(mounted.read()).toEqual({ status: 'loading' })
    await wait(HOME_DSH_USAGE_RETRY_DELAY_MS + 50)
    await flush()
    expect(calls).toBe(2)
    expect(mounted.read()).toEqual({ status: 'unavailable', reasonCode: 'usage-query-timeout' })
    await wait(HOME_DSH_USAGE_RETRY_DELAY_MS + 50)
    expect(calls).toBe(2)
    expect(mounted.read()).toEqual({ status: 'unavailable', reasonCode: 'usage-query-timeout' })
  })

  it('卸载取消尚未触发的重试', async () => {
    let calls = 0
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async () => {
        calls += 1
        return { state: 'unavailable', reasonCode: 'usage-query-timeout' }
      }
    }
    const mounted = await mount(ports, { days: ['2026-12-26'] })
    expect(calls).toBe(1)
    await mounted.unmount()
    await wait(HOME_DSH_USAGE_RETRY_DELAY_MS + 50)
    expect(calls).toBe(1)
  })

  it('换日期键取消旧重试并只发新键请求', async () => {
    const requests: HomeDshDailyUsageRequest[] = []
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async (input) => {
        requests.push(input)
        if (input.days.includes('2026-12-25')) return { state: 'unavailable', reasonCode: 'usage-query-timeout' }
        return { state: 'available', days: [{ day: '2026-12-26', totalTokens: 8, calls: 1 }] }
      }
    }
    const mounted = await mount(ports, { days: ['2026-12-25'] })
    expect(requests).toHaveLength(1)
    await mounted.rerender({ days: ['2026-12-26'] })
    expect(requests).toHaveLength(2)
    expect(mounted.read()).toEqual({
      status: 'ready',
      byDay: { '2026-12-26': { totalTokens: 8, calls: 1 } }
    })
    await wait(HOME_DSH_USAGE_RETRY_DELAY_MS + 50)
    expect(requests).toHaveLength(2)
    expect(mounted.read().status).toBe('ready')
  })

  it('同键新刷新触发取消旧重试并重新请求', async () => {
    let calls = 0
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async () => {
        calls += 1
        if (calls === 1) return { state: 'unavailable', reasonCode: 'usage-query-timeout' }
        return { state: 'available', days: [{ day: '2026-12-26', totalTokens: 9, calls: 1 }] }
      }
    }
    const mounted = await mount(ports, { days: ['2026-12-26'], refreshKey: 1 })
    expect(calls).toBe(1)
    await mounted.rerender({ days: ['2026-12-26'], refreshKey: 2 })
    expect(calls).toBe(2)
    await wait(HOME_DSH_USAGE_RETRY_DELAY_MS + 50)
    expect(calls).toBe(2)
    expect(mounted.read().status).toBe('ready')
  })

  it('非瞬时原因（缺失/坏库等）不重试', async () => {
    let calls = 0
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async () => {
        calls += 1
        return { state: 'unavailable', reasonCode: 'usage-db-missing' }
      }
    }
    const mounted = await mount(ports, { days: ['2026-12-26'] })
    expect(calls).toBe(1)
    expect(mounted.read()).toEqual({ status: 'unavailable', reasonCode: 'usage-db-missing' })
    await wait(HOME_DSH_USAGE_RETRY_DELAY_MS + 50)
    expect(calls).toBe(1)
    expect(mounted.read()).toEqual({ status: 'unavailable', reasonCode: 'usage-db-missing' })
  })

  it('正常一次请求成功不额外请求', async () => {
    let calls = 0
    const ports: HomeDshDailyUsagePorts = {
      dshDailyUsage: async () => {
        calls += 1
        return { state: 'available', days: [{ day: '2026-12-26', totalTokens: 3, calls: 1 }] }
      }
    }
    const mounted = await mount(ports, { days: ['2026-12-26'] })
    expect(calls).toBe(1)
    expect(mounted.read().status).toBe('ready')
    await wait(HOME_DSH_USAGE_RETRY_DELAY_MS + 50)
    expect(calls).toBe(1)
  })

})
