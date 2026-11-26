import { helpTrigger } from '@platform/ui/components/popover'

import type { OptionsExpiryDayCopy } from './optionsExpiryDayCopy'

/**
 * 期权到期那一块：**范围句 → 历史说明 → 数字块**，一条事件行里的一份。
 *
 * 抽出来只为「同一天只许一行」（Chief 2026-11-26，与卡片同规则）：这一块挂在**到期那条事件自己
 * 的行**上，不再在当日列表上方另起一块。两处并排就是同一天两行说同一件事，读者会当成两件事。
 *
 * 纯展示：数据与文案都由调用方算好（`optionsExpiryForDay` 找条目、`optionsExpiryDayCopy` 取词），
 * 这里既不读数据也不判状态；四态照常出这一块——`not-collected` / `unreadable` /
 * `missing-underlying-price` 各出各自的词，不画成「没有到期」。
 */
export function OptionsExpiryDayBlock({ copy }: Readonly<{ copy: OptionsExpiryDayCopy }>): React.ReactElement {
  return <>
    {/* 详情第一句（PRD §2④）：范围写死在这句话里，正文档——不是灰注，也不塞进 ⓘ。 */}
    <p className="mk-dayexpiry__scope" data-day-expiry-scope>{copy.scope}</p>
    {/* 更早的到期没有规模记录（定稿表那条历史说明）：正文的单独一行，与状态无关，不并进 ⓘ。 */}
    <p className="mk-dayexpiry__scope" data-day-expiry-history>{copy.historyLine}</p>
    <div className="mk-dayexpiry" data-day-expiry={copy.state}>
      {/* 范围由**标签**承担（界面结论 §2.1：一个落点里「Deribit」只出现一次）：
          标签「Deribit 到期名义规模」已经同时指名指标与交易所，不再并排一个来源位。 */}
      <span className="mk-dayexpiry__label" data-day-expiry-label>{copy.label}</span>
      {(copy.legs ?? []).map((leg) => <span className="mk-dayexpiry__leg" key={leg.symbol} data-expiry-leg={leg.symbol}>
        <b>{leg.symbol}</b> {leg.amount ?? leg.word}
        {leg.share === undefined ? null : <span className="mk-dayexpiry__share"> · {leg.share}</span>}
      </span>)}
      {/* 状态词在腿之后说一次：先给有数的，再说这块缺了什么（不逐腿各写一遍）。 */}
      {copy.word === undefined ? null : <span className="mk-dayexpiry__word" data-day-expiry-word>{copy.word}</span>}
      {copy.helpLines === undefined ? null : helpTrigger({ lines: copy.helpLines })}
    </div>
  </>
}
