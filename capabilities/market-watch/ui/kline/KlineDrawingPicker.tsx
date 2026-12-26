import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Braces,
  Circle,
  Clock,
  CornerDownRight,
  Crosshair,
  Equal,
  Flag,
  GitBranch,
  Layers,
  ListTree,
  Maximize,
  Minus,
  MousePointer2,
  MoveUpRight,
  MoveVertical,
  Radar,
  Ruler,
  Settings,
  Shapes,
  SlidersHorizontal,
  Spline,
  Square,
  Target,
  Triangle,
  TrendingUp,
  Waves
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactElement } from 'react'
import { defaultStyleFor, type DrawingKind, type DrawingStyle } from 'lightweight-charts-drawing'

import { IconButton } from '@platform/ui/components/icon-button'
import { Modal } from '@platform/ui/components/modal'

import { useMarketKlineTextKey } from '../../i18n/klineText'
import { KlineDrawingSettingsPanel } from './KlineDrawingSettingsPanel'
import { drawingKindLabel, KLINE_DRAWING_GROUPS } from './klineModel'

const TOOL_ICONS: Readonly<Record<string, LucideIcon>> = Object.freeze({
  'horizontal-line': Minus,
  'horizontal-ray': Minus,
  'vertical-line': MoveVertical,
  'cross-line': Crosshair,
  'arrow-marker': ArrowUpRight,
  'arrow-mark-up': ArrowUpRight,
  'arrow-mark-down': ArrowDownRight,
  'price-label': Target,
  'flag-mark': Flag,
  'trend-line': TrendingUp,
  ray: MoveUpRight,
  'extended-line': ArrowRight,
  'info-line': ListTree,
  'trend-angle': CornerDownRight,
  'long-position': ArrowUpRight,
  'short-position': ArrowDownRight,
  'gann-fan': Radar,
  'gann-box': Radar,
  'gann-square': Radar,
  'gann-square-fixed': Radar,
  'fib-time-zone': Clock,
  'fib-circles': Circle,
  'fib-speed-resistance-fan': Radar,
  'fib-speed-resistance-arcs': Radar,
  'fib-spiral': Spline,
  'trend-based-fib-time': Clock,
  sector: Shapes,
  'fib-wedge': GitBranch,
  pitchfan: GitBranch,
  'cyclic-lines': Waves,
  'sine-line': Waves,
  'time-cycles': Clock,
  'fib-retracement': GitBranch,
  arrow: ArrowRight,
  rectangle: Square,
  circle: Circle,
  ellipse: Circle,
  'price-range': Ruler,
  'date-range': Clock,
  'date-and-price-range': Clock,
  'position-forecast': TrendingUp,
  triangle: Triangle,
  'parallel-channel': Layers,
  'disjoint-channel': Layers,
  'flat-top-bottom': Equal,
  pitchfork: GitBranch,
  'schiff-pitchfork': GitBranch,
  'modified-schiff-pitchfork': GitBranch,
  'inside-pitchfork': GitBranch,
  'trend-based-fib-extension': GitBranch,
  'fib-channel': GitBranch,
  'rotated-rectangle': Maximize,
  curve: Spline,
  arc: Braces,
  'double-curve': Spline,
  'abcd-pattern': Shapes,
  'xabcd-pattern': Shapes,
  'cypher-pattern': Shapes,
  'head-and-shoulders': Shapes,
  'triangle-pattern': Triangle,
  'three-drives-pattern': Shapes,
  'elliott-impulse': Activity,
  'elliott-correction': Activity,
  'elliott-triangle': Activity,
  'elliott-double-combo': Activity,
  'elliott-triple-combo': Activity,
  'regression-trend': TrendingUp,
  'anchored-vwap': Activity,
  'fixed-range-volume-profile': SlidersHorizontal,
  'anchored-volume-profile': SlidersHorizontal
})

export type KlineDrawingPickerProps = Readonly<{
  open: boolean
  tool: string | null
  selectionCount: number
  chartReady: boolean
  drawingStyles: Readonly<Record<string, Partial<DrawingStyle>>>
  onTool: (tool: string | null) => void
  onDrawingStyleChange: (kind: string, patch: Partial<DrawingStyle>) => void
  onDrawingStyleReset: (kind: string) => void
  onDeleteSelected: () => void
  onClose: () => void
}>

