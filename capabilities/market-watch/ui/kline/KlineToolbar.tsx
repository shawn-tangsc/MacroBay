import { LineChart, Pencil, RefreshCw } from 'lucide-react'
import type { ReactElement } from 'react'

import { IconButton } from '@platform/ui/components/icon-button'

import { MARKET_KLINE_INTERVALS, type MarketKlineInterval, type MarketKlineSymbol } from '../../kline/klineContracts'
import { useMarketKlineTextKey } from '../../i18n/klineText'
import { drawingKindLabel, type KlineIndicatorState } from './klineModel'

export type KlineToolbarProps = Readonly<{
  symbol: MarketKlineSymbol
  interval: MarketKlineInterval
  indicators: KlineIndicatorState
  standardIndicatorCount: number
  tool: string | null
  chartReady: boolean
  loading: boolean
  /** 默认 true；嵌入面板由宿主控制标的/周期时传 false，工具栏只留指标/画图入口。 */
  showMarketControls?: boolean
  onSymbol?: (symbol: MarketKlineSymbol) => void
  onInterval?: (interval: MarketKlineInterval) => void
  onOpenIndicators: () => void
  onOpenDrawings: () => void
  onRefresh?: () => void
}>

/** 顶部工具栏：品种、周期、指标入口、画图入口、刷新；指标与画线工具各自收进弹窗，不在栏上铺开。 */
export function KlineToolbar(props: KlineToolbarProps): ReactElement {
  const resolve = useMarketKlineTextKey()
  const indicatorCount = Object.values(props.indicators).filter(Boolean).length + props.standardIndicatorCount
  const showMarketControls = props.showMarketControls !== false &&
    props.onSymbol !== undefined && props.onInterval !== undefined
  return (
    <div className="mi-kline__toolbar" role="toolbar" aria-label={resolve('toolbarAria')}>
      {showMarketControls ? (
        <>
          <select
            className="mi-kline__select"
            aria-label={resolve('symbolAria')}
            value={props.symbol}
            onChange={event => props.onSymbol?.(event.target.value as MarketKlineSymbol)}
          >
            <option value="BTCUSDT">{resolve('symbolBtc')}</option>
            <option value="ETHUSDT">{resolve('symbolEth')}</option>
          </select>

          <div className="mi-kline__group mi-kline__interval" role="group" aria-label={resolve('intervalAria')}>
            {MARKET_KLINE_INTERVALS.map(item => (
              <button
                key={item}
                type="button"
                className="mi-kline__interval-option"
                aria-pressed={props.interval === item}
                onClick={() => props.onInterval?.(item)}
              >
                {item}
              </button>
            ))}
          </div>
        </>
      ) : null}

      <button
        type="button"
        className="mi-kline__entry"
        data-test="kline-indicator-entry"
        aria-haspopup="dialog"
        aria-label={resolve('indicatorEntryAria', { count: indicatorCount })}
        disabled={!props.chartReady}
        onClick={props.onOpenIndicators}
      >
        <LineChart size={14} aria-hidden="true" />
        <span>{resolve('indicatorsLabel')}</span>
        {indicatorCount > 0 ? <span className="mi-kline__entry-count">{indicatorCount}</span> : null}
      </button>

      <button
        type="button"
        className="mi-kline__entry"
        data-test="kline-drawing-entry"
        aria-haspopup="dialog"
        aria-label={resolve('drawingEntryAria')}
        disabled={!props.chartReady}
        onClick={props.onOpenDrawings}
      >
        <Pencil size={14} aria-hidden="true" />
        <span>{resolve('drawingEntry')}</span>
        {props.tool === null ? null : (
          <span className="mi-kline__entry-active">{drawingKindLabel(props.tool, resolve)}</span>
        )}
      </button>

      {props.onRefresh === undefined ? null : (
        <>
          <div className="mi-kline__toolbar-spacer" />
          <IconButton
            icon={RefreshCw}
            size="md"
            ariaLabelKey="kline.refreshAria"
            resolveText={resolve}
            loading={props.loading}
            onSelect={props.onRefresh}
          />
        </>
      )}
    </div>
  )
}
