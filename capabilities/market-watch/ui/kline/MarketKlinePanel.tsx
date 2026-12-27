import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { DrawingStyle } from 'lightweight-charts-drawing'

import { InlineNotice } from '@platform/ui/components/inline-notice'
import { StateView } from '@platform/ui/components/state'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import type { MarketKlineInterval, MarketKlineSymbol } from '../../kline/klineContracts'
import { useMarketKlineTextKey } from '../../i18n/klineText'
import { KlineDrawingPicker } from './KlineDrawingPicker'
import { KlineIndicatorPicker } from './KlineIndicatorPicker'
import { KlineToolbar } from './KlineToolbar'
import { MarketKlineChart, type MarketKlineChartHandle } from './MarketKlineChart'
import type { KlineOverlayMarker, KlineOverlays } from './klineOverlays'
import type {
  KlineBarValues,
  KlineFormingBar,
  KlineLanguage
} from './klineModel'
import { useKlineDrawings, useKlineSettings } from './useKlineSettings'

export type MarketKlinePanelProps = Readonly<{
  /** 由宿主控制：标的与周期不在面板工具栏里切换。 */
  symbol: MarketKlineSymbol
  interval: MarketKlineInterval
  bars: readonly KlineBarValues[]
  forming?: KlineFormingBar
  language?: KlineLanguage
  timeZone?: string
  overlays?: KlineOverlays
  onOverlayMarkerClick?: (marker: KlineOverlayMarker) => void
  onOverlayBandClick?: () => void
  /** 可选刷新入口；不传则工具栏不显示刷新按钮。 */
  onRefresh?: () => void
}>

/**
 * 可嵌入的行情 K 线面板：工具栏（仅指标/画图入口）+ 指标/画图弹窗 + MarketKlineChart。
 * 标的、周期、K 线与规则叠加层由宿主控制；指标选择/参数/颜色、画图工具与用户画线由面板自己管理并持久化。
 */
export function MarketKlinePanel(props: MarketKlinePanelProps): ReactElement {
  const resolve = useMarketKlineTextKey()
  const shellLanguage = useShellLanguage()
  const shellTimeZone = useShellTimeZone()
  const language = props.language ?? (shellLanguage as KlineLanguage)
  const timeZone = props.timeZone ?? shellTimeZone
  const settings = useKlineSettings()
  const {
    indicators, standardIndicators, favoriteConfigs, standardInputs, standardColors, drawingStyles
  } = settings
  const { drawings, failure: drawingsFailure, saveFailed, onDrawingsChange } = useKlineDrawings(props.symbol)
  const [indicatorPickerOpen, setIndicatorPickerOpen] = useState(false)
  const [drawingPickerOpen, setDrawingPickerOpen] = useState(false)
  const [tool, setTool] = useState<string | null>(null)
  const [selectionCount, setSelectionCount] = useState(0)
  const chartRef = useRef<MarketKlineChartHandle | null>(null)
  const chartReady = props.bars.length > 0

  useEffect(() => {
    setTool(null)
    setSelectionCount(0)
  }, [props.symbol])

  const deleteSelected = useCallback(() => chartRef.current?.deleteSelected(), [])
  const changeDrawingStyle = useCallback((kind: string, patch: Partial<DrawingStyle>) => {
    settings.setDrawingStyle(kind, patch)
    chartRef.current?.updateSelectedStyle?.(kind, patch)
  }, [settings.setDrawingStyle])
  const resetDrawingStyle = useCallback((kind: string) => {
    settings.resetDrawingStyle(kind)
    chartRef.current?.resetSelectedStyle?.(kind)
  }, [settings.resetDrawingStyle])

  return (
    <div className="mi-kline">
      <KlineToolbar
        symbol={props.symbol}
        interval={props.interval}
        indicators={indicators}
        standardIndicatorCount={standardIndicators.length}
        tool={tool}
        chartReady={chartReady}
        loading={false}
        showMarketControls={false}
        onOpenIndicators={() => setIndicatorPickerOpen(true)}
        onOpenDrawings={() => setDrawingPickerOpen(true)}
        {...(props.onRefresh === undefined ? {} : { onRefresh: props.onRefresh })}
      />
      <KlineIndicatorPicker
        open={indicatorPickerOpen}
        indicators={indicators}
        standardIndicators={standardIndicators}
        favoriteConfigs={favoriteConfigs}
        standardInputs={standardInputs}
        standardColors={standardColors}
        onToggleIndicator={settings.toggleIndicator}
        onToggleStandard={settings.toggleStandardIndicator}
        onFavoriteConfigChange={settings.setFavoriteConfig}
        onStandardInputChange={settings.setStandardInput}
        onStandardColorChange={settings.setStandardColor}
        onResetFavoriteInputs={settings.resetFavoriteInputs}
        onResetStandardInputs={settings.resetStandardInputs}
        onClose={() => setIndicatorPickerOpen(false)}
      />
      <KlineDrawingPicker
        open={drawingPickerOpen}
        tool={tool}
        selectionCount={selectionCount}
        chartReady={chartReady}
        drawingStyles={drawingStyles}
        onTool={setTool}
        onDrawingStyleChange={changeDrawingStyle}
        onDrawingStyleReset={resetDrawingStyle}
        onDeleteSelected={deleteSelected}
        onClose={() => setDrawingPickerOpen(false)}
      />
      {saveFailed ? <InlineNotice tone="danger" wrap>{resolve('drawingsSaveFailed')}</InlineNotice> : null}
      {drawingsFailure === undefined ? null : (
        <InlineNotice tone="danger" wrap>{resolve('drawingsError')}</InlineNotice>
      )}
      {chartReady ? (
        <MarketKlineChart
          ref={chartRef}
          bars={props.bars}
          {...(props.forming === undefined ? {} : { forming: props.forming })}
          symbol={props.symbol}
          interval={props.interval}
          language={language}
          timeZone={timeZone}
          indicators={indicators}
          standardIndicators={standardIndicators}
          favoriteConfigs={favoriteConfigs}
          standardInputs={standardInputs}
          standardColors={standardColors}
          drawingStyles={drawingStyles}
          drawings={drawings}
          tool={tool}
          onToolChange={setTool}
          onDrawingsChange={onDrawingsChange}
          onSelectionChange={setSelectionCount}
          {...(props.overlays === undefined ? {} : { overlays: props.overlays })}
          {...(props.onOverlayMarkerClick === undefined ? {} : { onOverlayMarkerClick: props.onOverlayMarkerClick })}
          {...(props.onOverlayBandClick === undefined ? {} : { onOverlayBandClick: props.onOverlayBandClick })}
        />
      ) : (
        <StateView
          state="empty"
          reasonCode="nothing-in-window"
          size="md"
          productReason={{ key: 'mi.kline.empty', resolve: () => resolve('emptyReason') }}
        />
      )}
    </div>
  )
}
