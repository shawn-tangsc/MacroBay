import type { ReactElement } from 'react'

import { DRAGON_STATIC_DETAILS } from '../workbench/dragonWorkbenchStaticDetails'
import './eventTradeHomeCard.css'

/**
 * 辰龙 · 事件驱动策略师 · 首页结论卡（第一阶段静态版：设计稿示例数据占位）。
 * 只放当前未过期的建议摘要：卡内最多 2 条 + 显式「还有 N 条」；不出现队列/定价/证据/记录/复盘。
 * 后续接 `queryHomeEventTradeConclusionCard` 读口与空/读不到态。
 */
export function EventTradeConclusionCard(): ReactElement {
  const advice = Object.values(DRAGON_STATIC_DETAILS.D as Record<string, Record<string, unknown>>)
  const shown = advice.slice(0, 2)
  const rest = Math.max(0, advice.length - shown.length)
  return (
    <section className="et-home-card" aria-label="辰龙 · 事件驱动策略师">
      <header className="et-home-card__head">
        <span className="et-home-card__dot" aria-hidden="true" />
        <h3>辰龙 · 事件驱动策略师</h3>
        <span className="et-home-card__badge">启用</span>
      </header>
      <ul className="et-home-card__list">
        {shown.map((item) => (
          <li className="et-home-card__row" key={String(item.ev)}>
            <div className="et-home-card__event">{String(item.ev)}</div>
            <div className="et-home-card__action">{String(item.act)}</div>
            <div className="et-home-card__meta">
              <span>方向概率 {String(item.prob)}</span>
              <span>置信度 {String(item.conf)}</span>
              <span>{String(item.invest)}</span>
            </div>
            <div className="et-home-card__expiry">{String(item.expiry)}</div>
            <div className="et-home-card__stop">止损：{Array.isArray(item.stops) ? (item.stops as string[])[0] ?? '' : ''}</div>
          </li>
        ))}
      </ul>
      {rest > 0 ? <div className="et-home-card__more">还有 {rest} 条 · 查看全部</div> : null}
    </section>
  )
}
