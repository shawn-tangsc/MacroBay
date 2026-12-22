import { describe, expect, it } from 'vitest'

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { createNotificationDeeplinkHandler } from './notificationDeeplinkHandler'

/** 记录外壳收到的那几下：关抽屉、切导航、开面板、定位行。 */
function rig() {
  const calls: string[] = []
  const handler = createNotificationDeeplinkHandler({
    productMenuEntries: [{ productId: 'crypto', notificationNamespace: 'market-intelligence', routePath: '/crypto/intelligence' }],
    navigate: (key) => calls.push(`navigate:${key}`),
    setSettingsPanelKey: (key) => calls.push(`panel:${key}`),
    setNotificationCenterOpen: (open) => calls.push(`center:${open}`),
    setFocusEntityId: (id) => calls.push(`focus:${id ?? 'none'}`)
  })
  return { calls, handler }
}

describe('notification deeplink handler', () => {
  it('closes the centre first, then lands on the scheduled-jobs panel without row focus', () => {
    const { calls, handler } = rig()
    // 任务失败通知的落点是真实存在的内置设置分区 scheduled-jobs；它不接行定位，焦点被清空。
    handler({ scope: 'platform', entityType: 'job-definition', entityId: 'task-7', settingsSectionId: 'scheduled-jobs' })

    // 顺序是有意的：抽屉先关，读者不会看着旧列表又自己跳走。
    expect(calls).toEqual(['center:false', 'panel:scheduled-jobs', 'navigate:settings', 'focus:none'])
  })

  it('opens the product page and clears any stale row focus', () => {
    const { calls, handler } = rig()
    handler({ scope: 'product', productId: 'market-intelligence', pageId: 'daily-briefing' })

    // 切的是注册表发布的 routePath；`intelligence` 只是 manifest 里的 pageId，主进程会拒。
    expect(calls).toEqual(['center:false', 'navigate:/crypto/intelligence', 'focus:none'])
  })

  it('does nothing but close the centre for a deeplink it cannot resolve', () => {
    const { calls, handler } = rig()
    handler({ scope: 'platform', pageId: 'nowhere' })

    expect(calls).toEqual(['center:false'])
  })

  it('hands a product settings-drawer destination to the drawer opener, with no panel fallback', () => {
    const calls: string[] = []
    const opened: Array<Record<string, string>> = []
    const handler = createNotificationDeeplinkHandler({
      productMenuEntries: [{ productId: 'crypto', notificationNamespace: 'market-intelligence', routePath: '/crypto/intelligence' }],
      navigate: (key) => calls.push(`navigate:${key}`),
      setSettingsPanelKey: (key) => calls.push(`panel:${key}`),
      setNotificationCenterOpen: (open) => calls.push(`center:${open}`),
      openProductSettingsDrawer: (entry) => opened.push(entry as unknown as Record<string, string>)
    })

    handler({ scope: 'product', settingsDrawer: { productId: 'market-intelligence', menuId: 'sources' } })

    // 只关抽屉 + 交给产品页；设置面板那一套（panel / navigate）一次都不碰。
    expect(calls).toEqual(['center:false'])
    expect(opened).toEqual([
      { productId: 'market-intelligence', menuId: 'sources', routePath: '/crypto/intelligence' }
    ])
  })

  it('does not navigate at all when the named panel is not in this build', () => {
    // 「给了目标但不认识」（产品卸载 / 注册被撤）不是「没给目标」：后者才允许回落默认面板。
    const calls: string[] = []
    const handler = createNotificationDeeplinkHandler({
      productMenuEntries: [],
      navigate: (key) => calls.push(`navigate:${key}`),
      setSettingsPanelKey: (key) => calls.push(`panel:${key}`),
      setNotificationCenterOpen: (open) => calls.push(`center:${open}`),
      isSettingsPanelAvailable: () => false
    })

    handler({ scope: 'product', settingsSectionId: 'retired-panel' })

    // 只有「关抽屉」这一下；没有 panel、没有 navigate——落地到哪儿由「目标不存在」决定，不是猜。
    expect(calls).toEqual(['center:false'])
  })
})

/**
 * 装配层的守卫：**必须传切页那个函数，不是只改高亮的那个**。
 *
 * 这条不是风格检查：`setActiveNavKey` 在有受控 Tab 桥时只改侧栏选中项，页面不会打开——
 * 上一版就是这么错的，而单元测试断言的是回调名，把错误机制钉住了。所以这里直接读装配源码。
 */
describe('the deeplink handler is assembled with a navigation that actually opens pages', () => {
  const shell = readFileSync(fileURLToPath(new URL('../AppShell.tsx', import.meta.url)), 'utf8')
  const wiring = readFileSync(fileURLToPath(new URL('./notificationDeeplinkWiring.ts', import.meta.url)), 'utf8')

  it('passes activateNavKey, which opens a tab when the bridge exists', () => {
    expect(shell).toContain('navigate: activateNavKey')
    // 只改高亮的那个不许出现在装配里：它看起来能跳，实际只换了选中项。
    expect(shell).not.toContain('navigate: setActiveNavKey')
  })

  it('never falls back to another panel when the named one is gone', () => {
    // 产品卸载或版本差异会让面板键不存在：回落到默认面板就是「点了落到别页」。
    // 判据在 handler 的 `isSettingsPanelAvailable`；装配里不许再出现会回落的解析。
    expect(wiring).toContain('isSettingsPanelAvailable:')
    expect(wiring).not.toContain('resolveAvailableSettingsPanelKey')
  })
})
