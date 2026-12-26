import type { ReactElement } from 'react'

import { defaultStyleFor, type DrawingKind, type DrawingStyle } from 'lightweight-charts-drawing'

import { useMarketKlineTextKey } from '../../i18n/klineText'
import { drawingKindLabel } from './klineModel'

export type KlineDrawingSettingsPanelProps = Readonly<{
  kind: string
  style: DrawingStyle
  onChange: (patch: Partial<DrawingStyle>) => void
  onReset: () => void
}>

/** 单种画线工具的样式设置：颜色、线宽、线型；带填充的图形再给填充开关、填充色、透明度。 */
export function KlineDrawingSettingsPanel(props: KlineDrawingSettingsPanelProps): ReactElement {
  const resolve = useMarketKlineTextKey()
  const factory = defaultStyleFor(props.kind as DrawingKind)
  const fillCapable = factory.fillBackground !== undefined
  const fillEnabled = props.style.fillBackground ?? factory.fillBackground ?? false
  const fillColor = props.style.backgroundColor ?? factory.backgroundColor ?? props.style.color ?? 'black'
  const transparency = props.style.transparency ?? factory.transparency ?? 0
  const onColorInput = (target: HTMLInputElement): void => props.onChange({ color: target.value })
  return (
    <div className="mi-kline-settings" data-test="kline-drawing-settings">
      <div className="mi-kline-settings__head">
        <div className="mi-kline-settings__heading">
          <h4 className="mi-kline-settings__title">{drawingKindLabel(props.kind, resolve)}</h4>
          <span className="mi-kline-settings__subtitle">{props.kind}</span>
        </div>
        <button type="button" className="mi-kline__secondary" onClick={props.onReset}>
          {resolve('resetDefaults')}
        </button>
      </div>
      <div className="mi-kline-settings__fields">
        <label className="mi-kline-setting">
          <span className="mi-kline-setting__label">{resolve('drawingColor')}</span>
          <input
            type="color"
            className="mi-kline-setting__color"
            data-test="kline-drawing-color"
            value={props.style.color}
            onChange={event => onColorInput(event.target)}
            onInput={event => onColorInput(event.currentTarget)}
          />
        </label>
        <label className="mi-kline-setting">
          <span className="mi-kline-setting__label">{resolve('drawingWidth')}</span>
          <input
            type="number"
            className="mi-kline-setting__input"
            data-test="kline-drawing-width"
            min={1}
            max={6}
            step={1}
            value={props.style.width}
            onChange={event => {
              const value = Number(event.target.value)
              if (Number.isFinite(value) && value >= 1) props.onChange({ width: Math.trunc(value) })
            }}
          />
        </label>
        <label className="mi-kline-setting">
          <span className="mi-kline-setting__label">{resolve('drawingLineStyle')}</span>
          <select
            className="mi-kline-setting__input"
            data-test="kline-drawing-line-style"
            value={props.style.lineStyle}
            onChange={event => props.onChange({ lineStyle: event.target.value as DrawingStyle['lineStyle'] })}
          >
            <option value="solid">{resolve('drawingLineStyleSolid')}</option>
            <option value="dashed">{resolve('drawingLineStyleDashed')}</option>
            <option value="dotted">{resolve('drawingLineStyleDotted')}</option>
          </select>
        </label>
        {fillCapable ? (
          <>
            <label className="mi-kline-setting mi-kline-setting--toggle">
              <input
                type="checkbox"
                data-test="kline-drawing-fill"
                checked={fillEnabled}
                onChange={event => props.onChange({ fillBackground: event.target.checked })}
              />
              <span className="mi-kline-setting__label">{resolve('drawingFill')}</span>
            </label>
            <label className="mi-kline-setting">
              <span className="mi-kline-setting__label">{resolve('drawingFillColor')}</span>
              <input
                type="color"
                className="mi-kline-setting__color"
                data-test="kline-drawing-fill-color"
                value={fillColor}
                onChange={event => props.onChange({ backgroundColor: event.target.value })}
                onInput={event => props.onChange({ backgroundColor: event.currentTarget.value })}
              />
            </label>
            <label className="mi-kline-setting">
              <span className="mi-kline-setting__label">{resolve('drawingTransparency')}</span>
              <input
                type="number"
                className="mi-kline-setting__input"
                data-test="kline-drawing-transparency"
                min={0}
                max={100}
                step={1}
                value={transparency}
                onChange={event => {
                  const value = Number(event.target.value)
                  if (Number.isFinite(value) && value >= 0 && value <= 100) {
                    props.onChange({ transparency: Math.round(value) })
                  }
                }}
              />
            </label>
          </>
        ) : null}
      </div>
    </div>
  )
}
