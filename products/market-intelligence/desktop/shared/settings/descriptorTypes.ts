/**
 * 产品设置注册表的**形状**（C2）：本版只剩「来源」菜单的行声明。
 *
 * 通知/触达面设置屏已归 capability event-watch 自己持有（`calendarSettingsUi.tsx` 自持描述符与文案），
 * 旧 C2 的通知菜单、默认值/选项集合与自检器随旧屏一并下线；这里只保留来源行需要的类型与取值辅助。
 */

export type SettingMenuId = 'sources'

/** 允许出现的面：本版只许 `settings`。 */
export type SettingSurface = 'settings'

/** 值的归属：`product` = 产品存储；`platform` = 平台设置。 */
export type SettingLevel = 'product' | 'platform'

/** 未实现项无控件、无写、无默认值。 */
export type SettingAvailability = 'live' | 'unimplemented'

/** 这一行读到的视图；`keyedBy` 行由页面把实例键与投影事实拼进来。 */
export type SettingView = unknown

/** 控件可选项来源。 */
export type SettingOptionsSource = 'collection-presets'

/** 选项从哪儿来：静态集合名，或由视图给的 `{ kind: 'view', field }`。 */
export type SettingOptionsRef =
  | SettingOptionsSource
  | Readonly<{ kind: 'view'; field: string }>

/** `select` 用哪个原语。 */
export type SettingSelectPresentation = 'select' | 'segmented'

/** 本版控件：switch / select / multiSelect / number / readonly。 */
export type SettingField =
  | { readonly kind: 'switch' }
  | {
      readonly kind: 'select'
      readonly optionsFrom: SettingOptionsRef
      readonly presentation?: SettingSelectPresentation
    }
  | { readonly kind: 'multiSelect'; readonly optionsFrom: SettingOptionsRef }
  | { readonly kind: 'number'; readonly min?: number; readonly max?: number; readonly step?: number; readonly unitKey?: string }
  | { readonly kind: 'readonly' }

/** 两种写：值写（值在注册表）或命令写（值在平台）。 */
export type SettingWrite =
  | Readonly<{
      kind: 'value'
      command: string
      toPayload: (value: unknown, view: unknown) => unknown
    }>
  | Readonly<{
      kind: 'command'
      id: string
      toArgs?: (value: unknown, view: unknown) => unknown
    }>

export type SettingDescriptor = Readonly<{
  /** 身份：静态行全局唯一；带 `keyedBy` 时是模板（`…@<sourceId>`）。 */
  key: string
  /** 按视图里的列表实例化：每源一行。注册表里不写实例清单。 */
  keyedBy?: 'sourceId' | 'feedId'
  menu: SettingMenuId
  surfaces: readonly SettingSurface[]
  level: SettingLevel
  field: SettingField
  read: Readonly<{ command: string; select: (view: unknown) => unknown }>
  write?: SettingWrite
  /** 何时出现：**只依赖 `view`，只有一个参数**；假 = 不渲染。 */
  visibleWhen?: (view: SettingView) => boolean
  /** 行名与说明：静态行用 `labelKey`，按实例化的行用 `labelText(view)`。 */
  copy?: SettingRowCopy
  labelText?: (view: SettingView) => string
  availability: SettingAvailability
}>

/**
 * 行名与说明。说明可以是一条（`helpKey`）或多条（`helpKeys`），两者互斥；
 * `helpAriaKey` 是那颗 ⓘ 自己的读屏名。
 */
export type SettingRowCopy = Readonly<{
  labelKey?: string
  helpKey?: string
  helpKeys?: readonly string[]
  helpAriaKey?: string
}>

/** 从 `unknown` 视图里取具名字段；取不到就是 `undefined`，不让渲染层猜。 */
export function readViewField(view: unknown, field: string): unknown {
  if (typeof view !== 'object' || view === null) return undefined
  return field in view ? (view as Record<string, unknown>)[field] : undefined
}
