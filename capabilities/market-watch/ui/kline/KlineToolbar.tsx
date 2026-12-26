import { ArrowRight, ArrowUpRight, Crosshair, GitBranch, Layers, Minus, MousePointer2, MoveUpRight, MoveVertical, RefreshCw, Ruler, Square, Trash2, TrendingUp } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactElement } from 'react'

import { IconButton } from '@platform/ui/components/icon-button'

import { MARKET_KLINE_INTERVALS, type MarketKlineInterval, type MarketKlineSymbol } from '../../kline/klineContracts'
import { useMarketKlineTextKey } from '../../i18n/klineText'
import {
  KLINE_INDICATORS,
  KLINE_TOOLBAR_TOOLS,
  type KlineIndicatorId,
  type KlineIndicatorState
} from './klineModel'

const TOOL_ICONS: Readonly<Record<string, LucideIcon>> = Object.freeze({
  'trend-line': TrendingUp,
  ray: MoveUpRight,
  'extended-line': ArrowRight,
  'horizontal-line': Minus,
  'vertical-line': MoveVertical,
  'cross-line': Crosshair,
  rectangle: Square,
  'parallel-channel': Layers,
  'fib-retracement': GitBranch,
  'price-range': Ruler,
  arrow: ArrowUpRight
})

export type KlineToolbarProps = Readonly<{
  symbol: MarketKlineSymbol
  interval: MarketKlineInterval
  indicators: KlineIndicatorState
  tool: string | null
  selectionCount: number
  chartReady: boolean
  loading: boolean
  onSymbol: (symbol: MarketKlineSymbol) => void
  onInterval: (interval: MarketKlineInterval) => void
  onToggleIndicator: (id: KlineIndicatorId) => void
  onTool: (tool: string | null) => void
  onDeleteSelected: () => void
  onRefresh: () => void
}>

/** 常规行情软件式的顶部工具栏：品种、周期、指标、画线工具、刷新，全在一行里换行排布。 */
export function KlineToolbar(props: KlineToolbarProps): ReactElement {
  const resolve = useMarketKlineTextKey()
  const toolDisabled = !props.chartReady
  return (
    <div className="mi-kline__toolbar" role="toolbar" aria-label={resolve('toolbarAria')}>
      <select
        className="mi-kline__select"
        aria-label={resolve('symbolAria')}
        value={props.symbol}
        onChange={event => props.onSymbol(event.target.value as MarketKlineSymbol)}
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
            onClick={() => props.onInterval(item)}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="mi-kline__group mi-kline__indicator-group" role="group" aria-label={resolve('indicatorsLabel')}>
        <span className="mi-kline__group-label">{resolve('indicatorsLabel')}</span>
        {KLINE_INDICATORS.map(indicator => (
          <button
            key={indicator.id}
            type="button"
            className="mi-kline__indicator-toggle"
            data-test={`kline-indicator-${indicator.id}`}
            aria-pressed={props.indicators[indicator.id]}
            onClick={() => props.onToggleIndicator(indicator.id)}
          >
            {resolve(indicator.labelKey)}
          </button>
        ))}
      </div>

      <div className="mi-kline__group mi-kline__drawing-group" role="group" aria-label={resolve('toolGroupAria')}>
        <span className="mi-kline__group-label">{resolve('toolsLabel')}</span>
        <IconButton
          icon={MousePointer2}
          size="md"
          ariaLabelKey="kline.cursorAria"
          resolveText={resolve}
          pressed={props.tool === null}
          disabled={toolDisabled}
          onSelect={() => props.onTool(null)}
          {...(toolDisabled ? {} : { tooltipKey: 'kline.toolCursor' })}
        />
        {KLINE_TOOLBAR_TOOLS.map(tool => {
          const labelKey = `kline.${tool.labelKey}`
          return (
            <IconButton
              key={tool.kind}
              icon={TOOL_ICONS[tool.kind] ?? Ruler}
              size="md"
              ariaLabelKey={labelKey}
              resolveText={resolve}
              pressed={props.tool === tool.kind}
              disabled={toolDisabled}
              onSelect={() => props.onTool(tool.kind)}
              {...(toolDisabled ? {} : { tooltipKey: labelKey })}
            />
          )
        })}
        <IconButton
          icon={Trash2}
          size="md"
          ariaLabelKey="kline.drawingsDeleteSelected"
          resolveText={resolve}
          disabled={toolDisabled || props.selectionCount === 0}
          onSelect={props.onDeleteSelected}
        />
      </div>

      <div className="mi-kline__toolbar-spacer" />
      <IconButton
        icon={RefreshCw}
        size="md"
        ariaLabelKey="kline.refreshAria"
        resolveText={resolve}
        loading={props.loading}
        onSelect={props.onRefresh}
      />
    </div>
  )
}
