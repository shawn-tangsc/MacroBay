import { useCallback, useEffect, useState, type ReactElement } from 'react'
import { Info } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { Popover } from '@platform/ui/components/popover'
import { LoadingState } from '@platform/ui/components/loading'
import { Tooltip } from '@platform/ui/components/tooltip'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { CurrentEventTradeItem, CurrentEventTradesView, EventTradeDetailView } from '../../contracts/eventTradeRecords'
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

const INFO_TEXT = Object.freeze({
  investHint: 'dragonWorkbench.info.investHint',
  investAria: 'dragonWorkbench.info.investAria',
  probAria: 'dragonWorkbench.info.probAria',
  confAria: 'dragonWorkbench.info.confAria'
})

function resolveInfoText(key: string): string {
  if (key === INFO_TEXT.investHint) return '相对你平时仓位'
  if (key === INFO_TEXT.investAria) return '建议投入的相对仓位说明'
  if (key === INFO_TEXT.probAria) return '方向概率的依据'
  if (key === INFO_TEXT.confAria) return '置信度的依据'
  return key
}

function marketLine(item: CurrentEventTradeItem): string {
  if (item.instrumentKind === 'crypto-perp') return `币 · 永续 · ${item.instrument.toUpperCase()} · 24/7 · 币安 fapi 标记价`
  if (item.instrumentKind === 'crypto-spot') return `币 · 现货 · ${item.instrument.toUpperCase()} · 24/7 · 最新成交价`
  return `美股 · 美元 · ${item.instrument} · 非实时`
}

function priceText(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

function remainingText(expiresAt: string, nowMs: number): string {
  const remaining = Date.parse(expiresAt) - nowMs
  if (!Number.isFinite(remaining)) return ''
  if (remaining <= 0) return '已到期'
  const total = Math.floor(remaining / 1_000)
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3_600)
  const minutes = Math.floor((total % 3_600) / 60)
  const seconds = total % 60
  if (days > 0) return `还剩 ${days} 天 ${hours} 小时`
  if (hours > 0) return `还剩 ${hours} 小时 ${minutes} 分`
  return `还剩 ${minutes} 分 ${seconds} 秒`
}

/** 演示卡点「查看依据」时用同一份详情骨架，正文明标演示数据。 */
function demoDetailOf(item: CurrentEventTradeItem): EventTradeDetailView {
  return {
    state: 'available',
    phase: 'open',
    revision: {
      recordId: item.recordId,
      version: item.version,
      eventKey: item.recordId,
      eventName: item.eventName,
      eventSourceType: item.eventSourceType,
      action: item.action,
      instrument: item.instrument,
      instrumentKind: item.instrumentKind,
      allocation: item.allocation,
      horizon: '60m',
      stop: item.stop,
      directionProbability: item.directionProbability,
      directionProbabilityBasis: item.directionProbabilityBasis ?? '演示数据',
      confidence: item.confidence,
      confidenceBasis: item.confidenceBasis ?? '演示数据',
      basis: '演示数据，仅看版式。',
      evidenceRefIds: [],
      why: '演示数据，仅看版式。',
      priceBasis: item.priceBasis,
      entry: item.entry,
      expiryDueAt: item.expiresAt,
      publishedAt: item.publishedAt,
      dataCutoff: item.publishedAt,
      runId: 'demo',
      snapshot: { id: 'demo', sha256: '0'.repeat(64) },
      marketImplied: { state: 'none' }
    }
  }
}

