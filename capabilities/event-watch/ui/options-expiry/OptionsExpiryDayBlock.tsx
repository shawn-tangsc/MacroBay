import { helpTrigger } from '@platform/ui/components/popover'

import { dayCurrencyLinks, type OptionsExpiryDayCopy } from './optionsExpiryDayCopy'
import { OptionsExpiryVenueLinks } from './OptionsExpiryVenueLinks'

/**
 * 期权到期那一块：**只有一行数字**，说明句全在行尾那颗 ⓘ 里。
 *
 * 抽出来只为「同一天只许一行」（Chief 2026-11-26，与卡片同规则）：这一块挂在**到期那条事件自己
 * 的行**上，不再在当日列表上方另起一块。两处并排就是同一天两行说同一件事，读者会当成两件事。
 *
 * 正文为什么没有范围句与历史说明（用户 2026-11-26 看真机后定）：那两句是说明，不是数据——
 * 「只算这一家交易所」「更早的到期没有记录」读者要点开才需要，压在数字上方就把这一行
 * 变成一段话。所以正文只剩「标签 + 两腿金额与占比 + 状态词」，两句进 `copy.helpLines`。
 *
 * 纯展示：数据与文案都由调用方算好（`optionsExpiryForDay` 找条目、`optionsExpiryDayCopy` 取词），
 * 这里既不读数据也不判状态；四态照常出这一块——`not-collected` / `unreadable` /
 * `missing-underlying-price` 各出各自的词，不画成「没有到期」。
 */
export function OptionsExpiryDayBlock({ copy }: Readonly<{ copy: OptionsExpiryDayCopy }>): React.ReactElement {
  return <div className="mk-dayexpiry" data-day-expiry={copy.state}>
    {/* 覆盖范围**由标签承担**（Chief 2026-11-26：规模只算一家，界面必须让人看见，不能当成
        全市场的到期量）。标签「Deribit 当日合计」一个词同时说范围与口径，所以正文里不并排
        来源位；ⓘ 的范围句只说不含哪些平台、不重复交易所名——一个落点里 Deribit 只出现一次。 */}
    <span className="mk-dayexpiry__label" data-day-expiry-label>{copy.label}</span>
    {(copy.legs ?? []).map((leg) => <span className="mk-dayexpiry__leg" key={leg.symbol} data-expiry-leg={leg.symbol}>
      <b>{leg.symbol}</b> {leg.amount ?? leg.word}
      {leg.share === undefined ? null : <span className="mk-dayexpiry__share"> · {leg.share}</span>}
    </span>)}
    {/* 状态词在腿之后说一次：先给有数的，再说这块缺了什么（不逐腿各写一遍）。 */}
    {copy.word === undefined ? null : <span className="mk-dayexpiry__word" data-day-expiry-word>{copy.word}</span>}
    {/* 说明句只在浮层里：范围、更早没有记录、快照时刻、单所口径。四态都有（后两句只有有数时才有）。 */}
    {copy.helpLines.length === 0 ? null : helpTrigger({ lines: copy.helpLines })}
    {/* 三档小表在数字块**下面**（Chief 2026-11-26 定稿）：一行一档、只有档位名与这一档的规模，
        不加表头、不算百分比、不摆合计——合计就是上面那一个数，读者不用自己加。当天没有的档不出行。 */}
    {copy.series === undefined || copy.series.length === 0 ? null
      : <ul className="mk-dayexpiry__series" data-day-expiry-series>
        {copy.series.map((row, index) => <li className="mk-dayexpiry__series-row" key={`${row.tier}-${index}`} data-expiry-tier={row.tier}>
          <span className="mk-dayexpiry__series-label">{row.label}</span> {row.state === 'available' ? row.amount : row.word}
        </li>)}
      </ul>}
    {/* 重要到期日的固定解读（用户 2026-12-26 同意）：放在到期数字下面，只在周/月/季到期时出现。 */}
    {copy.impact === undefined ? null
      : <div className="mk-dayexpiry__impact" data-day-expiry-impact={copy.impact.tier}>
        <p className="mk-dayexpiry__impact-title">{copy.impact.title}</p>
        <p className="mk-dayexpiry__impact-line">{copy.impact.line}</p>
        <p className="mk-dayexpiry__impact-caveat">{copy.impact.caveat}</p>
      </div>}
    {/* 块底：外链只给**那天有数**的币种（用户 2026-11-26「详情里要有能直接打开过去的链接」）。
        与档位详情同一行、同一位置、同一条判据（`dayCurrencyLinks`）——同一天两个地方两种排法，
        读者只会以为其中一个是错的。 */}
    <OptionsExpiryVenueLinks label={copy.venueOpen} ariaTemplate={copy.venueOpenAria}
      currencies={dayCurrencyLinks(copy)} />
  </div>
}
