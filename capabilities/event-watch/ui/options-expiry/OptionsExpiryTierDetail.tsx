import { helpTrigger } from '@platform/ui/components/popover'

import type { OptionsExpiryTierCopy } from './optionsExpiryDayCopy'
import { OptionsExpiryVenueLinks } from './OptionsExpiryVenueLinks'

/**
 * 期权到期**某一档**的详情（Chief 2026-11-26：用户「也不给我点」——档位行要能点开看数字）。
 *
 * 排法（界面设计定稿）：**这一档的合并数常显在上面**，两条腿在它下面，说明句在行尾 ⓘ，
 * 块底一行「查看期权页」+ **那天有数**的那几个币种的外链。读者第一眼拿到的是「这一档多少钱」，
 * 再往下才是「BTC 多少、ETH 多少」——与当日那一块的读法一致（先数、后拆）。
 *
 * 与当日那一块（`OptionsExpiryDayBlock`）**同一个外观、同一份说明句**，只是把镜头收窄到这一档：
 * 同一天两个地方两套说法，读者只会以为其中一个是错的。
 *
 * 纯展示：文案与数字都由 `optionsExpiryTierCopy` 算好，这里既不读数据也不判状态。
 * 某一档没有数（缺标的价）时只出那个词，**不摆合并数、也不摆腿**——0 是一个数，不是「没有」。
 */
export function OptionsExpiryTierDetail({ copy }: Readonly<{ copy: OptionsExpiryTierCopy }>): React.ReactElement {
  return <div className="mk-dayexpiry" data-expiry-tier-detail={copy.tier}>
    <span className="mk-dayexpiry__label" data-expiry-tier-label>{copy.label}</span>
    {/* 到期时刻紧跟档位名：读者点开的就是「这一档什么时候到期」。 */}
    <span className="mk-dayexpiry__at" data-expiry-tier-at>{copy.expiresAt}</span>
    {copy.state === 'available' ? <>
      {/* 合并数常显：这一档两币相加的钱，先给数、再拆腿。 */}
      <span className="mk-dayexpiry__tier-total" data-expiry-tier-total>{copy.amount}</span>
      <div className="mk-dayexpiry__tier-legs" data-expiry-tier-legs>
        {copy.legs.map((leg) => <span className="mk-dayexpiry__leg" key={leg.symbol} data-expiry-leg={leg.symbol}>
          <b>{leg.symbol}</b> {leg.amount}
          {leg.share === undefined ? null : <span className="mk-dayexpiry__share"> · {leg.share}</span>}
        </span>)}
      </div>
    </> : <span className="mk-dayexpiry__word" data-expiry-tier-word>{copy.word}</span>}
    {/* 说明句只在浮层里，与当日那一块同一份（范围 / 更早没有记录 / 快照时刻 / 单所口径）。 */}
    {copy.helpLines.length === 0 ? null : helpTrigger({ lines: copy.helpLines })}
    {/* 块底：外链按**那天这个币种有数**出，不是「这一档有数」——缺标的价格的那天，
        这一档没数、那天另一个币种却有数，入口必须还在。没有币种时组件自己返回 null。 */}
    <OptionsExpiryVenueLinks label={copy.venueOpen} ariaTemplate={copy.venueOpenAria}
      currencies={copy.dayCurrencies} />
  </div>
}