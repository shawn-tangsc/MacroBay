import { useCallback, useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { CurrentEventTradeItem, CurrentEventTradesView } from '../../contracts/eventTradeRecords'
import { eventTradeClient } from '../read/eventTradeClient'
import { actionLine, allocationLabel, confidenceLabel, stopSummary } from '../format/eventTradePresentation'
import type { DragonWorkbenchDetail } from './dragonWorkbenchStaticController'
import { eventTradeDetailBody } from './eventTradeDetailHtml'
import { DRAGON_WORKBENCH_DEMO_TRADES } from './dragonWorkbenchNowDemo'

type View = Readonly<{ state: 'loading' }> | CurrentEventTradesView

export type DragonWorkbenchNowLiveProps = Readonly<{
  openDetail: (detail: DragonWorkbenchDetail) => void
  countHost?: HTMLElement | null
  /** 预览用：真实读口为空时展示演示数据（用户 2026-12-25 要看半高卡片效果；确认后撤掉）。 */
  demoWhenEmpty?: boolean
}>

function marketLine(item: CurrentEventTradeItem): string {
  if (item.instrumentKind === 'crypto-perp') return `币 · 永续 · ${item.instrument.toUpperCase()} · 24/7 · 标记价`
  if (item.instrumentKind === 'crypto-spot') return `币 · 现货 · ${item.instrument.toUpperCase()} · 24/7 · 最新成交价`
  return `美股 · ${item.instrument} · 非实时`
}

/** 现在 · 纸面建议（真实读口）：有未过期建议出卡，没有出空态，读不到单独给「再试一次」。 */
export function DragonWorkbenchNowLive({ openDetail, countHost, demoWhenEmpty }: DragonWorkbenchNowLiveProps): ReactElement {
  const formatTime = useShellTimeFormat()
  const [view, setView] = useState<View>({ state: 'loading' })
  const [reloadTick, setReloadTick] = useState(0)
  const demo = demoWhenEmpty === true

  useEffect(() => {
    let active = true
    const run = async (): Promise<void> => {
      const next = await eventTradeClient.queryCurrentTrades(new Date().toISOString())
      if (active) setView(next)
    }
    void run()
    const timer = setInterval(() => { void run() }, 60_000)
    return () => { active = false; clearInterval(timer) }
  }, [reloadTick])

  useEffect(() => {
    if (countHost === null || countHost === undefined) return
    countHost.textContent = view.state === 'loading'
      ? '…'
      : view.state === 'available'
        ? `${view.items.length} 条`
        : view.state === 'empty'
          ? (demo ? `演示 ${DRAGON_WORKBENCH_DEMO_TRADES.length} 条` : '0 条')
          : '读不到'
  }, [view, countHost, demo])

  const open = useCallback(async (item: CurrentEventTradeItem, trigger: HTMLElement | null): Promise<void> => {
    const detail = await eventTradeClient.queryDetail({
      recordId: item.recordId,
      version: item.version,
      asOf: new Date().toISOString()
    })
    openDetail({ title: '判断详情', bodyHtml: eventTradeDetailBody(detail), trigger })
  }, [openDetail])

  if (view.state === 'loading') return <LoadingState label="读取中" minHeight={48} />
  if (view.state === 'unavailable') {
    return (
      <p className="now-empty">
        现在拿不到交易建议（{view.reason}）
        <button className="go" type="button" onClick={() => setReloadTick((value) => value + 1)}>再试一次</button>
      </p>
    )
  }
  if (view.state === 'empty' && !demo) return <p className="now-empty">现在没有未过期的交易建议</p>
  const items = view.state === 'available' ? view.items : DRAGON_WORKBENCH_DEMO_TRADES

  return (
    <>
      {items.map((item) => {
        const stops = stopSummary(item.stop, 1)
        const dirClass = item.action === 'buy' ? 'c-bull' : 'c-bear'
        const isDemo = item.recordId.startsWith('demo:')
        const trigger = (): void => { void open(item, null) }
        return (
          <article
            className="rec"
            key={`${item.recordId}:${item.version}`}
            {...(isDemo ? {} : {
              tabIndex: 0,
              onClick: trigger,
              onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); trigger() }
              }
            })}
          >
            <div className="rec-top">
              <span className="rec-ev">{item.eventName}</span>
              {isDemo ? <span className="tag gold">演示</span> : null}
              <span className="tag">{item.eventSourceType === 'scheduled' ? '日程' : '突发'}</span>
              <span className="chip ok rec-st">未过期</span>
            </div>
            <div className="rec-act">
              <b className={dirClass}>{actionLine(item.action, item.instrument, item.instrumentKind)}</b>
              <span className="rec-exp"><em>{formatTime(item.expiresAt)} 到期</em></span>
            </div>
            <div className="rec-mkt"><span>{marketLine(item)}</span></div>
            <div className="rec-metrics">
              <div><span>建议投入 <i className="mini-note">相对你平时仓位</i></span><b>{allocationLabel(item.allocation)}</b></div>
              <div><span>方向概率</span><b>{item.directionProbability}%</b></div>
              <div><span>置信度</span><b>{confidenceLabel(item.confidence)}</b></div>
              <div><span>纸面浮动盈亏</span><b>—</b></div>
            </div>
            <div className="rec-foot">
              <div className="rec-stop"><span>止损</span><p>{stops.join('；')}</p></div>
              {isDemo ? null : (
                <button
                  className="go"
                  type="button"
                  aria-label="查看依据"
                  onClick={(event) => { event.stopPropagation(); void open(item, event.currentTarget) }}
                >↗</button>
              )}
            </div>
          </article>
        )
      })}
    </>
  )
}
