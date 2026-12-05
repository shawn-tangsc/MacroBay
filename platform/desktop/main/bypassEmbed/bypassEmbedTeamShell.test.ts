// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BYPASS_EMBED_BRAND_NAME } from './bypassEmbedAppearance'
import { BYPASS_EMBED_MENU_CSS } from './bypassEmbedMenu'
import {
  BYPASS_EMBED_TEAM_CSS, BYPASS_EMBED_TEAM_PROBE_JS, buildTeamProbeJs, inspectTeamShell,
  TEAM_SHELL_SELECTORS
} from './bypassEmbedTeamShell'

/**
 * 新壳（ds-bot 团队形态）外观覆盖的判据（2026-12-05）。
 *
 * 三件必须咬住：
 *  - 样式只许走 `TEAM_SHELL_SELECTORS`（样式与探针共用一份，各写一份必然漂）；
 *  - 探针断的是**计算值**（那一行到底藏没藏），不是「选择器出现过没有」——后者是假绿；
 *  - 旧壳那套一行都不许动（`dsBotEnabled` 关掉就走旧壳，两套并存）。
 *
 * 「命不中要能看见」的行为判据在文件末尾用 happy-dom 真跑：# 把选择器改错 → 探针必须报。
 */

const css = (wrongBrand = false): string => wrongBrand
  ? BYPASS_EMBED_TEAM_CSS.replaceAll(TEAM_SHELL_SELECTORS.brand, '.bt-side-top .bt-brandx')
  : BYPASS_EMBED_TEAM_CSS

/** 用例之间摘掉上一份观察者：否则它会在下一个用例改 DOM 时回调（真实页面换页会重载，没有这条）。 */
beforeEach(() => {
  const state = window as unknown as { __bypassTeamProbeObserver?: { disconnect: () => void } }
  state.__bypassTeamProbeObserver?.disconnect()
  delete state.__bypassTeamProbeObserver
})

/** 造一份新壳的 DOM：团队侧栏 + 品牌 + 账号菜单（未登录，最后一项是「Sign in to DeepSeek」）。 */
function mountTeamShell(): void {
  document.head.innerHTML = ''
  document.body.innerHTML = `
    <div class="bt-side">
      <div class="bt-side-top">
        <span class="bt-brand"><span style="font-weight:600;font-size:14px">DS Bot</span></span>
        <button class="bt-round" aria-label="Search"></button>
      </div>
    </div>
    <button class="bt-account" aria-label="Account"></button>
    <div class="bt-menu bt-menu-up bt-account-menu" role="menu">
      <button role="menuitem">Settings</button>
      <div class="bt-menu-sep" role="separator"></div>
      <button role="menuitem">Sign in to DeepSeek</button>
    </div>`
}

function runProbe(text: string): void {
  document.head.insertAdjacentHTML('beforeend', `<style>${text}</style>`)
  delete (window as unknown as { [key: string]: unknown }).__bypassTeamProbe
  new Function(BYPASS_EMBED_TEAM_PROBE_JS)()
}

const warnings = (spy: { mock: { calls: unknown[][] } }): string[] =>
  spy.mock.calls.map((call) => String(call[0]))

describe('新壳：样式打在它手写的 bt-* 全局类上', () => {
  it('品牌：藏掉「DS Bot」那个 span，前缀挂标记、后缀写名字', () => {
    expect(BYPASS_EMBED_TEAM_CSS).toContain(`${TEAM_SHELL_SELECTORS.brand} > span { display: none !important; }`)
    expect(BYPASS_EMBED_TEAM_CSS).toContain(`${TEAM_SHELL_SELECTORS.brand}::before`)
    expect(BYPASS_EMBED_TEAM_CSS).toContain(`${TEAM_SHELL_SELECTORS.brand}::after`)
  })

  it('标记颜色跟着它的强调色（深浅色都不用另写一套）', () => {
    const before = BYPASS_EMBED_TEAM_CSS.slice(
      BYPASS_EMBED_TEAM_CSS.indexOf(`${TEAM_SHELL_SELECTORS.brand}::before`),
      BYPASS_EMBED_TEAM_CSS.indexOf(`${TEAM_SHELL_SELECTORS.brand}::after`)
    )
    expect(before).toContain('var(--bt-accent')
    expect(before).toContain('mask:')
  })

  it('品牌名取自共享常量，不另写一份', () => {
    expect(BYPASS_EMBED_TEAM_CSS).toContain(`content: "${BYPASS_EMBED_BRAND_NAME}"`)
  })

  it('账号菜单只藏最后一项（未登录＝Sign in；登录后同位置是 Sign out，代价写进注释）', () => {
    expect(BYPASS_EMBED_TEAM_CSS)
      .toContain(`${TEAM_SHELL_SELECTORS.accountMenu} > [role="menuitem"]:last-child { display: none !important; }`)
    expect(BYPASS_EMBED_TEAM_CSS).toContain('Sign out')
  })

  it('样式必须用共用常量：手写选择器会红（样式与探针各写一份就会漂）', () => {
    for (const selector of Object.values(TEAM_SHELL_SELECTORS)) {
      expect(BYPASS_EMBED_TEAM_CSS).toContain(selector)
    }
  })
})

