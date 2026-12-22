/**
 * 「请壳打开设置的某一节」的**唯一入口**（能力包也能直接 import）。
 *
 * 契约（`capability-layer-design-2026-12-17.md` §11.6.2）：`openSettingsSection(sectionId)`，
 * `sectionId` 是**节 id**（例如数据源那一节），**不带产品 id**；走既有 `app-shell:navigate`，
 * detail 里带 `settingsSection`，由壳与承载页承接。
 *
 * 三条判据，都是「不猜」：
 * 1. **登记表是生成物**：节由产品在自己的 manifest `shellContributions.settingsSections` 里声明，
 *    生成成 `<productId>.<sectionId>`（见 `shell-contributions-and-product-discovery.md`）。
 *    本模块只读那张表，不写死任何产品 id、不复制第二份清单——复制的那份会在产品改名后悄悄指空。
 * 2. **未登记 → 不出事件**：返回 `false`，一个事件都不发。绝不回落到默认设置页——
 *    「点了落到别的页」比「点了没反应」更难查，壳层 `resolveAvailableSettingsPanelKey` 的回落
 *    只用于恢复上次的面板，不能拿来给新调用点兜底。
 * 3. **歧义 → 不出事件**：两节同叫一个局部 id 时，取谁都是猜；返回 `false` 并保持安静。
 *
 * 为什么一次事件带三样（`navKey` + `settingsPanelKey` + `settingsSection`）：
 * 承载页没挂载时没人接得住 `settingsSection`（照 `notificationCenterSettingsEntry` 的做法）。
 * `navKey` 让壳先切到设置页，`settingsPanelKey` 让壳选中登记表里的那一节所在的页，
 * `settingsSection` 留给该页自己决定要不要展开某个子区。
 *
 * 平台不解析文案、不点名产品：这个文件里出现产品 id 就是越界（`productBoundary` 会红）。
 */
import { productSettingsEntries } from '@products/generated/shellRegistry'
import { APP_NAVIGATE_EVENT } from '@platform/workspace/navigation/navigationRequest'

/** 生成注册表里一节设置最少要有的形状（只声明这里要读的字段，不复述整张表）。 */
export type RegisteredSettingsSection = { id: string }

/** 承载设置节的页面：设置页 + 登记表里的那一节。 */
const SETTINGS_PAGE_NAV_KEY = 'settings'

/**
 * 节 id → 生成注册表里的全局面板 id。查不到、或不止一节同名，返回 `undefined`（调用方不出事件）。
 *
 * 只认**局部 id**：带了点的字符串是全局 id（`<productId>.<sectionId>`），说明调用方在替自己猜产品，
 * 那正是本模块要挡掉的东西。
 */
export function resolveSettingsSectionPanel(
  sectionId: string,
  entries: readonly RegisteredSettingsSection[] = productSettingsEntries
): string | undefined {
  const id = sectionId.trim()
  if (id === '' || id.includes('.')) return undefined
  const suffix = `.${id}`
  const matches = entries.filter((entry) => entry.id.endsWith(suffix))
  return matches.length === 1 ? matches[0]!.id : undefined
}

/**
 * 打开设置里的某一节。
 *
 * @returns 真的发出导航 → `true`；这一节在本构建里没有唯一的承载页 → `false`（**没有发事件**）。
 *   调用方据此决定出不出入口：返回 `false` 时不要造一个点了没反应的按钮。
 */
export function openSettingsSection(
  sectionId: string,
  entries: readonly RegisteredSettingsSection[] = productSettingsEntries
): boolean {
  const panelKey = resolveSettingsSectionPanel(sectionId, entries)
  if (panelKey === undefined) return false
  window.dispatchEvent(
    new CustomEvent(APP_NAVIGATE_EVENT, {
      detail: {
        navKey: SETTINGS_PAGE_NAV_KEY,
        settingsPanelKey: panelKey,
        settingsSection: sectionId.trim()
      }
    })
  )
  return true
}
