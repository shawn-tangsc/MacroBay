import { helpTrigger } from '@platform/ui/components/popover'

import type { HolidayDayStatusCopy } from './holidayDayStatusCopy'
import type { OptionsExpiryDayCopy } from './optionsExpiryDayCopy'

/**
 * 当日列表上方的两条「这一天是什么日子 / 这一天的期权到期多大」。
 *
 * 抽出来是因为抽屉本体已经贴着体积门禁：这两条是**纯展示**（数据与文案都已由调用方算好），
 * 放在这里既不读数据也不判状态，抽屉那边只负责把它们算出来。
 *
 * 一条硬约定：**四态照常出这一行**——`not-collected` / `unreadable` / `missing-underlying-price`
 * 各出各自的词，不画成「没有到期」；合计不在这里（那是卡片合计的）。
 */
export function DayStatusRows({ status, expiry }: Readonly<{
  status?: HolidayDayStatusCopy
  expiry?: OptionsExpiryDayCopy
}>): React.ReactElement | null {
  if (status === undefined && expiry === undefined) return null
  return <>
    {status === undefined ? null : <div className="mk-daystatus" data-day-status={status.kind}>
      <span className="mk-daystatus__main">{status.main}</span>
      {status.help === undefined ? null : helpTrigger({ text: status.help })}
    </div>}
    {expiry === undefined ? null : <div className="mk-dayexpiry" data-day-expiry={expiry.state}>
      <span className="mk-dayexpiry__label">{expiry.label}</span>
      {expiry.word === undefined ? null : <span className="mk-dayexpiry__word">{expiry.word}</span>}
      {(expiry.legs ?? []).map((leg) => <span className="mk-dayexpiry__leg" key={leg.symbol} data-expiry-leg={leg.symbol}>
        <b>{leg.symbol}</b> {leg.amount}
        {leg.share === undefined ? null : <span className="mk-dayexpiry__share"> · {leg.share}</span>}
      </span>)}
      {expiry.helpLines === undefined ? null : helpTrigger({ lines: expiry.helpLines })}
    </div>}
  </>
}