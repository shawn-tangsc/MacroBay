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
    {/* 详情第一句（PRD §2④）：范围写死在这句话里，正文档——不是灰注，也不塞进 ⓘ。 */}
    {expiry === undefined ? null : <p className="mk-dayexpiry__scope" data-day-expiry-scope>{expiry.scope}</p>}
    {/* 更早的到期没有规模记录（定稿表那条历史说明）：正文的单独一行，与状态无关，不并进 ⓘ。 */}
    {expiry === undefined ? null : <p className="mk-dayexpiry__scope mk-dayexpiry__history" data-day-expiry-history>{expiry.historyLine}</p>}
    {expiry === undefined ? null : <div className="mk-dayexpiry" data-day-expiry={expiry.state}>
      {/* 范围由**标签**承担（界面结论 §2.1：一个落点里「Deribit」只出现一次）：
          标签「Deribit 到期名义规模」已经同时指名指标与交易所，不再并排一个来源位。 */}
      <span className="mk-dayexpiry__label" data-day-expiry-label>{expiry.label}</span>
      {(expiry.legs ?? []).map((leg) => <span className="mk-dayexpiry__leg" key={leg.symbol} data-expiry-leg={leg.symbol}>
        <b>{leg.symbol}</b> {leg.amount ?? leg.word}
        {leg.share === undefined ? null : <span className="mk-dayexpiry__share"> · {leg.share}</span>}
      </span>)}
      {/* 状态词在腿之后说一次：先给有数的，再说这块缺了什么（不逐腿各写一遍）。 */}
      {expiry.word === undefined ? null : <span className="mk-dayexpiry__word" data-day-expiry-word>{expiry.word}</span>}
      {expiry.helpLines === undefined ? null : helpTrigger({ lines: expiry.helpLines })}
    </div>}
  </>
}