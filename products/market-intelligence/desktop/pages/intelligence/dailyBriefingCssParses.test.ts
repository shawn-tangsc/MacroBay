import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createRequire } from 'node:module'

import { describe, expect, it } from 'vitest'

/**
 * 这份样式表必须**真的能被解析器读懂**（用户 2026-12-02 真机事故的守卫）。
 *
 * 事故形状：一段说明的开头少了 `/*`，只剩结尾的 `*\/`。所有「读文本做正则」的用例照样绿——
 * 因为在**文本**里 `@media (max-width: 1084px) {` 原封不动地在那儿。但浏览器按 CSS 语法把那段
 * 坏注释当成了下一条规则的前导，一路吃到媒体查询的 `{`，**整个窄档块成了它的声明体**：
 * 窄档的 `position: absolute / translateX(-100%) / visibility: hidden` 全部不生效，抽屉退回流内
 * 把主页顶下去，而「打开」那条规则在媒体查询外面，所以点把手还能打开——正是用户截图里
 * 「抽屉弹出来了，主页还顶开了」。
 *
 * 所以判据必须落在**解析结果**上，不是文本上：解析器认得这段媒体查询、认得里面的每条声明，
 * 用例才有意义。读文本的正则检查一律不算数（这正是假绿）。
 */
const css = readFileSync(join(__dirname, 'dailyBriefing.css'), 'utf8')

/**
 * 解析器从 vite 自己的依赖里取：仓里没有直接依赖 postcss，而 vite 一定带着它（Vite 用它编译 CSS）。
 * 不新加一条 devDependency——这里要的是「浏览器/打包器真正读到的那份语法」，不是又一份抄来的规则。
 *
 * 类型用最小的结构接口，不 import `postcss` 的类型：那个包没有出现在本仓的依赖树里，
 * `import type 'postcss'` 会让 `tsc` 找不到声明。这里只用到 walk* 与几个字段。
 */
type CssNode = Readonly<{
  type: string
  prop?: string
  value?: string
  selector?: string
  params?: string
}>
type CssContainer = Readonly<{
  nodes: readonly CssNode[]
  walkAtRules: (name: string, callback: (atRule: CssContainer & CssNode) => void) => void
  walkRules: (callback: (rule: CssContainer & CssNode) => void) => void
  walkDecls: (callback: (declaration: CssNode) => void) => void
}>
const postcss = createRequire(import.meta.resolve('vite'))('postcss') as Readonly<{ parse: (css: string, options?: Readonly<{ from?: string }>) => CssContainer }>

function parse(): CssContainer {
  return postcss.parse(css, { from: 'dailyBriefing.css' })
}

/** 媒体查询块（按查询串找）。 */
function mediaBlock(query: string): (CssContainer & CssNode) | undefined {
  let found: (CssContainer & CssNode) | undefined
  parse().walkAtRules('media', (atRule) => {
    if ((atRule.params ?? '').replace(/\s+/g, ' ').trim() === query && found === undefined) found = atRule
  })
  return found
}

/** 块里某条规则的声明表（同名规则取最后一条，与层叠一致）。 */
function declarations(block: CssContainer, selector: string): Readonly<Record<string, string>> | undefined {
  const collected: Record<string, string> = {}
  let seen = false
  block.walkRules((rule) => {
    if ((rule.selector ?? '').replace(/\s+/g, ' ').trim() !== selector) return
    seen = true
    rule.walkDecls((declaration) => { collected[String(declaration.prop)] = String(declaration.value) })
  })
  return seen ? collected : undefined
}

describe('日报样式表能被解析器读懂（注释写坏 = 整块规则被吞）', () => {
  it('解析不报错，且没有未配对的注释', () => {
    // `postcss.parse` 对「`*/` 没有对应 `/*`」是**不报错**的——它把那一段当成坏规则的前导。
    // 所以除了「能解析」，还要自己点一遍注释节点：注释才是这段说明的家。
    const root = parse()
    expect(root.nodes.length).toBeGreaterThan(0)
    const comments = root.nodes.filter((node) => node.type === 'comment').length
    expect(comments).toBeGreaterThan(0)
    // 文本级的配对：`/*` 与 `*/` 必须一样多（漏了开头就少一个 `/*`）。
    expect((css.match(/\/\*/g) ?? []).length).toBe((css.match(/\*\//g) ?? []).length)
  })

  it('把手是悬浮 icon 的定值：22×22 命中区，不是 4px 竖条', () => {
    const root = parse()
    const collected: Record<string, string> = {}
    root.walkRules((rule) => {
      if ((rule.selector ?? '').replace(/\s+/g, ' ').trim() !== '.mi-daily-briefing__rail-grip') return
      rule.walkDecls((declaration) => { collected[String(declaration.prop)] = String(declaration.value) })
    })
    expect(collected.position).toBe('absolute')
    expect(collected.width).toBe('22px')
    expect(collected.height).toBe('22px')
    // 视觉曾是 4px 的竖条；用户 2026-12-02 点名不要那条（坏注释下它还退化成一整条全宽横条）。
    expect(collected.width).not.toBe('4px')
  })

  it('组件挂的类名在样式表里真的有规则（类名对不上 = 一条没样式的裸按钮摊满一行）', () => {
    // 2026-12-02 真机：用户看到的那条「全宽灰条 + 居中图标」就是它——把手挂在
    // `mi-daily-briefing__rail-grip`，而样式表写的是 `mi-daily-briefing-page__rail-grip`，
    // 一个字符的差让那枚按钮毫无样式：作为栅格子项被拉满整行、内容居中。
    const root = parse()
    const selectors: string[] = []
    root.walkRules((rule) => { selectors.push((rule.selector ?? '')) })
    const stylesheet = selectors.join('\n')
    for (const name of ['mi-daily-briefing__rail-grip', 'mi-daily-briefing__rail-drawer',
      'mi-daily-briefing__rail-drawer-head', 'mi-daily-briefing__rail-drawer-body']) {
      expect(stylesheet, `${name} 没有任何规则`).toContain(`.${name}`)
    }
    // 旧名不许残留：留着一个对不上的选择器，下一个人会以为把手已经写好了样式。
    expect(stylesheet).not.toContain('mi-daily-briefing-page__rail-grip')
  })

  it('窄档媒体查询真的存在，且抽屉在里面被钉成覆盖层', () => {
    const narrow = mediaBlock('(max-width: 1084px)')
    expect(narrow).toBeDefined()
    const drawer = declarations(narrow!, '.mi-daily-briefing__rail-drawer')
    expect(drawer).toBeDefined()
    // 这三条就是被吞掉时失效的那三条：没有它们，抽屉回退成流内的一块，把主页顶下去。
    expect(drawer?.position).toBe('absolute')
    expect(drawer?.transform).toBe('translateX(-100%)')
    expect(drawer?.visibility).toBe('hidden')
    // 单列堆叠的行轨也要真的在这个块里（同一个「只改列不改行」的老坑）。
    expect(declarations(narrow!, '.mi-daily-briefing-page__body')?.['grid-template-rows']).toBe('auto auto auto')
  })
})