/** 工具栏「画图」入口的弹窗：左边分类、右边该分类下的工具；70 种几何画线 + 选择/平移 + 删除选中。 */
export function KlineDrawingPicker(props: KlineDrawingPickerProps): ReactElement {
  const resolve = useMarketKlineTextKey()
  const [activeGroupKey, setActiveGroupKey] = useState<string>(KLINE_DRAWING_GROUPS[0].labelKey)
  const [editingKind, setEditingKind] = useState<string | null>(null)
  const activeGroup = KLINE_DRAWING_GROUPS.find(group => group.labelKey === activeGroupKey) ?? KLINE_DRAWING_GROUPS[0]

  useEffect(() => {
    if (props.open) return
    setActiveGroupKey(KLINE_DRAWING_GROUPS[0].labelKey)
    setEditingKind(null)
  }, [props.open])
  const choose = (tool: string | null): void => {
    props.onTool(tool)
    props.onClose()
  }
  return (
    <Modal
      open={props.open}
      width="standard"
      onClose={props.onClose}
      titleKey={editingKind === null ? 'kline.drawingPickerTitle' : 'kline.drawingSettingsAria'}
      resolveText={resolve}
      footer={(
        <div className="mi-kline-drawing-picker__footer">
          {editingKind === null ? (
            <>
              <button
                type="button"
                className="mi-kline__secondary"
                disabled={!props.chartReady}
                onClick={() => choose(null)}
              >
                {resolve('toolCursor')}
              </button>
              <button
                type="button"
                className="mi-kline__danger"
                disabled={!props.chartReady || props.selectionCount === 0}
                onClick={() => {
                  props.onDeleteSelected()
                  props.onClose()
                }}
              >
                {resolve('drawingDeleteSelectedCount', { count: props.selectionCount })}
              </button>
            </>
          ) : (
            <button type="button" className="mi-kline__secondary" onClick={() => setEditingKind(null)}>
              {resolve('back')}
            </button>
          )}
          <button type="button" className="mi-kline__primary" onClick={props.onClose}>
            {resolve('done')}
          </button>
        </div>
      )}
    >
      {editingKind !== null ? (
        <KlineDrawingSettingsPanel
          kind={editingKind}
          style={{ ...defaultStyleFor(editingKind as DrawingKind), ...(props.drawingStyles[editingKind] ?? {}) }}
          onChange={patch => props.onDrawingStyleChange(editingKind, patch)}
          onReset={() => props.onDrawingStyleReset(editingKind)}
        />
      ) : (
      <div className="mi-kline-picker mi-kline-drawing-picker" data-test="kline-drawing-picker">
        <nav className="mi-kline-picker__nav" aria-label={resolve('toolGroupAria')}>
          {KLINE_DRAWING_GROUPS.map(group => (
            <button
              key={group.labelKey}
              type="button"
              className="mi-kline-picker__nav-item"
              data-test={`kline-drawing-category-${group.labelKey}`}
              aria-pressed={activeGroupKey === group.labelKey}
              onClick={() => setActiveGroupKey(group.labelKey)}
            >
              <span>{resolve(group.labelKey)}</span>
              <span className="mi-kline-picker__nav-count">{group.kinds.length}</span>
            </button>
          ))}
        </nav>
        <div className="mi-kline-picker__panel">
          <h4 className="mi-kline-drawing-picker__panel-title">{resolve(activeGroup.labelKey)}</h4>
          <div className="mi-kline-picker__list">
            <div
              className="mi-kline-drawing-picker__grid"
              role="group"
              aria-label={resolve(activeGroup.labelKey)}
            >
              {activeGroup.kinds.map(kind => {
                const Icon = TOOL_ICONS[kind] ?? Ruler
                return (
                  <div key={kind} className="mi-kline-drawing-picker__tool">
                    <button
                      type="button"
                      className="mi-kline__drawing-option"
                      data-test={`kline-drawing-option-${kind}`}
                      aria-pressed={props.tool === kind}
                      disabled={!props.chartReady}
                      onClick={() => choose(kind)}
                    >
                      <Icon size={14} aria-hidden="true" />
                      <span>{drawingKindLabel(kind, resolve)}</span>
                    </button>
                    <IconButton
                      icon={Settings}
                      size="sm"
                      ariaLabelKey="kline.drawingSettingsAria"
                      tooltipKey="kline.drawingSettingsAria"
                      resolveText={resolve}
                      dataAttributes={{ 'data-test': `kline-drawing-settings-${kind}` }}
                      onSelect={() => setEditingKind(kind)}
                    />
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
      )}
    </Modal>
  )
}
