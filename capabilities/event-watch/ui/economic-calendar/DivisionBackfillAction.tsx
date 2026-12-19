import { useState, type ReactElement } from 'react'
import { Button } from 'antd'

import type { CalendarBackfillClientPort } from './calendarClientPorts'
import { useOptionalCalendarClients } from './CalendarClientsContext'
import type { EconomicCalendarText } from './economicCalendarText'

/**
 * **日历页「丑牛事业部」标题行右侧那颗「补今天缺的」**（用户 2026-12-10；Chief 判据 ⑥）。
 *
 * 行为只有三件：把今天该补的一次性放回**自动那条队列**；回实际入队条数；
 * 为 0 时写「今天没有缺的」——中性色，不是错误（那是如实结果，不是我们出错）。
 *
 * 这是**受控于宿位**的一块：标题行长什么样归区块自己（界面设计的 `business-card` 标题行），
 * 这里只出动作与结果那一行，宿位把它放进标题行右侧即可。
 */
export function DivisionBackfillAction({ client, text }: {
  client?: CalendarBackfillClientPort
  text: EconomicCalendarText
}): ReactElement {
  const injected = useOptionalCalendarClients()
  const backfill = client ?? injected?.macro
  if (backfill === undefined) throw new Error('calendar-client-provider-missing')
  const [result, setResult] = useState<number | 'unavailable' | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const run = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      const outcome = await backfill.requestTodayBackfill()
      // 读失败与「今天没有缺的」是两件事：这里没有第四种文案，失败就不显示那句计数（保持中性）。
      setResult(outcome.state === 'queued' ? outcome.enqueued : 'unavailable')
    } finally {
      setBusy(false)
    }
  }
  return <div className="mi-calendar-backfill-today" data-backfill-today>
    <Button className="text-action" disabled={busy} onClick={() => void run()} size="small" type="text">
      {text.details.backfill.todayAction}
    </Button>
    {result === undefined || result === 'unavailable' ? null
      : <span className="mi-calendar-backfill__state" data-empty={result === 0 ? 'true' : 'false'} role="status">
        {result === 0
          ? text.details.backfill.todayEmpty
          : text.details.backfill.todayResult.replace('{count}', String(result))}
      </span>}
  </div>
}
