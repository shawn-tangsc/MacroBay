import { useCallback, useEffect, useState } from 'react'

import type { JobScheduleView } from '@platform/jobs'

import { readSourceCadence, type SourceCadenceReadout } from '@capabilities/data-sources/browser'
import { subscribeSettingsRevision } from '@capabilities/data-sources/ui'

import { FUNDS_LEDGER_CAPITAL_SOURCE_IDS } from './capitalSourceSettingsModel'

/**
 * 三格的「当前间隔 / 下次采集」读数（搬前由 data-sources 的 `useSourceCadence(collectJobPrefix)` 提供）。
 *
 * 这里不写死产品前缀（能力层不认识产品 id）：按已知的三个**源项 id** 在排期里找
 * `id === sourceId` 或 `id.endsWith(':sourceId')` 的那一条，再把它交给同一个
 * `readSourceCadence` 投影——对这三格得到的读数与旧屏逐项相同。
 *
 * 读不到（桥缺失 / 调用失败）= `available: false`，界面不画读数并让 ⓘ 说明，不画成 0。
 */
type JobsBridge = Readonly<{ listSchedules?: () => Promise<JobScheduleView[]> }>

export type CapitalSourceCadenceState = Readonly<{
  available: boolean
  bySource: Readonly<Record<string, SourceCadenceReadout>>
}>

export function readCapitalSourceCadence(
  schedules: readonly JobScheduleView[]
): Readonly<Record<string, SourceCadenceReadout>> {
  const bySource: Record<string, SourceCadenceReadout> = {}
  for (const sourceId of FUNDS_LEDGER_CAPITAL_SOURCE_IDS) {
    const schedule = schedules.find((entry) => entry.id === sourceId || entry.id.endsWith(`:${sourceId}`))
    if (schedule === undefined) continue
    const prefix = schedule.id.length === sourceId.length ? '' : schedule.id.slice(0, schedule.id.length - sourceId.length)
    const readout = readSourceCadence([schedule], prefix)
    for (const [key, value] of Object.entries(readout)) bySource[key] = value
  }
  return bySource
}

export function useCapitalSourceCadence(): CapitalSourceCadenceState {
  const [state, setState] = useState<CapitalSourceCadenceState>({ available: true, bySource: {} })

  const read = useCallback((): Promise<void> => {
    const bridge = (window as unknown as { platform?: { jobs?: JobsBridge } }).platform?.jobs
    if (bridge === undefined || typeof bridge.listSchedules !== 'function') {
      setState({ available: false, bySource: {} })
      return Promise.resolve()
    }
    return bridge.listSchedules()
      .then((schedules) => { setState({ available: true, bySource: readCapitalSourceCadence(schedules) }) })
      .catch(() => { setState({ available: false, bySource: {} }) })
  }, [])

  useEffect(() => {
    let active = true
    let inFlight = false
    let queued = false
    const request = (): void => {
      if (inFlight) { queued = true; return }
      inFlight = true
      void read().finally(() => {
        inFlight = false
        if (queued) { queued = false; request() }
      })
    }
    request()
    const unsubscribe = subscribeSettingsRevision('sources', () => { if (active) request() })
    return () => { active = false; unsubscribe() }
  }, [read])

  return state
}
