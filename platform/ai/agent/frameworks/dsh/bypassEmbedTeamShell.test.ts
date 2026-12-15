// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BYPASS_EMBED_BRAND_NAME } from './bypassEmbedAppearance.ts'
import { BYPASS_EMBED_MENU_CSS } from './bypassEmbedMenu.ts'
import {
  BYPASS_EMBED_TEAM_CSS, BYPASS_EMBED_TEAM_PROBE_JS, buildTeamProbeJs, inspectTeamShell,
  TEAM_HOME_LINE, TEAM_SHELL_SELECTORS
} from './bypassEmbedTeamShell.ts'

/**
 * 新壳（ds-bot 团队形态）外观覆盖的判据（2026-12-05）。
 *
 * 四件必须咬住：
 *  - 品牌块**只有字、没有标记**——界面设计按最窄宽度算过预算（带标记超 6px，挤掉右侧四颗操作按钮），
 *    这种「某个宽度才坏」用例抓不住，只能靠这条钉死；
 *  - 空态那句是**唯一**一条我们替它画的界面（带字的 content 只有两条：品牌名 + 这一句）；
 *  - 探针断的是**计算值**，不是「选择器出现过没有」——后者是假绿；
 *  - 旧壳那套一行都不许动（`dsBotEnabled` 关掉就走旧壳，两套并存）。
 *
 * 「命不中要能看见」的行为判据在文件末尾用 happy-dom 真跑：把选择器改错 → 探针必须报。
 */

const css = (wrongBrand = false): string => wrongBrand
  ? BYPASS_EMBED_TEAM_CSS.replaceAll(TEAM_SHELL_SELECTORS.brand, '.bt-side-top .bt-brandx')
  : BYPASS_EMBED_TEAM_CSS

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

/**
 * 去掉注释再断：注释里提到 `::before` / `StateView` 是**说明**，不是规则。
 * 不过这一层就会被「注释里写了什么」满足（假红），也会被「注释里正好没写」放过（假绿）。
 */
const rules = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//gu, '')

/** 用例之间摘掉上一份观察者：否则它会在下一个用例改 DOM 时回调（真实页面换页会重载，没有这条）。 */
beforeEach(() => {
  const state = window as unknown as { __bypassTeamProbeObserver?: { disconnect: () => void } }
  state.__bypassTeamProbeObserver?.disconnect()
  delete state.__bypassTeamProbeObserver
})

