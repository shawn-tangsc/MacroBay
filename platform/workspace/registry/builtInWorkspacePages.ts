import type { WorkspacePageRegistration } from '../contracts'
import { WorkspaceRegistrationPolicy } from '../policies'

/**
 * Owner: platform/workspace/registry。权威：技术设计 §3.3 / §3.4。
 * 内置一级菜单页（AI（直连） / Settings）的**唯一描述源**：
 *  - `titleKey` 指向 shell 的 `platformText.nav.*`；平台层不持有第二份可见文案，避免文案漂移；
 *  - `module` 是内置 loader allowlist 里的稳定 id，由 shell 本地 loader 投影解析（绝不由 renderer 上报）；
 *  - Settings 内部二级面板（模型/助手库/网络搜索/…）**不是**一级菜单，不得在这里注册（§3.3）；
 *  - 内置页固定单实例、可分离、无绑定（§3.4）。
 */

export type BuiltInWorkspacePageId = 'home' | 'bypass' | 'settings'
/** 平台 shell 文案键：必须在 `platformText[language].nav` 下真实存在（shell 侧穷尽映射保证）。 */
export type BuiltInWorkspacePageTitleKey = 'nav.home' | 'nav.bypass' | 'nav.settings'

export type BuiltInWorkspacePage = WorkspacePageRegistration & {
  pageId: BuiltInWorkspacePageId
  menuKey: BuiltInWorkspacePageId
  titleKey: BuiltInWorkspacePageTitleKey
  title?: undefined
  productId?: undefined
  supportsDetached: true
  allowMultipleInstances: false
}

const noBinding = Object.freeze({
  persistence: 'none' as const,
  maxKeyBytes: WorkspaceRegistrationPolicy.maxBindingKeyBytes
})

export const builtInWorkspacePages: readonly BuiltInWorkspacePage[] = Object.freeze([
  /**
   * 首页（总览）：壳层的**默认落点**（用户 2026-12-15 定「首页进通用层」）。
   *
   * 它是内置一级菜单里的默认页，所以由这里声明 `home: true`——产品侧不再声明任何首页；
   * 产品此刻只贡献静态快照（标题、角色、座位、展示数字），壳只按数据渲染。
   * 页面正文在 `apps/desktop-shell/.../shell/home/`，不 import 任何产品代码。
   */
  Object.freeze({
    pageId: 'home' as const,
    menuKey: 'home' as const,
    titleKey: 'nav.home' as const,
    icon: 'home',
    module: 'platform.home',
    // 快照接上之前先不抢默认落点（Chief 2026-12-17）：C 笔恢复。
    // home: true as const,
    supportsDetached: true as const,
    allowMultipleInstances: false as const,
    binding: noBinding
  }),
  /**
   * AI（直连）：嵌 DSH 自己的 web 界面（`docs-private/.../09-embed-dsh-web.md`）。
   * 它不是「观潮的第四种 AI」，而是一个**旁路入口**——所以模块 id 用 `platform.bypass`，
   * 不叫 platform.agents，也不进任何 agent 注册表。
   */
  Object.freeze({
    pageId: 'bypass' as const,
    menuKey: 'bypass' as const,
    titleKey: 'nav.bypass' as const,
    // 不能与产品菜单撞图标：情报用的是 radar，所以这一页用 activity。
    icon: 'activity',
    module: 'platform.bypass',
    supportsDetached: true as const,
    allowMultipleInstances: false as const,
    binding: noBinding
  }),
  Object.freeze({
    pageId: 'settings' as const,
    menuKey: 'settings' as const,
    titleKey: 'nav.settings' as const,
    icon: 'settings',
    module: 'platform.settings',
    supportsDetached: true as const,
    allowMultipleInstances: false as const,
    binding: noBinding
  })
])

export const builtInWorkspacePageIds: readonly BuiltInWorkspacePageId[] = Object.freeze(
  builtInWorkspacePages.map((page) => page.pageId)
)

export const builtInWorkspacePageModuleIds: readonly string[] = Object.freeze(
  builtInWorkspacePages.map((page) => page.module)
)
