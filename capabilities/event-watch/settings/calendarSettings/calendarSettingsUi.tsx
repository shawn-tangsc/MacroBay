import type { ComponentType, ReactElement, ReactNode } from 'react'

import { Checkbox, Select, Switch } from 'antd'
import type { SelectableSurface } from '@platform/notifications/contracts/notificationSurfaceSelection'
import { SettingsInfo as PlatformSettingsInfo } from '@platform/ui/components/settings-info'
import { SettingsRow as PlatformSettingsRow } from '@platform/ui/components/settings-row'
import { SettingsSection } from '@platform/ui/components/settings-section'
import { Segmented } from '@platform/ui/components/segmented'

import {
  CALENDAR_LANDED_COUNTRY_CODES,
  CALENDAR_REMINDER_LEAD_MINUTES,
} from '@capabilities/event-watch/browser'

/**
 * 日历提醒设置组件**自持**的设置原语（2026-12-19 S1）：以前产品通过 `ui` 注入
 * `SettingField`/`SettingsRow`/`SettingsGroup`/`descriptorOf`；现在这一套随能力包走，
 * DOM 结构、类名、文案键与旧设置页逐字相同（界面设计复签的同一份形态）。
 */
export type CalendarReminderSurfaceState = Readonly<{
  status: 'loading' | 'ready' | 'error'
  available: readonly SelectableSurface[]
  selection: Readonly<Partial<Record<SelectableSurface, boolean>>>
  conflict: boolean
  toastMasterOff: boolean
  saving: boolean
  saveFailed: boolean
  reload: () => void
  toggle: (surface: SelectableSurface, next: boolean) => void
}>

export type CalendarSettingDescriptor = Readonly<{
  key: string
  field: Readonly<{
    kind: 'switch' | 'select' | 'multiSelect'
    optionsFrom?: string | Readonly<{ kind: 'view'; field: string }>
    presentation?: 'segmented'
  }>
  copy: Readonly<{ labelKey: string; helpKey?: string; helpKeys?: readonly string[]; helpAriaKey?: string }>
  visibleWhen?: (view: unknown) => boolean
}>

const CALENDAR_SETTING_DESCRIPTORS: readonly CalendarSettingDescriptor[] = Object.freeze([
  {
    key: 'setting:notifications.calendar.enabled',
    field: { kind: 'switch' },
    copy: { labelKey: 'pages.intelligence.notification.calendar.beforeRow', helpKey: 'pages.intelligence.notification.calendar.beforeNote' }
  },
  {
    key: 'setting:notifications.calendar.lead',
    field: { kind: 'select', optionsFrom: 'calendar-reminder-leads', presentation: 'segmented' },
    visibleWhen: (view) => readField(view, 'enabled') === true,
    copy: { labelKey: 'pages.intelligence.notification.calendar.lead', helpKey: 'pages.intelligence.notification.calendar.beforeNote' }
  },
  {
    key: 'setting:notifications.calendar.importance',
    field: { kind: 'multiSelect', optionsFrom: 'calendar-reminder-importance' },
    visibleWhen: (view) => readField(view, 'enabled') === true,
    copy: { labelKey: 'pages.intelligence.notification.calendar.importance', helpKey: 'pages.intelligence.notification.calendar.beforeNote' }
  },
  {
    key: 'setting:notifications.calendar.landed-filter',
    field: { kind: 'select', optionsFrom: 'calendar-landed-filter', presentation: 'segmented' },
    copy: { labelKey: 'pages.intelligence.notification.calendar.landedRow', helpKey: 'pages.intelligence.notification.landed.cost' }
  },
  {
    key: 'setting:notifications.calendar.landed-countries.scope',
    field: { kind: 'select', optionsFrom: 'calendar-landed-scopes' },
    copy: {
      labelKey: 'pages.intelligence.notification.countries.row',
      helpKeys: [
        'pages.intelligence.notification.countries.scopeNote',
        'pages.intelligence.notification.countries.allNote'
      ],
      helpAriaKey: 'pages.intelligence.notification.countries.rowInfoAria'
    }
  },
  {
    key: 'setting:notifications.calendar.landed-countries.codes',
    field: { kind: 'multiSelect', optionsFrom: 'calendar-landed-country-codes' },
    visibleWhen: (view) => readField(readField(view, 'landedCountries'), 'scope') === 'custom',
    copy: {
      labelKey: 'pages.intelligence.notification.countries.customTitle',
      helpKeys: [
        'pages.intelligence.notification.countries.customCost',
        'pages.intelligence.notification.countries.emptyHint'
      ],
      helpAriaKey: 'pages.intelligence.notification.countries.customInfoAria'
    }
  },
  {
    key: 'setting:notifications.surfaces',
    field: { kind: 'multiSelect', optionsFrom: { kind: 'view', field: 'available' } },
    copy: {
      labelKey: 'pages.intelligence.notification.calendar.surfaceRow',
      helpKeys: [
        'pages.intelligence.notification.calendar.surfacesCenterNote',
        'pages.intelligence.notification.calendar.surfacesNote'
      ],
      helpAriaKey: 'pages.intelligence.notification.calendar.aboutAria'
    }
  }
])

