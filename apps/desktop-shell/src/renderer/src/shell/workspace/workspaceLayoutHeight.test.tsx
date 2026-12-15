// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { createWorkspacePageContentProvider } from './workspacePageContentProvider'

/**
 * Owner: apps/desktop-shell renderer / workspace 纵向约束链回归（P2-05）。
 * 权威：技术设计 §3、P1-03 尺寸裁决、P2-05 缺陷「Tab 条出现后纵向高度失控」。
 *
 * ## 为什么此前的测试全都抓不到这个缺陷（如实记录）
 *  1. happy-dom（以及 jsdom）**不做布局计算**：`height: auto`、百分比高度、grid 轨道拉伸一律不解析，
 *     所以「页面有没有吃满内容区」在组件层**无法观测**——只能断言链条本身。
 *  2. `.app-shell { height: 100%; overflow: hidden }` 让 `documentElement.scrollHeight === clientHeight`
 *     **恒成立**。任何「文档不溢出」的断言即使代码是坏的也会通过 ⇒ 那类断言是空断言，不能作为门。
 *  3. 缺陷只在**真机**出现，而且需要「页面内容确实高于内容区」才可见（产品页 6 图 + 每图 min-height 620px）：
 *     内容区高度链断在无样式包裹层 ⇒ 产品页根 `height: 100%` 退化为 `auto` ⇒ 页面长到内容高度。
 *
 * ## 因此本测试断言的是**链条契约**（可证伪、且与真机断言互补）
 *  内容区 = `.page-body` → `.workspace-tab-strip`（Tab 条 + 1fr）→ `.workspace-page-host`
 *  → `.workspace-page-host-panel` → `.workspace-page-body`（P2-03 新增包裹层）→ 页面根。
 *  **中间任何一层缺 `height`/`min-height: 0`，产品页的 `height: 100%` 就会退化为 `auto`**。
 *  同时禁止用全局 `overflow: hidden` 掩盖不可达内容：承载页面的有界层必须是**可滚动**容器。
 */

const workspaceCss = readFileSync(
  resolve(process.cwd(), 'apps/desktop-shell/src/renderer/src/shell/workspace/workspaceLayout.css'),
  'utf8'
)
const shellCss = readFileSync(resolve(process.cwd(), 'apps/desktop-shell/src/renderer/src/styles.css'), 'utf8')

/** 注释里可能带 `{}`（本仓库的注释很详尽），因此解析前先剥掉注释，避免把注释当规则。 */
function withoutComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** 取某个**单独**选择器的声明块（不做级联求解：这里只验证「链条被显式声明过」）。 */
function declarations(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = withoutComments(css).match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm'))
  return match?.[1] ?? ''
}

function declaration(block: string, property: string): string | null {
  const match = block.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'm'))
  return match?.[1]?.trim() ?? null
}

let root: Root | undefined
afterEach(async () => {
  await act(async () => {
    root?.unmount()
  })
  root = undefined
  document.body.replaceChildren()
})

