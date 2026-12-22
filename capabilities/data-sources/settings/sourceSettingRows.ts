import type { SourcesSourceRowsPort } from '../contracts/sourcesUiPorts'
import type { SettingDescriptor } from './descriptorTypes'
import { SOURCE_ROWS } from './menus/sources'

/**
 * 菜单 1 的三条**按来源实例化**的声明（`keyedBy: 'sourceId'`）。
 *
 * 页面不自己拼 key、也不自己挑字段：模板只在这里写一次，实例键由 `sourceRowInstanceKey` 派生。
 * 注册表里没有这一条就抛——缺声明是红，不许静默少一行（少一行读者看不到，也没人会发现）。
 */
export const SOURCE_ROW_TEMPLATES = Object.freeze({
  enabled: 'setting:sources.enabled@<sourceId>',
  collectionPreset: 'setting:sources.collection-preset@<sourceId>'
} as const)

export type SourceRowTemplate = (typeof SOURCE_ROW_TEMPLATES)[keyof typeof SOURCE_ROW_TEMPLATES]

const BY_TEMPLATE: ReadonlyMap<string, SettingDescriptor> = new Map(
  SOURCE_ROWS.map((row) => [row.key, row])
)

/** 按模板取声明；没有这一条直接抛，不返回 `undefined` 让调用点决定要不要静默。 */
export function sourceRowDescriptor(template: SourceRowTemplate): SettingDescriptor {
  const descriptor = BY_TEMPLATE.get(template)
  if (!descriptor) throw new Error(`missing setting descriptor: ${template}`)
  return descriptor
}

/**
 * 一条声明在这份视图里的**值**与**可见性**：屏幕不再自己读字段、也不再自己判条件。
 * 值取 `read.select(view)`（与声明写下的读法同一处），可见性取 `visibleWhen`（缺省可见）。
 */
export type SourceRowView = Readonly<{
  template: SourceRowTemplate
  descriptor: SettingDescriptor
  value: unknown
  visible: boolean
}>

export function sourceRowView(template: SourceRowTemplate, view: unknown): SourceRowView {
  const descriptor = sourceRowDescriptor(template)
  return {
    template,
    descriptor,
    value: descriptor.read.select(view),
    visible: descriptor.visibleWhen?.(view) ?? true
  }
}

/**
 * 这份视图里能看到的菜单 1 行，**顺序就是 `SOURCE_ROWS` 的声明顺序**。
 * 屏幕照它排列，不自己写「先启用、再预设、再情绪」——那是第二份顺序表。
 */
export function visibleSourceRows(view: unknown): readonly SourceRowView[] {
  const templates = Object.values(SOURCE_ROW_TEMPLATES)
  return SOURCE_ROWS
    .filter((row): row is typeof row & { key: SourceRowTemplate } =>
      (templates as readonly string[]).includes(row.key))
    .map((row) => sourceRowView(row.key, view))
    .filter((row) => row.visible)
}

/** 模板 → 这一份视图里的实例键（`data-setting-key` 用它，守卫按它认行）。 */
export function sourceRowInstanceKey(template: SourceRowTemplate, sourceId: string): string {
  return template.replace('<sourceId>', sourceId)
}

/**
 * 行上的一对锚点：**实例键**给「这一行恰好出现一次」用，**模板**给「反查声明」用。
 *
 * 为什么模板要单独写成一个属性、而不是让守卫把实例键按字符串形状反推（把 `@xxx` 换回
 * `<sourceId>`）：那是**按字符串形状判断**，实例 id 里一旦出现 `@`（或模板将来换成别的占位符）
 * 就会反推错，而且错的方向是「多一条/少一条」这种最难发现的样子。这条在本仓有过先例
 * （`#history:` 那次）。所以模板由声明原样写到 DOM 上，守卫只做等值比较。
 */
export function sourceRowAttributes(template: SourceRowTemplate, sourceId: string): Readonly<Record<string, string>> {
  return {
    'data-setting-key': sourceRowInstanceKey(template, sourceId),
    'data-setting-template': template,
    // 定位锚点（`focus.sourceId` 用）：宿主/抽屉靠它找「打开时要落到的那一行」，不依赖键格式。
    'data-source-row': sourceId
  }
}

/** 能力侧提供的来源行端口：旧产品运行时注入的 `sourceRows` 由这一份统一替代。 */
export const DATA_SOURCES_SOURCE_ROWS: SourcesSourceRowsPort = Object.freeze({
  templates: SOURCE_ROW_TEMPLATES,
  view: (template, view) => sourceRowView(template as SourceRowTemplate, view),
  attributes: (template, sourceId) => sourceRowAttributes(template as SourceRowTemplate, sourceId)
})
