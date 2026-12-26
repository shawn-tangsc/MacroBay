import { useEffect, useState, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { HomeEventTradeConclusionCard } from '../../contracts/eventTradeRecords'
import { eventTradeClient } from '../read/eventTradeClient'
import { actionLine, allocationLabel, confidenceLabel, stopSummary } from '../format/eventTradePresentation'
import './eventTradeHomeCard.css'

type View = Readonly<{ state: 'loading' }> | HomeEventTradeConclusionCard

/**
 * 辰龙 · 事件驱动策略师 · 首页结论卡（真实读口 queryHomeEventTradeConclusionCard）。
 * 只放当前未过期的建议摘要：卡内最多 2 条 + 显式「还有 N 条」；不出现队列/定价/证据/记录/复盘。
 * 空态固定文案「现在没有未过期的交易建议」；读不到是单独的错误态 + 再试一次。
 */
export function EventTradeConclusionCard(): ReactElement {
  const formatTime = useShellTimeFormat()
  const [view, setView] = useState<View>({ state: 'loading' })
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let active = true
    const run = async (): Promise<void> => {
      const next = await eventTradeClient.queryHomeConclusionCard(new Date().toISOString())
      if (active) setView(next)
    }
    void run()
    const timer = setInterval(() => { void run() }, 60_000)
    return () => { active = false; clearInterval(timer) }
  }, [reloadTick])

  return (
    <section className="et-home-card" aria-label="辰龙 · 事件驱动策略师">
      <header className="et-home-card__head">
        <span className="et-home-card__dot" aria-hidden="true" />
        <h3>辰龙 · 事件驱动策略师</h3>
        <span className="et-home-card__badge">启用</span>
      </header>
      {/* state-ternary: reviewed — 四态互斥且各自独立呈现：loading 只转圈，读失败走 unavailable 错误态+再试一次，不会藏掉已有内容 */}
      {view.state === 'loading' ? <LoadingState label="读取中" minHeight={48} /> : null}
      {view.state === 'unavailable' ? (
        <div className="et-home-card__more">
          现在拿不到交易建议（{view.reason}）
          <button className="et-home-card__retry" type="button" onClick={() => setReloadTick((value) => value + 1)}>再试一次</button>
        </div>
      ) : null}
      {/* state-ternary: reviewed — empty 是「确实没有未过期建议」，与读失败分开；列表只在 available 渲染，由数据长度决定有无行 */}
      {view.state === 'empty' ? <div className="et-home-card__more">现在没有未过期的交易建议</div> : null}
      {view.state === 'available' ? (
        <>
          <ul className="et-home-card__list">
            {view.items.map((item) => (
              <li className="et-home-card__row" key={`${item.recordId}:${item.version}`}>
                <div className="et-home-card__event">{item.eventName}</div>
                <div className="et-home-card__action">{actionLine(item.action, item.instrument, item.instrumentKind)}</div>
                <div className="et-home-card__meta">
                  <span>方向概率 {item.directionProbability}%</span>
                  <span>置信度 {confidenceLabel(item.confidence)}</span>
                  <span>{allocationLabel(item.allocation)}</span>
                </div>
                <div className="et-home-card__expiry">{formatTime(item.expiresAt)} 到期</div>
                <div className="et-home-card__stop">止损：{stopSummary(item.stop, 1).join('；')}</div>
              </li>
            ))}
          </ul>
          {view.totalCount > view.items.length
            ? <div className="et-home-card__more">还有 {view.totalCount - view.items.length} 条 · 查看全部</div>
            : null}
        </>
      ) : null}
    </section>
  )
}
