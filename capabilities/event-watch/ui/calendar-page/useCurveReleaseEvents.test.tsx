// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'

import type { PolicyPathReading } from '@capabilities/macro-research'
import { useCurveReleaseEvents, type CurveReleaseEvent } from './useCurveReleaseEvents'

/**
 * 标准表月页只带主身份 `eventNameKey`、没有 `measureKeys`。
 * 钟表按 `measureKeys` 把发布挂到四类指标上；这里钉住「缺 measureKeys 时用 eventNameKey 顶上」，
 * 否则当天的 PCE/CPI 挂不上环，中心退回利率路径。
 */
let latest: readonly CurveReleaseEvent[] | undefined
let root: ReturnType<typeof createRoot> | undefined

function Probe(): null {
  latest = useCurveReleaseEvents({
    enabled: true,
    asOf: '2026-12-23T13:40:00.000Z',
    locale: 'zh',
    readCalendarMonth: async () => ({
      events: [{
        scheduledAt: '2026-12-23T13:30:00.000Z',
        title: 'Core PCE',
        eventNameKey: 'US.CORE_PCE.SA.YOY'
      }],
      sources: []
    }) as never,
    reading: {
      probability: { series: [{ at: '2026-12-01T00:00:00.000Z' }, { at: '2026-12-31T00:00:00.000Z' }] }
    } as unknown as PolicyPathReading
  })
  return null
}

afterEach(async () => {
  if (root !== undefined) await act(async () => root!.unmount())
  root = undefined
  latest = undefined
  vi.restoreAllMocks()
})

it('标准行没有 measureKeys 时用 eventNameKey 作为测度身份', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(<Probe />))
  await act(async () => { await Promise.resolve() })
  expect(latest).toEqual([{
    at: '2026-12-23T13:30:00.000Z',
    label: 'Core PCE',
    eventNameKey: 'US.CORE_PCE.SA.YOY',
    measureKeys: ['US.CORE_PCE.SA.YOY']
  }])
})
