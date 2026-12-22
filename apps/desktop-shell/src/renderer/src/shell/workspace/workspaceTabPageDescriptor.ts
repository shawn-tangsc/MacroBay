import type { LucideIcon } from 'lucide-react'

/**
 * P2-01 shell 投影（`createShellWorkspacePageRegistry`）的结构子集：可见文案/图标仍由它唯一提供。
 *
 * 2026-12-14 从 `WorkspaceTabStrip` 搬出来：那个文件压着 500 行体积门禁，而页签图标这一笔
 * 必须多一行 import。搬出来的是**类型**，不含逻辑，调用点语义一字未变。
 */
export type WorkspaceTabPageDescriptor = {
  pageId: string
  menuKey: string
  label: string
  icon: LucideIcon
  supportsDetached: boolean
  allowMultipleInstances: boolean
  /** 隐藏页：不出侧栏与「打开页面」菜单；仍可由 openTab / 恢复打开。 */
  hidden?: true
}
