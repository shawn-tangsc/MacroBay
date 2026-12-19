import { useState, type ReactElement } from 'react'
import { Button } from 'antd'

import type { EconomicCalendarText } from './economicCalendarText'

/**
 * **详情顶部那颗「整条让丑牛查一遍」**（用户 2026-12-10；形态按界面设计）。
 *
 * 只做两件事：把三项一起派出去；回一行「已派 N 项」。**一项都不可查时整颗不出现**——
 * 摆一个点了什么也不会发生的入口，比不摆更坏（与行尾那颗同一个判据：`available`）。
 *
 * `N` 是**实际入队条数**（受并发 2 与次数上限约束后真正进队的），不是「这条缺几项」。
 */
export function CalendarBackfillAllAction({ available, onRequest, text }: {
  /** 至少有一项现在可查才画（判据来自主进程，不在这里重判）。 */
  available: boolean
  /** 回实际入队条数；`0` 也照实说（那是「都查过了/次数用满」，不是失败）。 */
  onRequest: () => Promise<number>
  text: EconomicCalendarText
}): ReactElement | null {
  const [result, setResult] = useState<number | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  if (!available) return null
  const run = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try { setResult(await onRequest()) } finally { setBusy(false) }
  }
  return <div className="mi-calendar-backfill-all" data-backfill-all>
    <Button className="text-action" disabled={busy} onClick={() => void run()} size="small" type="text">
      {text.details.backfill.queryAll}
    </Button>
    {result === undefined ? null
      : <span className="mi-calendar-backfill__state" role="status">
        {text.details.backfill.allResult.replace('{count}', String(result))}
      </span>}
  </div>
}
