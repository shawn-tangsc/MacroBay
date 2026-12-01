import { ArrowUpRight } from 'lucide-react'

import './expectationMarketLink.css'

/**
 * 「利率数学期望」标题右侧那颗常驻小箭头（用户 2026-11-27）：点开当期盘口所在的场馆页面。
 *
 * 三条边界：
 * 1. **地址为空就不渲染**——没有地址时不画箭头，也**绝不**拼一个搜索页或猜出来的 URL
 *    （点过去一定不是读者要找的那一期）。地址只从读数里来（`probability.marketUrl`）。
 * 2. **只让这颗箭头可点，整卡不点**：图上有悬停读数，整块可点会误触。
 * 3. 外链走法沿用全仓先例：`target="_blank"` 让点击成为一次「开新窗口」请求，主窗的
 *    `setWindowOpenHandler` 一律 deny 并把 http(s) 交给宿主 `openExternal`——这里不 `window.open`、
 *    也不在本窗口跳转（那会把应用本身导航走）。`rel="noreferrer"` 与官网按钮同一口径。
 */
export function ExpectationMarketLink({ href, label }: Readonly<{
  /** 场馆页面地址；空串或未给都不渲染。 */
  href?: string
  /** 读屏名（调用方从文案表解析）：图标本身不进无障碍树。 */
  label: string
}>): React.ReactElement | null {
  if (href === undefined || href === '') return null
  return <a className="mk-market-link" href={href} target="_blank" rel="noreferrer"
    aria-label={label} data-market-link>
    {/* 可点信号：12px 常驻小箭头，随链接取色（静止是次级色），不另造颜色。 */}
    <ArrowUpRight size={12} aria-hidden="true" />
  </a>
}
