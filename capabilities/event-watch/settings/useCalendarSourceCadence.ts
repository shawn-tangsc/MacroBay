import { useCallback, useEffect, useState } from 'react'

import type { SourceCadenceReadout } from '@capabilities/data-sources'
import { subscribeSettingsRevision } from '@capabilities/data-sources/ui'

import { readCalendarSourceCadence } from './calendarSourcesModel'

/**
 * 日历源项的「当前间隔 / 下次采集」读数：平台 `jobs.listSchedules()` 投影，源项匹配只看
 * 「作业 id 以源项 id 结尾」（能力层不写产品 id）。口径与 data-sources 的 `useSourceCadence`
 * 逐字相同：一次全量读、挂载一次、随 `sources` 域信号重读、读失败按整批「读不到」。
 */
export function useCalendarSourceCadence(): Readonly<{
  available: boolean
  bySource: Readonly<Record<string, SourceCadenceReadout>>
}> {
  const [state, setState] = useState<Readonly<{ available: boolean; bySource: Readonly<Record<string, SourceCadenceReadout>> }>>(
    { available: true, bySource: {} }
  )
  const read = useCallback((): Promise<void> => {
    const bridge = (window as unknown as { platform?: { jobs?: { listSchedules?: () => Promise<unknown> } } }).platform?.jobs
    if (bridge === undefined || typeof bridge.listSchedules !== 'function') {
      setState({ available: false, bySource: {} })
      return Promise.resolve()
    }
    return bridge.listSchedules().then((schedules) => {
      setState({
        available: true,
        bySource: readCalendarSourceCadence((Array.isArray(schedules) ? schedules : []) as never)
      })
    }).catch(() => { setState({ available: false, bySource: {} }) })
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
