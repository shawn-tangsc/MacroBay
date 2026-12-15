import { describe, expect, it } from 'vitest'

import {
  BYPASS_EMBED_MENU_CSS, BYPASS_EMBED_MENU_EXPECTED_ITEMS, BYPASS_EMBED_MENU_PROBE_JS,
  BYPASS_EMBED_PROBE_PREFIX, buildMenuProbeJs
} from './bypassEmbedMenu.ts'

/**
 * 账号菜单那两行的判据（2026-12-04）。
 *
 * 这块**最容易犯的错不是没藏掉，是藏错**：它一改版把项数变了，按位置写的规则就可能把「设置」藏掉——
 * 那是用户用不了的损失，而且没有任何报错。所以这里钉三件事：
 *  - 只碰第 2、3 项，第 1 项在任何分支里都不出现；
 *  - 有前置条件（三项且第三项收尾才生效），结构一变就整体不命中——退化成「登录又出现」，不是「设置没了」；
 *  - 作用域只在账号菜单，不含 `[role=menuitem]` 这种会波及别处菜单的宽泛写法。
 */
describe('账号菜单：藏「意见反馈」「登录」', () => {
  it('同时藏第 2 项与第 3 项', () => {
    expect(BYPASS_EMBED_MENU_CSS).toContain('> [class*="itemWrap"]:nth-child(2)')
    expect(BYPASS_EMBED_MENU_CSS).toContain('> [class*="itemWrap"]:nth-child(3)')
  })

  it('第 1 项「设置」永远不碰（整份规则里不许出现 nth-child(1)）', () => {
    expect(BYPASS_EMBED_MENU_CSS).not.toContain('nth-child(1)')
  })

  it('带前置条件：菜单恰好三项、且第三项收尾才生效', () => {
    const guard = `:has(> [class*="itemWrap"]:nth-child(${BYPASS_EMBED_MENU_EXPECTED_ITEMS}):last-child)`
    expect(BYPASS_EMBED_MENU_CSS).toContain(guard)
    // 两条规则都要带它：只带一条的话，另一条会在结构变了之后照样生效。
    expect(BYPASS_EMBED_MENU_CSS.split(guard).length - 1).toBe(2)
  })

  it('作用域只在账号菜单，不用会波及别处的宽泛选择器', () => {
    expect(BYPASS_EMBED_MENU_CSS).toContain('[class*="signedOutMenu"]')
    // 每个选择器都必须从账号菜单下起手。
    const selectors = BYPASS_EMBED_MENU_CSS.split('\n')
      .map((line) => line.trim())
      .filter((line) => line.endsWith(',') || line.includes('{'))
      .filter((line) => line.includes('itemWrap'))
    expect(selectors.length).toBeGreaterThan(0)
    for (const selector of selectors) expect(selector.startsWith('[class*="signedOutMenu"]')).toBe(true)
  })
})

/**
 * 探针：样式命不中是不报错的，所以「结构变了」必须有另一条路说出来。
 * 反向判据：项数从常量取，写成 2 或别的数这条就红。
 */
describe('账号菜单：结构探针', () => {
  it('项数取自常量，不写死在别处', () => {
    expect(BYPASS_EMBED_MENU_PROBE_JS).toContain(`const expected = ${BYPASS_EMBED_MENU_EXPECTED_ITEMS};`)
  })

  it('日志带我们的前缀，宿主才认得出该转发哪一条', () => {
    expect(BYPASS_EMBED_MENU_PROBE_JS).toContain('menu-structure-unexpected')
    expect(BYPASS_EMBED_MENU_PROBE_JS).toContain(JSON.stringify(BYPASS_EMBED_PROBE_PREFIX))
  })

  it('幂等：重复注入不会再挂第二个观察者', () => {
    expect(BYPASS_EMBED_MENU_PROBE_JS).toContain('__bypassMenuProbe')
  })

  it('项数可注入（换个期望值时探针跟着变）', () => {
    expect(buildMenuProbeJs(4)).toContain('const expected = 4;')
  })
})
