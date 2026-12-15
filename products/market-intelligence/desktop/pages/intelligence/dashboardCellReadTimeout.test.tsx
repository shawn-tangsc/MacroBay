// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { notifySettingsRevision } from '../../shared/events/settingsRevision'
import {
  DASHBOARD_CELL_READ_TIMEOUT_MS,
  resetDashboardCellEnabledCacheForTests,
  useDashboardCellEnabled,
  type CellEnabledIo,
  type DashboardCellEnabledState
} from './dashboardCellEnabled'

/**
 * 一轮读挂住不返回（Chief 2026-12-12）：`ready` 永远 false → 整屏卡片停在「正在读取…」。
 *
 * 用户报的「莫名其妙刷不出来」就是这条：某个读口没回来。挂住等同读失败——到点按「沿用上一次」
 * 落一次就绪（首次即全启用），并留一条具名日志；迟到的真值仍照用，不丢。
 */
let root: Root | undefined
let latest: DashboardCellEnabledState | undefined

function Probe({ io }: { io: CellEnabledIo }): null {
  latest = useDashboardCellEnabled({ io })
  return null
}

async function render(io: CellEnabledIo): Promise<void> {
  vi.useFakeTimers()
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => { root!.render(createElement(Probe, { io })) })
}

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  latest = undefined
  resetDashboardCellEnabledCacheForTests()
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('格级启用表：一次读挂住不许把整屏卡在加载态', () => {
  it('读口永不返回：到时按「沿用上一次」就绪，并留具名超时日志', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const io: CellEnabledIo = { read: () => new Promise(() => undefined) }
    await render(io)
    expect(latest?.ready).toBe(false)
    await act(async () => { vi.advanceTimersByTime(DASHBOARD_CELL_READ_TIMEOUT_MS) })
    expect(latest?.ready).toBe(true)
    // 首次读超时 = 全启用（没有上一份表），不是「全关掉」。
    expect(latest?.cells).toEqual({})
    const logged = warn.mock.calls.map(call => call.map(String).join(' ')).filter(line => line.includes('MI_DASHBOARD_CELL_READ_TIMEOUT'))
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('"ports":["read"]')
    expect(logged[0]).toContain(`"elapsedMs":${DASHBOARD_CELL_READ_TIMEOUT_MS}`)
  })

  it('正常返回：不等超时就就绪，且不产生超时日志', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const io: CellEnabledIo = {
      read: async () => ({ btc: false }),
      readSelection: async () => ({ quotes: 'binance' })
    }
    await render(io)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(latest).toMatchObject({ ready: true, cells: { btc: false }, selections: { quotes: 'binance' } })
    expect(warn.mock.calls.map(call => call.map(String).join(' ')).some(line => line.includes('MI_DASHBOARD_CELL_READ_TIMEOUT'))).toBe(false)
  })

  it('超时后一次成功的重读：恢复到读到的值', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let succeed = false
    const io: CellEnabledIo = {
      read: () => succeed ? Promise.resolve({ btc: false }) : new Promise(() => undefined)
    }
    await render(io)
    await act(async () => { vi.advanceTimersByTime(DASHBOARD_CELL_READ_TIMEOUT_MS) })
    expect(latest?.ready).toBe(true)
    expect(latest?.cells).toEqual({})
    // 设置侧发来变更信号 = 这个窗口的下一轮读；此时读口已经能回值。
    succeed = true
    await act(async () => { notifySettingsRevision('sources', 'test') })
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(latest).toMatchObject({ ready: true, cells: { btc: false } })
  })
})
