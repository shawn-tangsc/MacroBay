import type { LocalizedText, ProductSettingsNavIntent } from '../product-manifest'
import type { WorkspacePanelRegistration } from '../workspace/contracts'
import type { NotificationCopyTableSet } from '../notifications/contracts/notificationCopyPort'

export interface GeneratedProductPanelEntry {
  productId: string
  registration: WorkspacePanelRegistration
  load: () => Promise<unknown>
}

interface PreparedProductPanelEntry extends Omit<GeneratedProductPanelEntry, 'load'> {
  modulePath: string
}

export interface GeneratedProductMenuEntry {
  id: string
  productId: string
  productName: LocalizedText
  title: LocalizedText
  icon: string
  order: number
  routePath: string
  /**
   * P2-01 additive：已按平台命名策略补齐的一级菜单能力。
   * 可选字段保证既有生成产物（缺该字段）继续通过类型与运行期校验；缺省按平台默认值解释。
   */
  workspace?: { supportsDetached: boolean; allowMultipleInstances: boolean }
  /**
   * 默认首页声明（`docs-private/10-development/home-menu-contract.md`）：菜单项自己声明「我是首页」，
   * 而不是写成 `defaultHomePageId: 'x'` 字符串 —— 那样「指向一个不在菜单里的页」会成为可达状态。
   * **只有 `true`**；未声明时字段不存在（不是 `false`）：「没有页声明首页」和「另一页声明了首页」
   * 是两个不同的问题，落成布尔会让读取处分不清。
   */
  home?: true
  load: () => Promise<unknown>
}

/**
 * 产品设置抽屉的**声明**（生成期汇总）：`menus` 只有 id。壳层拿它判断「这个产品有没有可打开的抽屉」，
 * 并据此决定通知中心那颗「去设置」渲不渲染；菜单名归产品，平台不解析。
 */
export interface GeneratedProductSettingsDrawerEntry {
  productId: string
  productName: LocalizedText
  menus: readonly string[]
}

export interface GeneratedProductSettingsEntry {
  id: string
  productId: string
  productName: LocalizedText
  title: LocalizedText
  icon: string
  order: number
  /**
   * 产品声明的业务意图（见 `ProductSettingsNavIntent`）：壳层按它找「该带用户去配置哪一页」，
   * 而不是在壳里写死某个产品的面板 id。未声明时字段不存在——这页不承担任何带路场景。
   */
  navIntent?: ProductSettingsNavIntent
  load: () => Promise<unknown>
}

/** 一次性窗口入口（不进菜单）：壳层按 `productId` + `id` 解析，加载后自己拿默认导出渲染。 */
export interface GeneratedProductWindowEntry {
  id: string
  productId: string
  load: () => Promise<unknown>
}

interface PreparedProductWindowEntry extends Omit<GeneratedProductWindowEntry, 'load'> {
  modulePath: string
}

/** 渲染层启动模块（§11.1.2 ⑧）：壳启动时 `import()` 求值一次，不做菜单/路由。 */
export interface GeneratedProductRendererBootModule {
  productId: string
  load: () => Promise<unknown>
}

interface PreparedProductRendererBootModule extends Omit<GeneratedProductRendererBootModule, 'load'> {
  modulePath: string
}

/**
 * 首页静态内容入口（生成期唯一）：`load` 是产品内那个常量模块的 loader。
 *
 * 没有产品声明时生成物是 `null`（不是空数组）：「没有贡献」是一个确定事实，不是「零条记录」。
 */
export interface GeneratedProductHomeContentEntry {
  productId: string
  load: () => Promise<unknown>
}

interface PreparedProductHomeContentEntry extends Omit<GeneratedProductHomeContentEntry, 'load'> {
  modulePath: string
}

/**
 * 首页页头动作（§9.12）：每个贡献一项，壳按 order 渲染；`load()` 返回该模块，
 * 壳按 `exportName`（缺省 default）取组件。没有产品声明时是空数组。
 */
export interface GeneratedProductHomeHeaderActionEntry {
  id: string
  productId: string
  order: number
  load: () => Promise<unknown>
  exportName?: string
}

interface PreparedProductHomeHeaderActionEntry extends Omit<GeneratedProductHomeHeaderActionEntry, 'load'> {
  modulePath: string
}

interface PreparedProductMenuEntry extends Omit<GeneratedProductMenuEntry, 'load'> {
  modulePath: string
}

interface PreparedProductSettingsEntry extends Omit<GeneratedProductSettingsEntry, 'load'> {
  modulePath: string
}

export interface GeneratedProductRegistry {
  productIds: readonly string[]
  /** 首页静态内容：至多一个产品声明；没有就是 `null`。 */
  homeContent: PreparedProductHomeContentEntry | null
  /** 首页页头动作：至多一个产品声明；没有就是空数组。 */
  homeHeaderActions: readonly PreparedProductHomeHeaderActionEntry[]
  menuEntries: readonly PreparedProductMenuEntry[]
  settingsEntries: readonly PreparedProductSettingsEntry[]
  panelEntries: readonly PreparedProductPanelEntry[]
  windowEntries: readonly PreparedProductWindowEntry[]
  rendererBootModules: readonly PreparedProductRendererBootModule[]
  settingsDrawers: readonly GeneratedProductSettingsDrawerEntry[]
  /**
   * 工具名 → 字段名 → 两种语言的一句话，由各产品在自己的 manifest 里声明、生成期汇总。
   * 壳层只读这张表：它不写任何产品字段名，取不到就退回 JSON 摘要。
   */
  approvalFieldLabels: Readonly<Record<string, Readonly<Record<string, LocalizedText>>>>
  /**
   * 产品声明的事件文案表（`manifest.notificationCopy`），按 productId 汇总。
   * 平台通知设置页用 `entry.titleKey` 查它显示事件名；平台不 import 产品代码。
   */
  notificationCopy: Readonly<Record<string, NotificationCopyTableSet>>
}
