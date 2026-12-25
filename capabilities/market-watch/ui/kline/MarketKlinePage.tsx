import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Minus, MousePointer2, RefreshCw, Trash2, TrendingUp } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import {
  MARKET_KLINE_INTERVALS,
  type KlineQueryResult,
  type MarketKlineInterval,
  type MarketKlineSymbol,
  type UserDrawing,
  type UserDrawingKind
} from '../../kline/klineContracts'
import { useMarketKlineTextKey } from '../../i18n/klineText'
import { marketKlineClient } from './klineClient'
import type { MarketKlineChartHandle } from './MarketKlineChart'
import {
  diffUserDrawings,
  formatKlinePrice,
  formatKlineTime,
  hasGaps,
  klineQueryInput,
  klineStatusOf,
  missingBarsTotal,
  retentionDaysOf,
  type KlineLanguage
} from './klineModel'
import './kline.css'

/** 图库体积大且只在有图时用：页面模块不静态带它，避免拖慢壳启动。 */
const MarketKlineChart = lazy(() => import('./MarketKlineChart').then(module => ({ default: module.MarketKlineChart })))

type View =
  | Readonly<{ kind: 'loading' }>
  | Readonly<{ kind: 'ready'; result: KlineQueryResult }>

const drawingKindLabel = (kind: UserDrawingKind, resolve: (key: string) => string): string =>
  kind === 'horizontal' ? resolve('toolHorizontal') : resolve('toolTrend')