describe('P2-05：内容区纵向约束链', () => {
  /**
   * 2026-12-06：原先这里断言「页签条是两行 grid（`auto minmax(0, 1fr)`）」。
   * 那个形状**只对「恰好两个子元素」成立**：页签条一旦多出第三行（`workspace-tab-notice`
   * 那条提示、或草稿守卫的提示框），页面宿主就被挤进**隐式 auto 行**，`height:100%` 整条链
   * 一起失效（复刻页实测 1684 → 22）。所以 8aa3b4b85 把页签条改成 flex 列，本用例跟着改。
   *
   * **不是把期望值换一种写法让它绿**：这条断言钉的是「谁拿剩余空间」这件事——
   * 页签条必须是**有确定高度的 flex 列**，除页面宿主以外的每一行都必须 `flex: none`（不抢空间），
   * 页面宿主是唯一会长的那一项且 `min-height: 0`（可被压缩）。任何一行忘了 `flex: none`、
   * 或者宿主不再 `1 1 auto`，都会红；退回两行 grid 也会红（`grid-template-rows` 必须不存在）。
   *
   * 真实几何量不了这里：happy-dom 不做布局（本文件头注第 1 条）。尺寸由
   * `scripts/check-bypass-layout.mjs`（真 Chrome 无头、真样式表）量：
   * 「页签条多一条提示行」target=1348×679，内容区 738（≥80%）；退回两行 grid = 22。
   */
  it('页签条是有确定高度的 flex 列：除宿主外每一行都不抢空间，所以多几个子元素也不会把宿主挤塌', () => {
    const strip = declarations(workspaceCss, '.workspace-tab-strip')
    expect(strip).not.toBe('')
    // 列向 flex + 确定高度：宿主拿的是「剩余空间」，不是「第几行」。
    expect(declaration(strip, 'display')).toBe('flex')
    expect(declaration(strip, 'flex-direction')).toBe('column')
    expect(declaration(strip, 'height')).toBe('100%')
    expect(declaration(strip, 'min-height')).toBe('0')
    // 退回按行分格的写法就是那个塌法：行数一变，宿主就被挤进隐式行。
    expect(declaration(strip, 'grid-template-rows')).toBeNull()

    // 不抢空间的两行：工具条与提示行。少一行 `flex: none`，多出来的那一行就会按内容高吃掉高度。
    for (const selector of ['.workspace-tab-strip-bar', '.workspace-tab-notice']) {
      const row = declarations(workspaceCss, selector)
      expect(row, `${selector} 必须存在`).not.toBe('')
      expect(declaration(row, 'flex'), `${selector} 不许抢剩余空间`).toMatch(/^(none|0 0 auto)$/)
    }

    const pageHost = declarations(workspaceCss, '.workspace-page-host')
    // 唯一会长的那一项：`1 1 auto`（拿剩余、且允许被压缩）+ `min-height: 0`（压缩到底不撑破父级）。
    expect(declaration(pageHost, 'flex')).toBe('1 1 auto')
    expect(declaration(pageHost, 'min-height')).toBe('0')
  })

  it('页面宿主面板是有界滚动容器（height:100% + overflow:auto），内容不可达时宁可滚动也不隐藏', () => {
    const panel = declarations(workspaceCss, '.workspace-page-host-panel')
    expect(declaration(panel, 'height')).toBe('100%')
    expect(declaration(panel, 'min-height')).toBe('0')
    const overflowY = declaration(panel, 'overflow') ?? declaration(panel, 'overflow-y')
    expect(overflowY).not.toBeNull()
    expect(overflowY).toMatch(/auto|scroll/)
  })

  /**
   * 缺陷根因（P2-05）：`.workspace-page-body` 是 P2-03 新增的包裹层，**此前没有任何 CSS 规则**，
   * 于是它是 `display: block; height: auto`。它夹在「确定高度的面板」与
   * `.settings-contribution-host { height: 100% }` 之间，把百分比高度链断掉：
   * 产品页根（`.market-page { height: 100% }`、`.mi-agent-portal { min-height: 100% }`）拿不到内容区高度，
   * 退化为内容高度 ⇒ 6 图上/下两行被窗口下沿裁掉。这一条在修复前**必然失败**。
   */
  it('内容区包裹层必须显式参与高度链（这是本次缺陷的那一层）', () => {
    const body = declarations(workspaceCss, '.workspace-page-body')
    expect(body).not.toBe('')
    expect(declaration(body, 'height')).toBe('100%')
    expect(declaration(body, 'min-height')).toBe('0')
    const overflowY = declaration(body, 'overflow') ?? declaration(body, 'overflow-y')
    expect(overflowY).toMatch(/auto|scroll/)
  })

  it('CSS 规则命中的 class 必须正是页面内容提供方渲染出来的 class（防止规则变死代码）', async () => {
    const provider = createWorkspacePageContentProvider({
      mounts: { assistants: () => null, agents: () => null, bypass: () => null, settings: () => null }
    })
    const content = provider.render({ pageId: 'assistants', menuKey: 'assistants', language: 'zh-CN', active: true })
    expect(content).not.toBeNull()
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(content as React.ReactElement)
    })
    expect(container.querySelector('.workspace-page-body')).not.toBeNull()
  })

  /**
   * 「不得用全局隐藏溢出掩盖内容不可达」的可证伪形式：承载页面的有界层若声明了 `overflow: hidden`，
   * 高于内容区的页面就会被裁掉且**无法滚动到**。有界层必须允许滚动（`auto`/`scroll`）。
   */
  it('产品页贡献宿主不得用 overflow:hidden 把高于内容区的页面变成不可达', () => {
    const host = declarations(shellCss, '.settings-contribution-host')
    expect(host).not.toBe('')
    expect(declaration(host, 'height')).toBe('100%')
    expect(declaration(host, 'min-height')).toBe('0')
    const overflowY = declaration(host, 'overflow') ?? declaration(host, 'overflow-y')
    expect(overflowY).not.toBeNull()
    expect(overflowY).toMatch(/auto|scroll/)
  })
})