describe('新壳：探针只报真问题', () => {
  it('一切正常 → 一条都不报', () => {
    expect(inspectTeamShell({
      sidePresent: true, rail: false, sideTopPresent: true, brandPresent: true,
      brandInnerVisible: false, accountLastItemVisible: false
    })).toEqual([])
  })

  it('品牌文字没藏住 → brand-not-applied（样式没打中）', () => {
    expect(inspectTeamShell({
      sidePresent: true, rail: false, sideTopPresent: true, brandPresent: true,
      brandInnerVisible: true, accountLastItemVisible: false
    })).toEqual(['brand-not-applied'])
  })

  it('品牌块整个不见了 → brand-missing', () => {
    expect(inspectTeamShell({
      sidePresent: true, rail: false, sideTopPresent: true, brandPresent: false,
      brandInnerVisible: false, accountLastItemVisible: false
    })).toEqual(['brand-missing'])
  })

  it('宽档没有 top 行 → side-top-missing', () => {
    expect(inspectTeamShell({
      sidePresent: true, rail: false, sideTopPresent: false, brandPresent: false,
      brandInnerVisible: false, accountLastItemVisible: false
    })).toEqual(['side-top-missing'])
  })

  it('rail 档本来就没有品牌块，不许误报', () => {
    expect(inspectTeamShell({
      sidePresent: true, rail: true, sideTopPresent: false, brandPresent: false,
      brandInnerVisible: false, accountLastItemVisible: false
    })).toEqual([])
  })

  it('账号菜单最后一项还露着 → account-last-item-visible', () => {
    expect(inspectTeamShell({
      sidePresent: true, rail: false, sideTopPresent: true, brandPresent: true,
      brandInnerVisible: false, accountLastItemVisible: true
    })).toEqual(['account-last-item-visible'])
  })

  it('探针带着我们的日志前缀与幂等标记（宿主只转发带前缀的那条）', () => {
    expect(BYPASS_EMBED_TEAM_PROBE_JS).toContain('[bypass-embed]')
    expect(BYPASS_EMBED_TEAM_PROBE_JS).toContain('__bypassTeamProbe')
    expect(buildTeamProbeJs()).toContain(JSON.stringify(TEAM_SHELL_SELECTORS))
  })
})

describe('新壳：命不中要能看见（真跑探针）', () => {
  it('选择器打中 → 不报警', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    mountTeamShell()
    runProbe(css(false))
    expect(warnings(warn)).toEqual([])
    warn.mockRestore()
  })

  /**
   * 红证：把品牌选择器改错（模拟它改类名），探针必须当场点名。
   * 这条同时证明探针断的是**计算值**——选择器写错时 `display` 就不再是 none。
   */
  it('品牌选择器写错 → 报 team-shell-brand-not-applied', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    mountTeamShell()
    runProbe(css(true))
    expect(warnings(warn)).toContain('[bypass-embed] team-shell-brand-not-applied')
    warn.mockRestore()
  })

  it('账号菜单那条规则被拿掉 → 报 team-shell-account-last-item-visible', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    mountTeamShell()
    runProbe(BYPASS_EMBED_TEAM_CSS.replace(
      '.bt-account-menu > [role="menuitem"]:last-child { display: none !important; }',
      ''
    ))
    expect(warnings(warn)).toContain('[bypass-embed] team-shell-account-last-item-visible')
    warn.mockRestore()
  })
})

/**
 * 开关可逆：`dsBotEnabled` 关掉就走旧壳，旧规则必须原样还在。
 * 这条是「删旧规则等于把关掉开关那条路弄坏」的可执行版本。
 */
describe('旧壳规则一行都不许删', () => {
  it('旧壳的品牌与账号菜单规则仍在各自的模块里', () => {
    const brand = readFileSync(join(process.cwd(), 'platform/desktop/main/bypassEmbed/bypassEmbedAppearance.ts'), 'utf8')
    const menu = readFileSync(join(process.cwd(), 'platform/desktop/main/bypassEmbed/bypassEmbedMenu.ts'), 'utf8')
    expect(brand).toContain('[class*="brandIdentity"]::before')
    expect(brand).toContain('[class*="brandIdentity"]::after')
    expect(menu).toContain('[class*="signedOutMenu"]')
    // 新壳的选择器不许混进旧壳的模块：两套并存、各管各的类名。
    expect(menu).not.toContain('.bt-account-menu')
    expect(BYPASS_EMBED_MENU_CSS).not.toContain('.bt-account-menu')
  })
})