/** 现在 · 纸面建议（真实读口）：有未过期建议出卡，没有出空态，读不到单独给「再试一次」。 */
export function DragonWorkbenchNowLive({ openDetail, countHost, demoWhenEmpty }: DragonWorkbenchNowLiveProps): ReactElement {
  const formatTime = useShellTimeFormat()
  const [view, setView] = useState<View>({ state: 'loading' })
  const [reloadTick, setReloadTick] = useState(0)
  const [nowMs, setNowMs] = useState(() => Date.now())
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
    const timer = setInterval(() => { setNowMs(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [])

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
    if (item.recordId.startsWith('demo:')) {
      openDetail({ title: '判断详情', bodyHtml: eventTradeDetailBody(demoDetailOf(item)), trigger })
      return
    }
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
        const stops = stopSummary(item.stop, 1, item.instrumentKind)
        const dirClass = item.action === 'buy' ? 'c-bull' : 'c-bear'
        const isDemo = item.recordId.startsWith('demo:')
        const trigger = (): void => { void open(item, null) }
        const quote = item.quote
        const quoteAvailable = quote !== undefined && quote.state === 'available'
        const pnl = item.pnlPercent
        const remaining = remainingText(item.expiresAt, nowMs)
        const currency = item.priceBasis.quoteCurrency
        return (
          <article
            className="rec"
            key={`${item.recordId}:${item.version}`}
            tabIndex={0}
            onClick={trigger}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); trigger() }
            }}
          >
            <div className="rec-top">
              <span className="rec-ev">{item.eventName}</span>
              {isDemo ? <span className="tag gold">演示</span> : null}
              <span className="tag">{item.eventSourceType === 'scheduled' ? '日程' : '突发'}</span>
              <span className="chip ok rec-st">未过期</span>
            </div>
            <div className="rec-act">
              <b className={dirClass}>{actionLine(item.action, item.instrument, item.instrumentKind)}</b>
              <span className="rec-exp"><em>{formatTime(item.expiresAt)} 到期</em>{remaining === '' ? null : ` · ${remaining}`}</span>
            </div>
            <div className="rec-mkt"><span>{marketLine(item)}</span></div>
            <div className="rec-metrics">
              <div>
                <span>
                  建议投入
                  <Tooltip resolveText={resolveInfoText} labelKey={INFO_TEXT.investHint}>
                    <IconButton
                      ariaLabelKey={INFO_TEXT.investAria}
                      icon={Info}
                      size="sm"
                      variant="plain"
                      resolveText={resolveInfoText}
                      onSelect={() => undefined}
                    />
                  </Tooltip>
                </span>
                <b>{allocationLabel(item.allocation)}</b>
              </div>
              <div>
                <span>
                  方向概率
                  {item.directionProbabilityBasis === undefined ? null : (
                    <Popover
                      content={<span>{item.directionProbabilityBasis}</span>}
                      trigger={(triggerProps) => (
                        <IconButton
                          {...triggerProps}
                          ariaLabelKey={INFO_TEXT.probAria}
                          icon={Info}
                          size="sm"
                          variant="plain"
                          resolveText={resolveInfoText}
                        />
                      )}
                    />
                  )}
                </span>
                <b>{item.directionProbability}%</b>
              </div>
              <div>
                <span>
                  置信度
                  {item.confidenceBasis === undefined ? null : (
                    <Popover
                      content={<span>{item.confidenceBasis}</span>}
                      trigger={(triggerProps) => (
                        <IconButton
                          {...triggerProps}
                          ariaLabelKey={INFO_TEXT.confAria}
                          icon={Info}
                          size="sm"
                          variant="plain"
                          resolveText={resolveInfoText}
                        />
                      )}
                    />
                  )}
                </span>
                <b>{confidenceLabel(item.confidence)}</b>
              </div>
              <div>
                <span>纸面浮动盈亏</span>
                <b className={pnl === undefined ? undefined : pnl >= 0 ? 'c-bull' : 'c-bear'}>
                  {pnl === undefined ? '拿不到' : `${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}%`}
                </b>
              </div>
            </div>
            <div className="rec-px">
              <div>
                <span>开仓同源价</span>
                <b>{priceText(item.entry.price)} <small>{currency}</small></b>
                <em>{formatTime(item.entry.at)} 假设成交</em>
              </div>
              <em className="arrow" aria-hidden="true">→</em>
              <div>
                <span>{item.instrumentKind === 'crypto-perp' ? '标记价' : '现价'}</span>
                {quoteAvailable ? (
                  <>
                    <b>{priceText(quote.price)} <small>{currency}</small></b>
                    <em>截至 {formatTime(quote.observedAt)}</em>
                  </>
                ) : (
                  <>
                    <b>现价拿不到</b>
                    <em>{quote !== undefined && quote.state === 'unavailable' ? quote.reason : '暂时读不到'}</em>
                  </>
                )}
              </div>
            </div>
            <div className="rec-foot">
              <div className="rec-stop"><span>止损</span><p>{stops.join('；')}</p></div>
              <button
                className="go"
                type="button"
                aria-label="查看依据"
                onClick={(event) => { event.stopPropagation(); void open(item, event.currentTarget) }}
              >查看依据 ↗</button>
            </div>
          </article>
        )
      })}
    </>
  )
}
