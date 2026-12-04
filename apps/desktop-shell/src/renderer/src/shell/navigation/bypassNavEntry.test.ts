import { describe, expect, it } from 'vitest'

import { builtInWorkspacePages } from '@platform/workspace/registry/builtInWorkspacePages'

import { createBuiltInNavItems, isBuiltInNavItemId } from './builtInNavEntries'

/**
 * 旁路入口（AI 直连）在菜单里的三条：真的进了闭集、标题来自文案表、不把 module id 顶到界面上。
 * 「加了菜单但没有页面」由 `BuiltInPageMounts` 的类型链挡住；这条挡住「两边名字对不上」。
 */
describe('旁路菜单入口', () => {
  it('bypass 在一级菜单里，且 id 守卫认它', () => {
    expect(builtInWorkspacePages.map((page) => page.pageId)).toContain('bypass')
    expect(isBuiltInNavItemId('bypass')).toBe(true)
  })

  it('菜单项有可读标题，不把 module id 顶到界面上', () => {
    const item = createBuiltInNavItems('zh-CN').find((entry) => entry.id === 'bypass')
    expect(item?.label).toBe('AI（直连）')
    expect(item?.label).not.toBe('platform.bypass')
  })

  it('中英都有名字（漏一边会在类型检查期红，这条是行为侧的第二道）', () => {
    expect(createBuiltInNavItems('en-US').find((entry) => entry.id === 'bypass')?.label).toBe('AI (direct)')
  })
})