describe('新壳：品牌块只写字、不挂标记', () => {
  it('藏掉「DS Bot」那个 span，用 ::after 写名字', () => {
    expect(BYPASS_EMBED_TEAM_CSS).toContain(`${TEAM_SHELL_SELECTORS.brand} > span { display: none !important; }`)
    expect(BYPASS_EMBED_TEAM_CSS).toContain(`${TEAM_SHELL_SELECTORS.brand}::after`)
    expect(BYPASS_EMBED_TEAM_CSS).toContain(`content: "${BYPASS_EMBED_BRAND_NAME}"`)
  })

  /**
   * 最窄宽度下的预算：带标记会挤掉右侧四颗操作按钮（界面设计 2026-12-05 算的）。
   * 这条同时挡两种回退：又把标记加回来、或者用 mask 偷偷画。
   */
  it('品牌块里不许有 ::before 标记、也不许用 mask 画（最窄宽度会挤掉操作按钮）', () => {
    const brandBlock = rules(BYPASS_EMBED_TEAM_CSS).slice(
      rules(BYPASS_EMBED_TEAM_CSS).indexOf(TEAM_SHELL_SELECTORS.brand),
      rules(BYPASS_EMBED_TEAM_CSS).indexOf(TEAM_SHELL_SELECTORS.accountMenu)
    )
    expect(brandBlock).not.toContain('::before')
    expect(brandBlock).not.toContain('mask')
    expect(brandBlock).not.toContain('data:image')
  })

  it('字号写死 14（与它被藏掉的那颗字一致，继承会大 1px）', () => {
    const after = BYPASS_EMBED_TEAM_CSS.slice(
      BYPASS_EMBED_TEAM_CSS.indexOf(`${TEAM_SHELL_SELECTORS.brand}::after`),
      BYPASS_EMBED_TEAM_CSS.indexOf(`${TEAM_SHELL_SELECTORS.accountMenu}`)
    )
    expect(after).toContain('font-size: 14px')
    expect(after).not.toContain('font-size: 15px')
  })

  it('不动 .bt-brand 的 margin（余量由它自己的 margin-right:auto 吸收）', () => {
    expect(BYPASS_EMBED_TEAM_CSS).not.toMatch(/\.bt-brand[^{]*\{[^}]*margin/)
  })

  it('rail 档不补品牌（rail 里没有品牌位，桌面端也没有）', () => {
    expect(BYPASS_EMBED_TEAM_CSS).not.toContain('bt-rail-top')
  })
})

describe('新壳：空态一行开场语', () => {
  it('挂在 hero 的 _scrollBody::before 上（它已是 justify-content:flex-end，天然在输入框正上方）', () => {
    expect(BYPASS_EMBED_TEAM_CSS).toContain(`${TEAM_SHELL_SELECTORS.heroScrollBody}::before`)
    expect(TEAM_SHELL_SELECTORS.heroScrollBody).toBe('[data-content-phase="hero"] [class*="_scrollBody"]')
  })

  it('文案与样式按定稿：14px / 次级文字色 / 居中 / 距输入框 16', () => {
    const block = BYPASS_EMBED_TEAM_CSS.slice(
      BYPASS_EMBED_TEAM_CSS.indexOf(`${TEAM_SHELL_SELECTORS.heroScrollBody}::before`),
      BYPASS_EMBED_TEAM_CSS.length
    )
    expect(block).toContain(`content: "${TEAM_HOME_LINE}"`)
    expect(block).toContain('font-size: 14px')
    expect(block).toContain('color: var(--bt-ink-2)')
    expect(block).toContain('text-align: center')
    expect(block).toContain('margin-bottom: 16px')
  })

  it('不写成 StateView 那种空态块（那会把「空」说成「出错」）', () => {
    expect(rules(BYPASS_EMBED_TEAM_CSS)).not.toContain('StateView')
    expect(rules(BYPASS_EMBED_TEAM_CSS)).not.toContain('role="alert"')
  })

  /**
   * 「只允许这一句」的可执行版本：整份新壳样式里带字的 `content` 只能有两条——
   * 品牌名 + 空态那一句。再加第三条，就说明我们在替它画界面了。
   */
  it('带字的 content 只有两条：品牌名 + 空态那一句', () => {
    const declared = (BYPASS_EMBED_TEAM_CSS.match(/content: "[^"]+"/gu) ?? [])
      .map((declaration) => declaration.slice('content: "'.length, -1))
    expect(declared).toEqual([BYPASS_EMBED_BRAND_NAME, TEAM_HOME_LINE])
  })
})

describe('新壳：探针只报真问题', () => {
  const base = {
    sidePresent: true, rail: false, sideTopPresent: true, brandPresent: true,
    brandInnerVisible: false, accountLastItemVisible: false, heroPhase: false, homeLineMissing: false
  }

  it('一切正常 → 一条都不报', () => {
    expect(inspectTeamShell(base)).toEqual([])
  })

  it('品牌文字没藏住 → brand-not-applied（样式没打中）', () => {
    expect(inspectTeamShell({ ...base, brandInnerVisible: true })).toEqual(['brand-not-applied'])
  })

  it('品牌块整个不见了 → brand-missing', () => {
    expect(inspectTeamShell({ ...base, brandPresent: false })).toEqual(['brand-missing'])
  })

  it('宽档没有 top 行 → side-top-missing', () => {
    expect(inspectTeamShell({ ...base, sideTopPresent: false, brandPresent: false })).toEqual(['side-top-missing'])
  })

  it('rail 档本来就没有品牌块，不许误报', () => {
    expect(inspectTeamShell({ ...base, rail: true, sideTopPresent: false, brandPresent: false })).toEqual([])
  })

  it('账号菜单最后一项还露着 → account-last-item-visible', () => {
    expect(inspectTeamShell({ ...base, accountLastItemVisible: true })).toEqual(['account-last-item-visible'])
  })

  it('空态那行没了 → home-line-missing（只在 hero 屏才报）', () => {
    expect(inspectTeamShell({ ...base, heroPhase: true, homeLineMissing: true })).toEqual(['home-line-missing'])
    expect(inspectTeamShell({ ...base, heroPhase: false, homeLineMissing: true })).toEqual([])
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
    const brand = readFileSync(join(process.cwd(), 'platform/ai/agent/frameworks/dsh/bypassEmbedAppearance.ts'), 'utf8')
    const menu = readFileSync(join(process.cwd(), 'platform/ai/agent/frameworks/dsh/bypassEmbedMenu.ts'), 'utf8')
    expect(brand).toContain('[class*="brandIdentity"]::before')
    expect(brand).toContain('[class*="brandIdentity"]::after')
    expect(menu).toContain('[class*="signedOutMenu"]')
    // 新壳的选择器不许混进旧壳的模块：两套并存、各管各的类名。
    expect(menu).not.toContain('.bt-account-menu')
    expect(BYPASS_EMBED_MENU_CSS).not.toContain('.bt-account-menu')
  })
})
