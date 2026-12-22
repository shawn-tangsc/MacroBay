import { ArrowUpRight } from 'lucide-react'

import {
  positioningEntryLinks,
  type PositioningEntryAsset,
  type PositioningEntryFact
} from './positioningEntryLinks'
import type { PositioningPanelText } from './positioningText'

/**
 * 数值旁边的外链（用户 2026-11-27，界面设计定稿）：数是链接、名字不是；箭头跟在数值右侧 4px。
 *
 * 箭头不跟涨跌色：费率那格的颜色本身就是「谁付费」这条数据，链接的装饰不许改它的意思。
 * 所以箭头取 muted（`currentColor` 落在锚点上），悬停只把它提到正文色——数值自己不动。
 *
 * 外链怎么走：`target="_blank"` 让点击成为一次开新窗口的请求，主窗的 `setWindowOpenHandler`
 * 一律 deny 并把 http(s) 交给宿主 `openExternal`——这里**不许**自己 `window.open`，也不许在本窗
 * 跳转（那会把整个应用导航走，`will-navigate` 没人拦）。`rel="noreferrer"` 与设置页同一口径。
 */
export function PositioningEntryLink({ asset, fact, value, text, children }: Readonly<{
  asset: PositioningEntryAsset
  fact: PositioningEntryFact
  /** 可见的那个数；读屏名必须把它原样念出来（label-in-name）。 */
  value: string
  text: PositioningPanelText
  children: React.ReactNode
}>): React.ReactElement {
  // 地址只从闭集表里取：这个模块里一个 URL 片段都不出现。
  const href = positioningEntryLinks[asset][fact]
  const factLabel = fact === 'funding' ? text.fundingFact : text.notional
  const ariaLabel = text.entryAria
    .replace('{asset}', text.assets[asset])
    .replace('{fact}', factLabel)
    .replace('{value}', value)
    .replace('{venue}', text.venue.binance)
  return (
    <a className="mi-positioning-panel__entry" data-asset={asset} data-fact={fact}
      href={href} target="_blank" rel="noreferrer" aria-label={ariaLabel}>
      {children}
      {/* 只表示「点开去别处」：不报名、不抢读数的注意力，颜色由锚点给。 */}
      <ArrowUpRight aria-hidden="true" size={12} strokeWidth={1.5} />
    </a>
  )
}