/** 行情 K 线页面：测试菜单 `market-kline-test` 的承载组件。 */
export function MarketKlinePage(): React.ReactElement {
  const resolve = useMarketKlineTextKey()
  const language = useShellLanguage() as KlineLanguage
  const timeZone = useShellTimeZone()
  const [symbol, setSymbol] = useState<MarketKlineSymbol>('BTCUSDT')
  const [interval, setInterval] = useState<MarketKlineInterval>('5m')
  const [tick, setTick] = useState(0)
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [drawings, setDrawings] = useState<readonly UserDrawing[]>([])
  const [drawingsFailure, setDrawingsFailure] = useState<string | undefined>(undefined)
  const [aiLinesState, setAiLinesState] = useState<'not-integrated' | 'available' | 'unavailable'>('not-integrated')
  const [saveFailed, setSaveFailed] = useState(false)
  const [tool, setTool] = useState<UserDrawingKind | null>(null)
  const [selectionCount, setSelectionCount] = useState(0)
  const chartRef = useRef<MarketKlineChartHandle | null>(null)
  const savedDrawingsRef = useRef<Map<string, UserDrawing>>(new Map())

  useEffect(() => {
    savedDrawingsRef.current = new Map(drawings.map(drawing => [drawing.id, drawing]))
  }, [drawings])

  // 一次查询 = 一个窗口：只取当前品种/周期的可见段；读不到就按 unavailable 显示，不猜旧值。
  useEffect(() => {
    let alive = true
    setView({ kind: 'loading' })
    setSaveFailed(false)
    const input = klineQueryInput(symbol, interval, Date.now())
    void marketKlineClient.query(input).then(result => {
      if (alive) setView({ kind: 'ready', result })
    })
    return () => { alive = false }
  }, [symbol, interval, tick])

  // 用户画线单独一路：和 K 线读口分开，画线读不到不影响 K 线图。
  useEffect(() => {
    let alive = true
    setTool(null)
    setSelectionCount(0)
    void marketKlineClient.listDrawings(symbol).then(result => {
      if (!alive) return
      setDrawings(result.drawings)
      setDrawingsFailure(result.state === 'available' ? undefined : (result.failureCode ?? 'unavailable'))
      setAiLinesState(result.aiLines.state)
    })
    return () => { alive = false }
  }, [symbol])

  const onDrawingsChange = useCallback((next: readonly UserDrawing[]) => {
    const previous = [...savedDrawingsRef.current.values()]
    const changes = diffUserDrawings(previous, next)
    savedDrawingsRef.current = new Map(next.map(drawing => [drawing.id, drawing]))
    setDrawings(next)
    if (changes.deletes.length === 0 && changes.saves.length === 0) return
    void (async () => {
      let failed = false
      for (const id of changes.deletes) {
        if (!(await marketKlineClient.deleteDrawing(id))) failed = true
      }
      for (const drawing of changes.saves) {
        if (!(await marketKlineClient.saveDrawing(drawing))) failed = true
      }
      setSaveFailed(failed)
    })()
  }, [])

  const retry = useCallback(() => setTick(value => value + 1), [])
  const result = view.kind === 'ready' ? view.result : undefined
  const status = result === undefined ? 'loading' : klineStatusOf(result)
  const lastClosed = result?.lastClosed
  const quote = result?.quote
  const bars = result?.bars ?? []
  const chartReady = result !== undefined && result.state === 'available' && bars.length > 0
  const gaps = result?.gaps ?? []
  const statusTone = status === 'available' ? 'ok'
    : status === 'gap' ? 'warn'
      : status === 'loading' ? 'info'
        : status === 'empty' || status === 'disabled' ? 'muted' : 'bad'
  const statusKey = status === 'available' ? 'kline.statusAvailable'
    : status === 'gap' ? 'kline.statusGap'
      : status === 'loading' ? 'kline.statusLoading'
        : status === 'empty' ? 'kline.statusEmpty'
          : status === 'disabled' ? 'kline.statusDisabled' : 'kline.statusUnavailable'

  const cutoffKline = useMemo(() => {
    if (lastClosed === undefined) return resolve('noData')
    return resolve('lastClosed', {
      time: formatKlineTime(lastClosed.closeMs, timeZone, language) || '—',
      price: formatKlinePrice(lastClosed.close, language) || '—'
    })
  }, [lastClosed, language, resolve, timeZone])

  const cutoffQuote = quote?.state === 'available'
    ? resolve('quoteAsOf', {
      price: formatKlinePrice(quote.price ?? Number.NaN, language) || '—',
      time: formatKlineTime(quote.atMs, timeZone, language) || '—'
    })
    : resolve('quoteUnavailable')

  return (
    <div className="mi-kline">
      <header className="mi-kline__header">
        <div className="mi-kline__heading">
          <h1 className="mi-kline__title">{resolve('title')}</h1>
          <p className="mi-kline__subtitle">
            {resolve('subtitle')}
            <span className="mi-kline__sep" aria-hidden="true"> · </span>
            {resolve('timeZone', { timeZone })}
          </p>
        </div>
        <div className="mi-kline__controls">
          <label className="mi-kline__field">
            <span className="mi-kline__field-label">{resolve('symbol')}</span>
            <select
              className="mi-kline__select"
              aria-label={resolve('symbolAria')}
              value={symbol}
              onChange={event => setSymbol(event.target.value as MarketKlineSymbol)}
            >
              <option value="BTCUSDT">{resolve('symbolBtc')}</option>
              <option value="ETHUSDT">{resolve('symbolEth')}</option>
            </select>
          </label>
          <div className="mi-kline__interval" role="group" aria-label={resolve('intervalAria')}>
            {MARKET_KLINE_INTERVALS.map(item => (
              <button
                key={item}
                type="button"
                className="mi-kline__interval-option"
                aria-pressed={interval === item}
                onClick={() => setInterval(item)}
              >
                {item}
              </button>
            ))}
          </div>
          <IconButton
            icon={RefreshCw}
            size="md"
            ariaLabelKey="kline.refreshAria"
            resolveText={resolve}
            onSelect={retry}
            loading={view.kind === 'loading'}
          />
        </div>
      </header>

      <section className="mi-kline__cutoffs" aria-label={resolve('title')}>
        <div className="mi-kline__cutoff">
          <div className="mi-kline__cutoff-head">
            <span>{resolve('cutoffKline')}</span>
            <StatusPill tone={statusTone} labelKey={statusKey} resolveText={resolve} />
          </div>
          <p className="mi-kline__cutoff-value">{cutoffKline}</p>
          {lastClosed === undefined || result?.nextCloseMs === undefined ? null : (
            <p className="mi-kline__cutoff-note">
              {resolve('nextClose', { time: formatKlineTime(result.nextCloseMs, timeZone, language) || '—' })}
            </p>
          )}
        </div>
        <div className="mi-kline__cutoff">
          <div className="mi-kline__cutoff-head">
            <span>{resolve('cutoffQuote')}</span>
            <StatusPill
              tone={quote?.state === 'available' ? 'ok' : 'bad'}
              labelKey={quote?.state === 'available' ? 'kline.statusAvailable' : 'kline.statusUnavailable'}
              resolveText={resolve}
            />
          </div>
          <p className="mi-kline__cutoff-value">{cutoffQuote}</p>
          <p className="mi-kline__cutoff-note">{resolve('quoteSourceLabel')}</p>
        </div>
      </section>

      {view.kind === 'loading' ? (
        <LoadingState label={resolve('loading')} />
      ) : result === undefined || result.state === 'unavailable' ? (
        <StateView
          state="error"
          reasonCode="unreadable"
          size="md"
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: retry }}
          productReason={{
            key: 'mi.kline.unavailable',
            resolve: (_key, params) => resolve('errorReason', { code: params?.code ?? result?.failureCode ?? 'unavailable' })
          }}
        />
      ) : result.state === 'empty' || bars.length === 0 ? (
        result.caveats.includes('source-disabled') ? (
          <StateView
            state="disabled"
            reasonCode="target-disabled"
            size="md"
            productReason={{ key: 'mi.kline.disabled', resolve: () => resolve('disabledReason') }}
          />
        ) : result.failureCode === 'before-retention' && result.retentionDays !== null ? (
          <StateView
            state="empty"
            reasonCode="older-than-window"
            size="md"
            productReason={{
              key: 'mi.kline.beforeRetention',
              resolve: () => resolve('emptyReasonRetention', { interval, days: result.retentionDays ?? 0 })
            }}
          />
        ) : (
          <StateView
            state="empty"
            reasonCode="nothing-in-window"
            size="md"
            productReason={{ key: 'mi.kline.empty', resolve: () => resolve('emptyReason') }}
          />
        )
      ) : (
        <div className="mi-kline__body">
          <div className="mi-kline__main">
            <div className="mi-kline__toolbar" role="group" aria-label={resolve('toolGroupAria')}>
              <IconButton
                icon={MousePointer2}
                size="md"
                ariaLabelKey="kline.cursorAria"
                resolveText={resolve}
                pressed={tool === null}
                onSelect={() => setTool(null)}
              />
              <IconButton
                icon={Minus}
                size="md"
                ariaLabelKey="kline.toolHorizontalAria"
                resolveText={resolve}
                pressed={tool === 'horizontal'}
                onSelect={() => setTool('horizontal')}
              />
              <IconButton
                icon={TrendingUp}
                size="md"
                ariaLabelKey="kline.toolTrendAria"
                resolveText={resolve}
                pressed={tool === 'trend-line'}
                onSelect={() => setTool('trend-line')}
              />
              <IconButton
                icon={Trash2}
                size="md"
                ariaLabelKey="kline.drawingsDeleteSelected"
                resolveText={resolve}
                disabled={selectionCount === 0 || !chartReady}
                onSelect={() => chartRef.current?.deleteSelected()}
              />
              <span className="mi-kline__tool-state">
                {resolve('toolSelected', {
                  tool: tool === null ? resolve('toolCursor') : drawingKindLabel(tool, resolve)
                })}
              </span>
            </div>
            {hasGaps(result) ? (
              <div className="mi-kline__gaps">
                <InlineNotice tone="caution" wrap>
                  {resolve('gapMissing', { count: missingBarsTotal(gaps) })}
                </InlineNotice>
              </div>
            ) : null}
            <div className="mi-kline__canvas-wrap">
              <Suspense fallback={<LoadingState label={resolve('loading')} fill />}>
                <MarketKlineChart
                  ref={chartRef}
                  bars={bars}
                  symbol={symbol}
                  interval={interval}
                  language={language}
                  timeZone={timeZone}
                  drawings={drawings}
                  tool={tool}
                  onToolChange={setTool}
                  onDrawingsChange={onDrawingsChange}
                  onSelectionChange={setSelectionCount}
                />
              </Suspense>
            </div>
            <p className="mi-kline__footer">{resolve('footer')}</p>
          </div>

          <aside className="mi-kline__side">
            <section className="mi-kline__side-section" aria-label={resolve('drawingsTitle')}>
              <h2 className="mi-kline__side-title">{resolve('drawingsTitle')}</h2>
              {saveFailed ? (
                <InlineNotice tone="danger" wrap>{resolve('drawingsSaveFailed')}</InlineNotice>
              ) : null}
              {drawingsFailure === undefined ? null : (
                <p className="mi-kline__muted">{resolve('drawingsError')}</p>
              )}
              <p className="mi-kline__side-subtitle">{resolve('drawingsMine')}</p>
              {drawings.length === 0 ? (
                <p className="mi-kline__muted">{resolve('drawingsEmpty')}</p>
              ) : (
                <ul className="mi-kline__drawing-list">
                  {drawings.map(drawing => (
                    <li key={drawing.id} className="mi-kline__drawing">
                      <span className="mi-kline__badge">{resolve('drawingsUserBadge')}</span>
                      <span className="mi-kline__drawing-kind">{drawingKindLabel(drawing.kind, resolve)}</span>
                      <span className="mi-kline__drawing-meta">
                        {drawing.anchors.map(anchor => `${formatKlinePrice(Number(anchor.price), language) || '—'} · ${formatKlineTime(anchor.timeMs, timeZone, language) || '—'}`).join(' / ')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mi-kline__side-subtitle">{resolve('drawingsAi')}</p>
              {aiLinesState === 'not-integrated' ? (
                <p className="mi-kline__muted">{resolve('drawingsAiPending')}</p>
              ) : (
                <p className="mi-kline__muted">{resolve('aiLineRule')}</p>
              )}
            </section>
            <section className="mi-kline__side-section" aria-label={resolve('sourceTitle')}>
              <h2 className="mi-kline__side-title">{resolve('sourceTitle')}</h2>
              <p className="mi-kline__muted">{resolve('sourceKline')}</p>
              <p className="mi-kline__muted">{resolve('sourceQuote')}</p>
              <p className="mi-kline__muted">
                {resolve('sourceRetention', {
                  interval,
                  retention: retentionDaysOf(interval) === null
                    ? resolve('retentionNever')
                    : resolve('retentionDays', { days: retentionDaysOf(interval) ?? 0 })
                })}
              </p>
            </section>
          </aside>
        </div>
      )}
    </div>
  )
}