const DESCRIPTORS_BY_KEY: ReadonlyMap<string, CalendarSettingDescriptor> = new Map(
  CALENDAR_SETTING_DESCRIPTORS.map((descriptor) => [descriptor.key, descriptor])
)

export function descriptorOf(key: string): CalendarSettingDescriptor {
  const descriptor = DESCRIPTORS_BY_KEY.get(key)
  if (descriptor === undefined) throw new Error(`missing setting descriptor: ${key}`)
  return descriptor
}

function readField(view: unknown, field: string): unknown {
  if (view === null || view === undefined || typeof view !== 'object') return undefined
  return (view as Record<string, unknown>)[field]
}

const ROW_CLASS = 'intelligence-notification-form-row'
const LABEL_CLASS = 'intelligence-notification-form-label'
const LABEL_TEXT_CLASS = 'intelligence-notification-form-label-text'
const CONTROL_CLASS = 'intelligence-notification-form-control'

type SettingFieldProps = Readonly<{
  descriptor: CalendarSettingDescriptor
  view: unknown
  value: unknown
  rowClassName: string
  copyClassName: string
  controlWrapperClassName?: string
  busy?: boolean
  showHelp?: boolean
  onChange?: (next: unknown) => void
  resolveText: (key: string) => string
  resolveOptionLabel: (value: string | number, source?: unknown) => string
  helpAriaLabelKey?: string
  labelTextClassName?: string
  checkboxClassName?: string
  selectStyle?: Readonly<Record<string, string | number>>
  children?: ReactNode
}>

function optionsOf(
  from: string | Readonly<{ kind: 'view'; field: string }> | undefined,
  view: unknown,
  resolveOptionLabel: (value: string | number, source?: unknown) => string
): readonly Readonly<{ value: string | number; label: string }>[] {
  if (from === undefined) return []
  if (typeof from !== 'string') {
    const raw = readField(view, from.field)
    const values = Array.isArray(raw)
      ? raw.filter((value): value is string | number => typeof value === 'string' || typeof value === 'number')
      : []
    return values.map((value) => ({ value, label: resolveOptionLabel(value) }))
  }
  const sets: Readonly<Record<string, readonly (string | number)[]>> = {
    'calendar-reminder-leads': CALENDAR_REMINDER_LEAD_MINUTES,
    'calendar-reminder-importance': ['high', 'medium', 'low'],
    'calendar-landed-filter': ['surprise-only', 'also-matched'],
    'calendar-landed-scopes': ['us', 'all', 'custom'],
    'calendar-landed-country-codes': CALENDAR_LANDED_COUNTRY_CODES
  }
  return (sets[from] ?? []).map((value) => ({ value, label: resolveOptionLabel(value, from) }))
}

function MultiSelect(props: Readonly<{
  ariaLabel: string
  checkboxClassName?: string
  disabled: boolean
  onChange?: (next: unknown) => void
  options: readonly Readonly<{ value: string | number; label: string }>[]
  value: unknown
}>): ReactElement {
  const selected = Array.isArray(props.value) ? props.value.map(String) : []
  const toggle = (option: string, checked: boolean): void => {
    props.onChange?.(checked
      ? [...selected.filter((value) => value !== option), option]
      : selected.filter((value) => value !== option))
  }
  return <div aria-label={props.ariaLabel} className="intelligence-notification-form-checks" role="group">
    {props.options.map((option) => {
      const key = String(option.value)
      return <Checkbox
        checked={selected.includes(key)}
        className={props.checkboxClassName}
        disabled={props.disabled}
        key={key}
        onChange={(event) => toggle(key, event.target.checked)}
      >{option.label}</Checkbox>
    })}
  </div>
}

