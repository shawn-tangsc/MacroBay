// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it } from 'vitest'

import { useClockCalendarWindow } from './useUpcomingStructureDays'

/**
 * **「现在」每帧都变，不许因此每帧都读两个月**（Chief 2026-12-10，真机 12 次/秒的根因）。
 *
 * 现场：`DashboardMacroRow` 每次渲染 `const nowIso = now().toISOString()`，而
 * `useClockCalendarWindow` 把它当依赖；它一变就重跑，一次读「今天到 +30 天」跨的两个月——
 * 日志里正好是 2026-12 / 2027-01 交替，8 分钟 6117 条。
 *
 * 判据：宿主连续渲染 20 帧（每帧都换一个更晚的 nowIso），读口只被调用**两个月两次**；
 * 分钟推进后才允许再读一轮。红证：把依赖换回 `nowIso` 本体 → 每次渲染都读（20 帧 = 40 次）。
 */
let reads: string[] = []
const reader = async (month: string): Promise<null> => { reads.push(month); return null }
const metricConceptOf = (metricKey: string): string => metricKey
let latest: ReturnType<typeof useClockCalendarWindow> | undefined
let root: ReturnType<typeof createRoot> | undefined

function Probe({ nowIso }: Readonly<{ nowIso: string }>): null {
  latest = useClockCalendarWindow({
    metricConceptOf, enabled: true, readCalendarMonth: reader, asOf: nowIso, nowIso, today: '2026-12-09', locale: 'zh-CN'
  })
  return null
}

afterEach(async () => {
  if (root !== undefined) await act(async () => root!.unmount())
  root = undefined
})

it('宿主每帧换 nowIso：两个月各读一次，不是每帧读一遍', async () => {
  reads = []
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const base = Date.parse('2026-12-09T19:00:00.000Z')
  await act(async () => root!.render(<Probe nowIso={new Date(base).toISOString()} />))
  await act(async () => { await Promise.resolve() })

  for (let frame = 1; frame <= 20; frame += 1) {
    await act(async () => root!.render(<Probe nowIso={new Date(base + frame * 1_000).toISOString()} />))
  }
  await act(async () => { await Promise.resolve() })
  // 窗口跨 2026-12 与 2027-01：**各一次**。
  expect(reads).toEqual(['2026-12', '2027-01'])
  expect(latest?.days).toEqual([])
})

it('分钟推进之后允许再读一轮（不是永久缓存）', async () => {
  reads = []
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const base = Date.parse('2026-12-09T19:00:00.000Z')
  await act(async () => root!.render(<Probe nowIso={new Date(base).toISOString()} />))
  await act(async () => { await Promise.resolve() })
  expect(reads).toHaveLength(2)

  await act(async () => root!.render(<Probe nowIso={new Date(base + 61_000).toISOString()} />))
  await act(async () => { await Promise.resolve() })
  expect(reads).toHaveLength(4)
})
