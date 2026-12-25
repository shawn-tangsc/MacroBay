import { useEffect, useState } from 'react'

import type { EventTradeExpiriesView } from '../../contracts/eventTradeExpiries'
import { eventTradeClient } from '../read/eventTradeClient'

/**
 * 月度/季度到期日程：取「现在 −4h 到 现在 +N 天」的到期档，60 秒重读。
 * 过去的 4 小时用来接住已经进入「到期后 4 小时」窗口的到期日。
 */
export function useEventTradeExpiriesWindow(days: number): Readonly<{
  view: EventTradeExpiriesView | undefined
  reload: () => void
}> {
  const [view, setView] = useState<EventTradeExpiriesView | undefined>(undefined)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let active = true
    const run = async (): Promise<void> => {
      const now = new Date()
      const asOf = now.toISOString()
      const from = new Date(now.getTime() - 4 * 60 * 60 * 1_000).toISOString()
      const to = new Date(now.getTime() + days * 24 * 60 * 60 * 1_000).toISOString()
      const next = await eventTradeClient.queryExpiries({ from, to, asOf })
      if (active) setView(next)
    }
    void run()
    const timer = setInterval(() => { void run() }, 60_000)
    return () => { active = false; clearInterval(timer) }
  }, [days, tick])
  return { view, reload: () => setTick((value) => value + 1) }
}
