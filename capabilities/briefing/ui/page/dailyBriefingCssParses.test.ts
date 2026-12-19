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
  /** 父节点的 `type`（`root` / `atrule` / `rule`）：用来区分顶层规则与媒体查询里的同名规则。 */
  parent?: Readonly<{ type: string }>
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

/** 只收**顶层**规则（媒体查询里的同名规则另算，否则「基准 static」会被窄档的 absolute 覆盖）。 */
function topLevelDeclarations(selector: string): Readonly<Record<string, string>> {
  const collected: Record<string, string> = {}
  parse().walkRules((rule) => {
    if ((rule.selector ?? '').replace(/\s+/g, ' ').trim() !== selector) return
    if (rule.parent?.type !== 'root') return
    rule.walkDecls((declaration) => { collected[String(declaration.prop)] = String(declaration.value) })
  })
  return collected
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

  it('遮罩是页面内定位（不是 fixed），否则会盖住左侧 52px 图标栏', () => {
    // 「只在窄档渲染」是组件的条件（`open && narrow`），那条由 DOM 用例钉
    // （`DailyBriefingRailDrawer.test.tsx` 的「窄档点遮罩关闭；宽档没有遮罩」）。
    // 样式这一侧能钉、也必须钉的是**定位基准**：`fixed` 会盖住图标栏。
    const scrim = topLevelDeclarations('.mi-daily-briefing__rail-scrim')
    expect(scrim.position).toBe('absolute')
    expect(scrim.position).not.toBe('fixed')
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

  it('组件挂的每个类名在样式表里都有规则（只改组件那一侧也要红）', () => {
    // 2026-12-02 真机：那条全宽灰条就是把手——组件挂 `mi-daily-briefing__rail-grip`，样式表写的是
    // `mi-daily-briefing-page__rail-grip`，差一个词，按钮零样式、作为栅格子项被拉满整行。
    //
    // 判据必须**读组件源码**：只断言「样式表里有这几个名字」的硬编码名单挡不住「有人只改组件那一侧」——
    // 那时样式表旧名还在，名单照样通过，同一条横条原样回来。
    const source = readFileSync(join(__dirname, 'DailyBriefingRailDrawer.tsx'), 'utf8')
    const used = new Set<string>()
    for (const match of source.matchAll(/className=(?:"([^"]+)"|\{\s*`([^`]+)`\s*\})/g)) {
      const raw = match[1] ?? match[2] ?? ''
      // 模板串里的形如 `${...}` 是拼出来的，不当作类名 token。
      for (const token of raw.split(/[\s`$征{}()?:'"+,]+/)) {
        if (/^mi-daily-briefing(__|$)/.test(token)) used.add(token)
      }
    }
    expect(used.size).toBeGreaterThan(0)
    const selectors: string[] = []
    parse().walkRules((rule) => { selectors.push(rule.selector ?? '') })
    const stylesheet = selectors.join('\n')
    for (const token of used) {
      expect(stylesheet, `${token} 在组件里用到、样式表里没有规则`).toContain(`.${token}`)
    }
    // 旧名不许残留：留着一个对不上的选择器，下一个人会以为把手已经写好了样式。
    expect(stylesheet).not.toContain('mi-daily-briefing-page__rail-grip')
  })

  it('抽屉打开时不让位：不再有 `--rail-parked` 改列宽（真机：让位会把正文压窄、纸上的字变小）', () => {
    const selectors: string[] = []
    parse().walkRules((rule) => { selectors.push(rule.selector ?? '') })
    expect(selectors.join('\n')).not.toContain('rail-parked')
    // 正文那一轨的列定义只在基础规则与窄档里各出现一次，不许被「开着」这个状态改写。
    const parsed = selectors.filter((selector) => selector.includes('grid-template-columns'))
    expect(parsed.join('\n')).not.toContain('[data-rail-drawer-open')
  })

  it('把手垂直居中：top 50% + translateY(-50%)（竖条回潮但恰好 22 宽也逃不掉）', () => {
    const collected: Record<string, string> = {}
    parse().walkRules((rule) => {
      if ((rule.selector ?? '').replace(/\s+/g, ' ').trim() !== '.mi-daily-briefing__rail-grip') return
      rule.walkDecls((declaration) => { collected[String(declaration.prop)] = String(declaration.value) })
    })
    expect(collected.top).toBe('50%')
    expect(collected.transform).toBe('translateY(-50%)')
    expect(collected.position).toBe('absolute')
  })

  it('宽档基准规则里抽屉在流内（static）——「宽档关着就是左栏」这一条的正面断言', () => {
    expect(topLevelDeclarations('.mi-daily-briefing__rail-drawer').position).toBe('static')
    // 窄档里必须是绝对定位（两条合起来才钉住「一档在流内、一档脱流」）。
    expect(declarations(mediaBlock('(max-width: 1084px)')!, '.mi-daily-briefing__rail-drawer')?.position).toBe('absolute')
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
