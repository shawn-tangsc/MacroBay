import { helpTrigger } from '@platform/ui/components/popover'

import type { OptionsExpiryTierCopy } from './optionsExpiryDayCopy'

/**
 * 期权到期**某一档**的详情（Chief 2026-11-26：用户「也不给我点」——档位行要能点开看数字）。
 *
 * 一行：档位名 · 到期时刻 · BTC 与 ETH 各自的规模与看涨看跌 · ⓘ。
 * 与当日那一块（`OptionsExpiryDayBlock`）**同一个外观、同一份说明句**，只是把镜头收窄到这一档：
 * 同一天两个地方两套说法，读者只会以为其中一个是错的。
 *
 * 纯展示：文案与数字都由 `optionsExpiryTierCopy` 算好，这里既不读数据也不判状态。
 * 某一档没有数（缺标的价）时只出那个词，不补 0——0 是一个数，不是「没有」。
 */
export function OptionsExpiryTierDetail({ copy }: Readonly<{ copy: OptionsExpiryTierCopy }>): React.ReactElement {
  return <div className="mk-dayexpiry" data-expiry-tier-detail={copy.tier}>
    <span className="mk-dayexpiry__label" data-expiry-tier-label>{copy.label}</span>
    {/* 到期时刻紧跟档位名：读者点开的就是「这一档什么时候到期」。 */}
    <span className="mk-dayexpiry__at" data-expiry-tier-at>{copy.expiresAt}</span>
    {copy.legs.map((leg) => <span className="mk-dayexpiry__leg" key={leg.symbol} data-expiry-leg={leg.symbol}>
      <b>{leg.symbol}</b> {leg.amount ?? leg.word}
      {leg.share === undefined ? null : <span className="mk-dayexpiry__share"> · {leg.share}</span>}
    </span>)}
    {/* 没有按币种拆开的腿、但这一档确实有数（旧投影 / 旧消费端）：照出这一档自己的数，
        不写「未提供」——那是把「我们没带到」说成「源没给」。 */}
    {copy.amount === undefined ? null
      : <span className="mk-dayexpiry__leg" data-expiry-tier-amount>{copy.amount}</span>}
    {copy.word === undefined ? null : <span className="mk-dayexpiry__word" data-expiry-tier-word>{copy.word}</span>}
    {/* 说明句只在浮层里，与当日那一块同一份（范围 / 更早没有记录 / 快照时刻 / 单所口径）。 */}
    {copy.helpLines.length === 0 ? null : helpTrigger({ lines: copy.helpLines })}
  </div>
}