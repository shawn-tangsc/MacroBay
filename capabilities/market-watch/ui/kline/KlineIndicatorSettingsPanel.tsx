import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'

import { useMarketKlineTextKey } from '../../i18n/klineText'
import {
  KLINE_SOURCE_OPTIONS,
  coerceSettingValue,
  type KlineSettingField
} from './klineIndicatorSettings'

export type KlineIndicatorSettingsPanelProps = Readonly<{
  title: string
  subtitle?: string
  fields: readonly KlineSettingField[]
  colorFields?: readonly KlinePlotColorField[]
  colors?: Readonly<Record<string, string>>
  values: Readonly<Record<string, unknown>>
  onChange: (field: KlineSettingField, value: unknown) => void
  onColorChange?: (plotId: string, color: string) => void
  onReset?: () => void
}>

export type KlinePlotColorField = Readonly<{
  id: string
  title: string
  defaultColor: string
}>

function fieldValue(field: KlineSettingField, values: Readonly<Record<string, unknown>>): unknown {
  return values[field.id] === undefined ? field.defval : values[field.id]
}

function NumberControl(props: Readonly<{
  field: KlineSettingField
  value: unknown
  onChange: (field: KlineSettingField, value: unknown) => void
}>): ReactElement {
  const [draft, setDraft] = useState(String(props.value ?? ''))
  useEffect(() => { setDraft(String(props.value ?? '')) }, [props.value])
  return (
    <input
      type="number"
      className="mi-kline-setting__input mi-kline-setting__input--number"
      data-test={`kline-setting-${props.field.id}`}
      value={draft}
      {...(props.field.min === undefined ? {} : { min: props.field.min })}
      {...(props.field.max === undefined ? {} : { max: props.field.max })}
      step={props.field.step ?? (props.field.type === 'int' ? 1 : 0.1)}
      onChange={event => {
        const raw = event.target.value
        setDraft(raw)
        const parsed = coerceSettingValue(props.field, raw)
        if (parsed !== null) props.onChange(props.field, parsed)
      }}
      onBlur={() => {
        if (coerceSettingValue(props.field, draft) === null) setDraft(String(props.value ?? ''))
      }}
    />
  )
}

function FieldControl(props: Readonly<{
  field: KlineSettingField
  value: unknown
  onChange: (field: KlineSettingField, value: unknown) => void
}>): ReactElement {
  const { field, value } = props
  if (field.type === 'bool') {
    return (
      <input
        type="checkbox"
        data-test={`kline-setting-${field.id}`}
        checked={Boolean(value)}
        onChange={event => props.onChange(field, event.target.checked)}
      />
    )
  }
  if (field.type === 'int' || field.type === 'float') {
    return <NumberControl field={field} value={value} onChange={props.onChange} />
  }
  if (field.type === 'string' && field.options !== undefined && field.options.length > 0) {
    return (
      <select
        className="mi-kline-setting__input"
        data-test={`kline-setting-${field.id}`}
        value={String(value ?? '')}
        onChange={event => props.onChange(field, event.target.value)}
      >
        {field.options.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    )
  }
  if (field.type === 'source') {
    const current = String(value ?? '')
    const sourceOptions: readonly string[] = KLINE_SOURCE_OPTIONS
    const options = sourceOptions.includes(current) || current === ''
      ? sourceOptions
      : [...sourceOptions, current]
    return (
      <select
        className="mi-kline-setting__input"
        data-test={`kline-setting-${field.id}`}
        value={current}
        onChange={event => props.onChange(field, event.target.value)}
      >
        {options.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    )
  }
  if (field.type === 'color') {
    return (
      <input
        type="color"
        className="mi-kline-setting__color"
        data-test={`kline-setting-${field.id}`}
        value={String(value ?? field.defval ?? '')}
        onChange={event => props.onChange(field, event.target.value)}
      />
    )
  }
  return (
    <input
      type="text"
      className="mi-kline-setting__input"
      data-test={`kline-setting-${field.id}`}
      value={String(value ?? '')}
      onChange={event => props.onChange(field, event.target.value)}
    />
  )
}

/** 单个指标的参数表单：字段直接来自指标库 inputConfig（常用预设来自本地定义）。 */
export function KlineIndicatorSettingsPanel(props: KlineIndicatorSettingsPanelProps): ReactElement {
  const resolve = useMarketKlineTextKey()
  const titleOf = (field: KlineSettingField): string =>
    field.titleKey !== undefined ? resolve(field.titleKey) : (field.title || field.id)
  return (
    <div className="mi-kline-settings" data-test="kline-indicator-settings">
      <div className="mi-kline-settings__head">
        <div className="mi-kline-settings__heading">
          <h4 className="mi-kline-settings__title">{props.title}</h4>
          {props.subtitle === undefined || props.subtitle === '' ? null : (
            <span className="mi-kline-settings__subtitle">{props.subtitle}</span>
          )}
        </div>
        {(props.fields.length === 0 && (props.colorFields ?? []).length === 0) || props.onReset === undefined ? null : (
          <button type="button" className="mi-kline__secondary" onClick={props.onReset}>
            {resolve('resetDefaults')}
          </button>
        )}
      </div>
      {props.fields.length === 0 && (props.colorFields ?? []).length === 0 ? (
        <p className="mi-kline-settings__empty">{resolve('indicatorNoSettings')}</p>
      ) : (
        <div className="mi-kline-settings__fields">
          {props.fields.map((field, index) => {
            const title = titleOf(field)
            const showGroup = field.group !== undefined && field.group !== '' &&
              field.group !== props.fields[index - 1]?.group
            return (
              <div key={`${field.group ?? ''}:${field.id}:${index}`} className="mi-kline-settings__field-wrap">
                {showGroup ? <h5 className="mi-kline-settings__group">{field.group}</h5> : null}
                {field.type === 'bool' ? (
                  <label className="mi-kline-setting mi-kline-setting--toggle">
                    <input
                      type="checkbox"
                      data-test={`kline-setting-${field.id}`}
                      checked={Boolean(fieldValue(field, props.values))}
                      onChange={event => props.onChange(field, event.target.checked)}
                    />
                    <span className="mi-kline-setting__label">{title}</span>
                  </label>
                ) : (
                  <div className="mi-kline-setting">
                    <span className="mi-kline-setting__label">{title}</span>
                    <FieldControl field={field} value={fieldValue(field, props.values)} onChange={props.onChange} />
                  </div>
                )}
              </div>
            )
          })}
          {(props.colorFields ?? []).length === 0 ? null : (
            <div className="mi-kline-settings__field-wrap">
              <h5 className="mi-kline-settings__group">{resolve('settingsColorsGroup')}</h5>
              {(props.colorFields ?? []).map(field => (
                <label key={field.id} className="mi-kline-setting">
                  <span className="mi-kline-setting__label">{field.title || field.id}</span>
                  <input
                    type="color"
                    className="mi-kline-setting__color"
                    data-test={`kline-plot-color-${field.id}`}
                    value={props.colors?.[field.id] || field.defaultColor || 'black'}
                    onChange={event => props.onColorChange?.(field.id, event.target.value)}
                    onInput={event => props.onColorChange?.(field.id, event.currentTarget.value)}
                  />
                </label>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
