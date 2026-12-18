import { helpTrigger } from '@platform/ui/components/popover'

import type { HolidayDayStatusCopy } from '@capabilities/event-watch/ui'

/**
 * 当日列表上方**那一句**「这一天是什么日子」（休市 / 半日市 / 延后开市 / 联邦假日）。
 *
 * 抽出来是因为抽屉本体已经贴着体积门禁：它是**纯展示**（数据与文案都已由调用方算好），
 * 放在这里既不读数据也不判状态。
 *
 * 期权到期那一块**不在这里**：它是同一天的**一条事件**，那块挂在它自己的事件行上
 * （`OptionsExpiryDayBlock`）——两处并排就是同一天两行说同一件事（Chief 2026-11-26）。
 */
export function DayStatusRows({ status }: Readonly<{ status?: HolidayDayStatusCopy }>): React.ReactElement | null {
  if (status === undefined) return null
  return <div className="mk-daystatus" data-day-status={status.kind}>
    <span className="mk-daystatus__main">{status.main}</span>
    {status.help === undefined ? null : helpTrigger({ text: status.help })}
  </div>
}
