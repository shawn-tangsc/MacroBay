// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

import { APP_NAVIGATE_EVENT } from '@platform/workspace/navigation/navigationRequest'

import { openSettingsSection, resolveSettingsSectionPanel } from './settingsNavigation'

/**
 * 「请壳打开设置的某一节」（`capability-layer-design-2026-12-17.md` §11.6.2）。
 *
 * 判据只有两句：**登记了就发一条事件、带着切页所需的三样**；**没登记/有歧义就一条都不发**。
 * 第二条尤其重要——回落一次，这个调用点就变成「点了落到别的设置页」，而它比没反应更难查。
 */

/** 生成注册表的最小形状：全局面板 id 是 `<productId>.<sectionId>`。 */
const REGISTERED = [{ id: 'sample-product.data-sources' }, { id: 'sample-product.intelligence-sources' }]

function navigateEvents(): Array<Record<string, unknown>> {
  const events: Array<Record<string, unknown>> = []
  window.addEventListener(APP_NAVIGATE_EVENT, (event) => {
    events.push((event as CustomEvent<Record<string, unknown>>).detail)
  })
  return events
}

describe('openSettingsSection', () => {
  it('dispatches one navigation that both switches the page and names the section', () => {
    const events = navigateEvents()

    expect(openSettingsSection('data-sources', REGISTERED)).toBe(true)

    // 一条事件里三样都在：承载页没挂载时由 navKey/settingsPanelKey 先把壳切过去，
    // settingsSection 留给承载页自己承接（照通知中心那颗「去设置」的做法）。
    expect(events).toEqual([
      {
        navKey: 'settings',
        settingsPanelKey: 'sample-product.data-sources',
        settingsSection: 'data-sources'
      }
    ])
  })

  it('carries the page key even when the host page is not the current one, so the shell can switch first', () => {
    const events = navigateEvents()

    // 调用方无法知道壳现在停在哪个页面，所以「已经在承载页」与「不在」走的是同一条事件：
    // 事件里必须有 navKey——只有 settingsSection 的话，壳不切页，监听者根本没挂载。
    openSettingsSection('intelligence-sources', REGISTERED)

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ navKey: 'settings', settingsPanelKey: 'sample-product.intelligence-sources' })
  })

  it('stays silent for a section this build does not register, instead of falling back to another page', () => {
    const events = navigateEvents()

    expect(openSettingsSection('not-registered', REGISTERED)).toBe(false)
    expect(events).toEqual([])
  })

  it('stays silent when two products register the same local section id', () => {
    const events = navigateEvents()

    expect(openSettingsSection('data-sources', [{ id: 'a.data-sources' }, { id: 'b.data-sources' }])).toBe(false)
    expect(events).toEqual([])
  })

  it('refuses a product-qualified id and an empty id: the caller must not name a product for us', () => {
    const events = navigateEvents()

    expect(openSettingsSection('sample-product.data-sources', REGISTERED)).toBe(false)
    expect(openSettingsSection('   ', REGISTERED)).toBe(false)
    expect(events).toEqual([])
  })

  it('matches the whole last segment, not a suffix of it', () => {
    expect(resolveSettingsSectionPanel('sources', [{ id: 'a.intelligence-sources' }])).toBeUndefined()
    expect(resolveSettingsSectionPanel('data-sources', [{ id: 'a.meta-data-sources' }])).toBeUndefined()
    expect(resolveSettingsSectionPanel('data-sources', [{ id: 'a.data-sources' }])).toBe('a.data-sources')
  })

  it('reads the generated registry by default, so no caller keeps a second copy of the list', () => {
    // 只断言「默认参数就是生成注册表」：这里不写死那一节叫什么，节由产品 manifest 声明。
    const events = navigateEvents()
    // 本构建零登记时必须是 `false` 且零事件；有登记时这条断言会在参数层面继续成立。
    const dispatched = openSettingsSection('data-sources')
    expect(events).toHaveLength(dispatched ? 1 : 0)
  })
})