export function SettingField(props: SettingFieldProps): ReactElement | null {
  const { descriptor } = props
  if (descriptor.visibleWhen && !descriptor.visibleWhen(props.view)) return null
  const label = props.resolveText(descriptor.copy.labelKey)
  const helpKeys = [
    ...(descriptor.copy.helpKeys ?? (descriptor.copy.helpKey === undefined ? [] : [descriptor.copy.helpKey]))
  ]
  const helpAriaKey = descriptor.copy.helpAriaKey ?? props.helpAriaLabelKey ?? helpKeys[0]
  const info = helpKeys.length === 0 || helpAriaKey === undefined || props.showHelp === false
    ? null
    : <PlatformSettingsInfo
      ariaLabelKey={helpAriaKey}
      labelKeys={helpKeys}
      resolveText={props.resolveText}
    />
  const row = (children: ReactNode): ReactElement => <PlatformSettingsRow
    copyClassName={props.copyClassName}
    label={<>
      <span className={props.labelTextClassName}>{label}</span>
      {info}
    </>}
    rowAttributes={{ 'data-setting-key': props.descriptor.key }}
    rowClassName={props.rowClassName}
    {...(props.controlWrapperClassName === undefined ? {} : { controlWrapperClassName: props.controlWrapperClassName })}
  >
    {children}
    {props.children}
  </PlatformSettingsRow>

  if (descriptor.field.kind === 'switch') {
    return row(<Switch
      aria-label={label}
      checked={props.value === true}
      disabled={props.busy === true}
      loading={props.busy === true}
      onChange={(next) => props.onChange?.(next)}
    />)
  }
  if (descriptor.field.kind === 'select') {
    const options = optionsOf(descriptor.field.optionsFrom, props.view, props.resolveOptionLabel)
    if (descriptor.field.presentation === 'segmented') {
      const optionByValue = new Map(options.map((option) => [String(option.value), option]))
      return row(<Segmented
        ariaLabelKey={descriptor.copy.labelKey}
        items={options.map((option) => ({ value: String(option.value), labelKey: String(option.value) }))}
        onChange={(next) => {
          const picked = optionByValue.get(next)
          props.onChange?.(typeof picked?.value === 'number' ? Number(next) : next)
        }}
        resolveText={(key) => {
          if (key === descriptor.copy.labelKey) return label
          const option = optionByValue.get(key)
          return option === undefined ? '' : option.label
        }}
        value={String(props.value ?? '')}
      />)
    }
    return row(<Select
      aria-label={label}
      disabled={props.busy === true}
      onChange={(next) => props.onChange?.(next)}
      options={options.map((option) => ({ value: option.value, label: option.label }))}
      size="small"
      {...(props.selectStyle === undefined ? {} : { style: props.selectStyle })}
      value={props.value as string | number | undefined}
    />)
  }
  return row(<MultiSelect
    ariaLabel={label}
    disabled={props.busy === true}
    onChange={props.onChange}
    options={optionsOf(descriptor.field.optionsFrom, props.view, props.resolveOptionLabel)}
    value={props.value}
    {...(props.checkboxClassName === undefined ? {} : { checkboxClassName: props.checkboxClassName })}
  />)
}

/** 设置页的一行：标签 + 可选 ⓘ + 控件（与产品 `settingsRow.tsx` 同一份 DOM 与类名）。 */
export function SettingsRow(props: Readonly<{
  label: string
  info?: Readonly<{ ariaLabelKey: string; labelKeys: readonly string[]; resolveText: (key: string) => string }>
  last?: boolean
  children?: ReactNode
}>): ReactElement {
  return <PlatformSettingsRow
    controlWrapperClassName={CONTROL_CLASS}
    copyClassName={LABEL_CLASS}
    label={<>
      <span className={LABEL_TEXT_CLASS}>{props.label}</span>
      {props.info === undefined ? null : <PlatformSettingsInfo {...props.info} />}
    </>}
    rowClassName={`${ROW_CLASS}${props.last === true ? ' is-last' : ''}`}
  >
    {props.children}
  </PlatformSettingsRow>
}

export function SettingsGroup(props: Readonly<{ title: string; aside?: ReactNode; children: ReactNode }>): ReactElement {
  return <SettingsSection info={props.aside} title={props.title}>{props.children}</SettingsSection>
}

export const SettingsInfo = PlatformSettingsInfo

export type CalendarSettingsUi = Readonly<{
  SettingField: ComponentType<any>
  SettingsRow: ComponentType<any>
  SettingsGroup: ComponentType<any>
  SettingsInfo: ComponentType<any>
  descriptorOf: (key: string) => unknown
}>

export const calendarSettingsUi: CalendarSettingsUi = Object.freeze({
  SettingField: SettingField as ComponentType<any>,
  SettingsRow: SettingsRow as ComponentType<any>,
  SettingsGroup: SettingsGroup as ComponentType<any>,
  SettingsInfo: SettingsInfo as ComponentType<any>,
  descriptorOf
})
