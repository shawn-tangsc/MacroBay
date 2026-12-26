import { Trash2 } from 'lucide-react'
import type { ReactElement } from 'react'

import { IconButton } from '@platform/ui/components/icon-button'

import { useMarketKlineTextKey } from '../../i18n/klineText'
import { KLINE_INDICATORS, type KlineIndicatorId } from './klineModel'
import {
  KLINE_FAVORITE_FIXED_COLOR_SLOTS,
  KLINE_FAVORITE_LINE_DEFAULT_COLORS,
  KLINE_FAVORITE_MAX_LINES,
  KLINE_FAVORITE_SOURCE_IDS,
  KLINE_SOURCE_OPTIONS,
  nextFavoriteLinePeriod,
  type KlineFavoriteConfig,
  type KlineFavoriteSource
} from './klineIndicatorSettings'

export type KlineFavoriteSettingsPanelProps = Readonly<{
  id: KlineIndicatorId
  config: KlineFavoriteConfig
  palette: readonly string[]
  onChange: (config: KlineFavoriteConfig) => void
  onReset: () => void
}>

const parsePeriod = (raw: string): number | undefined => {
  const value = Number(raw)
  return Number.isFinite(value) && value >= 1 ? Math.trunc(value) : undefined
}

/** 常用预设的设置面板：周期参数 + 每条线的颜色；MA/EMA/RSI/ATR 可添加/删除线。 */
export function KlineFavoriteSettingsPanel(props: KlineFavoriteSettingsPanelProps): ReactElement {
  const resolve = useMarketKlineTextKey()
  const indicator = KLINE_INDICATORS.find(item => item.id === props.id)
  const title = resolve(indicator?.labelKey ?? 'indicatorsLabel')
  const paletteColor = (index: number): string =>
    props.palette[(index - 1) % Math.max(1, props.palette.length)] || 'black'

  const numberRow = (
    key: string, label: string, value: number, min: number, step: number,
    onValue: (value: number) => void
  ): ReactElement => (
    <label key={key} className="mi-kline-setting">
      <span className="mi-kline-setting__label">{label}</span>
      <input
        type="number"
        className="mi-kline-setting__input"
        data-test={`kline-setting-${key}`}
        min={min}
        step={step}
        value={value}
        onChange={event => {
          const parsed = parsePeriod(event.target.value)
          if (parsed !== undefined) onValue(parsed)
        }}
      />
    </label>
  )

  const colorRow = (key: string, label: string, value: string, onColor: (color: string) => void): ReactElement => (
    <label key={key} className="mi-kline-setting">
      <span className="mi-kline-setting__label">{label}</span>
      <input
        type="color"
        className="mi-kline-setting__color"
        data-test={`kline-setting-${key}-color`}
        value={value}
        onChange={event => onColor(event.target.value)}
        onInput={event => onColor(event.currentTarget.value)}
      />
    </label>
  )

  const sourceRow = (value: KlineFavoriteSource | undefined, onSource: (source: KlineFavoriteSource) => void): ReactElement => (
    <label className="mi-kline-setting">
      <span className="mi-kline-setting__label">{resolve('settingSource')}</span>
      <select
        className="mi-kline-setting__input"
        data-test="kline-setting-source"
        value={value ?? 'close'}
        onChange={event => onSource(event.target.value as KlineFavoriteSource)}
      >
        {KLINE_SOURCE_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  )

  const renderBody = (): ReactElement => {
    const config = props.config
    if (config.kind === 'lines') {
      const colorIndexes = KLINE_FAVORITE_LINE_DEFAULT_COLORS[props.id] ?? []
      const lineLabel = (index: number): string => {
        if (props.id === 'MA' || props.id === 'EMA') {
          if (index === 0) return resolve('settingFast')
          if (index === 1) return resolve('settingSlow')
        }
        return resolve('settingPeriod')
      }
      return (
        <div className="mi-kline-settings__fields">
          {KLINE_FAVORITE_SOURCE_IDS.has(props.id)
            ? sourceRow(config.source, source => props.onChange({ ...config, source }))
            : null}
          {config.lines.map((line, index) => (
            <div key={index} className="mi-kline-settings__line">
              <label className="mi-kline-setting">
                <span className="mi-kline-setting__label">{lineLabel(index)}</span>
                <input
                  type="number"
                  className="mi-kline-setting__input"
                  data-test={`kline-setting-line-${index}`}
                  min={1}
                  step={1}
                  value={line.period}
                  onChange={event => {
                    const parsed = parsePeriod(event.target.value)
                    if (parsed === undefined) return
                    props.onChange({
                      ...config,
                      lines: config.lines.map((item, itemIndex) => itemIndex === index ? { ...item, period: parsed } : item)
                    })
                  }}
                />
              </label>
              <label className="mi-kline-setting">
                <span className="mi-kline-setting__label">{resolve('colorLabel')}</span>
                <input
                  type="color"
                  className="mi-kline-setting__color"
                  data-test={`kline-setting-line-${index}-color`}
                  value={line.color || paletteColor(colorIndexes[index] ?? index + 1)}
                  onChange={event => {
                    props.onChange({
                      ...config,
                      lines: config.lines.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, color: event.target.value } : item)
                    })
                  }}
                  onInput={event => {
                    props.onChange({
                      ...config,
                      lines: config.lines.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, color: event.currentTarget.value } : item)
                    })
                  }}
                />
              </label>
              <IconButton
                icon={Trash2}
                size="sm"
                ariaLabelKey="kline.removeLineAria"
                tooltipKey="kline.removeLineAria"
                resolveText={resolve}
                disabled={config.lines.length <= 1}
                onSelect={() => {
                  if (config.lines.length <= 1) return
                  props.onChange({ ...config, lines: config.lines.filter((_, itemIndex) => itemIndex !== index) })
                }}
                dataAttributes={{ 'data-test': `kline-remove-line-${index}` }}
              />
            </div>
          ))}
          <div className="mi-kline-settings__line-add">
            <button
              type="button"
              className="mi-kline__secondary"
              data-test={`kline-add-line-${props.id}`}
              disabled={config.lines.length >= KLINE_FAVORITE_MAX_LINES}
              onClick={() => {
                if (config.lines.length >= KLINE_FAVORITE_MAX_LINES) return
                props.onChange({
                  ...config,
                  lines: [
                    ...config.lines,
                    { period: nextFavoriteLinePeriod(props.id, config.lines) }
                  ]
                })
              }}
            >
              {resolve('addLine')}
            </button>
          </div>
        </div>
      )
    }

    if (config.kind === 'boll') {
      return (
        <div className="mi-kline-settings__fields">
          {sourceRow(config.source, source => props.onChange({ ...config, source }))}
          {numberRow('period', resolve('settingPeriod'), config.period, 1, 1, period =>
            props.onChange({ ...config, period }))}
          {numberRow('mult', resolve('settingMultiplier'), config.mult, 0.1, 0.1, mult =>
            props.onChange({ ...config, mult }))}
          {KLINE_FAVORITE_FIXED_COLOR_SLOTS.BOLL?.map((slot, index) => colorRow(
            slot.id, resolve(slot.titleKey),
            config.colors[slot.id] || paletteColor(KLINE_FAVORITE_LINE_DEFAULT_COLORS.BOLL?.[index] ?? index + 1),
            color => props.onChange({ ...config, colors: { ...config.colors, [slot.id]: color } })
          ))}
        </div>
      )
    }

    if (config.kind === 'macd') {
      return (
        <div className="mi-kline-settings__fields">
          {sourceRow(config.source, source => props.onChange({ ...config, source }))}
          {numberRow('fast', resolve('settingFast'), config.fast, 1, 1, fast =>
            props.onChange({ ...config, fast }))}
          {numberRow('slow', resolve('settingSlow'), config.slow, 1, 1, slow =>
            props.onChange({ ...config, slow }))}
          {numberRow('signal', resolve('settingSignal'), config.signal, 1, 1, signal =>
            props.onChange({ ...config, signal }))}
          {KLINE_FAVORITE_FIXED_COLOR_SLOTS.MACD?.map((slot, index) => colorRow(
            slot.id, resolve(slot.titleKey),
            config.colors[slot.id] || paletteColor(KLINE_FAVORITE_LINE_DEFAULT_COLORS.MACD?.[index] ?? index + 1),
            color => props.onChange({ ...config, colors: { ...config.colors, [slot.id]: color } })
          ))}
        </div>
      )
    }

    return (
      <div className="mi-kline-settings__fields">
        {numberRow('period', resolve('settingPeriod'), config.period, 1, 1, period =>
          props.onChange({ ...config, period }))}
        {numberRow('signal', resolve('settingSignal'), config.signal, 1, 1, signal =>
          props.onChange({ ...config, signal }))}
        {KLINE_FAVORITE_FIXED_COLOR_SLOTS.KDJ?.map((slot, index) => colorRow(
          slot.id, resolve(slot.titleKey),
          config.colors[slot.id] || paletteColor(KLINE_FAVORITE_LINE_DEFAULT_COLORS.KDJ?.[index] ?? index + 1),
          color => props.onChange({ ...config, colors: { ...config.colors, [slot.id]: color } })
        ))}
      </div>
    )
  }

  return (
    <div className="mi-kline-settings" data-test="kline-indicator-settings">
      <div className="mi-kline-settings__head">
        <div className="mi-kline-settings__heading">
          <h4 className="mi-kline-settings__title">{title}</h4>
          <span className="mi-kline-settings__subtitle">{props.id}</span>
        </div>
        <button type="button" className="mi-kline__secondary" onClick={props.onReset}>
          {resolve('resetDefaults')}
        </button>
      </div>
      {renderBody()}
    </div>
  )
}
