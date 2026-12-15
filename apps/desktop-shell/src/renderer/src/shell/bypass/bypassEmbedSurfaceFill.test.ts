import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 「被量元素必须有尺寸」的机械守卫（2026-12-05 真机：页签塌成一条）。
 *
 * 根因是一条 CSS 丢了：重构把「被量元素」从 `.bypass-embed-page` 换成传进
 * `BypassEmbedSurface` 的 className，而页签那个类当时没有任何规则 —— 高度退回 auto，
 * 报给主进程的矩形只有一条，原生视图就摆在那一条里，下面全黑。
 *
 * 为什么单测当时抓不到：用例只断「调用过 attach/setBounds」与状态文案，**从不量尺寸**。
 * 所以这条守卫不问行为，只问一件机械事实：**两处调用传的类名，CSS 里都得有一条显式高度**。
 *
 * 防空转：解析器自己先被验一次（已知有规则的类必须解析得出来），否则「扫不到就通过」
 * 会让这条守卫永远绿。
 */

const ROOT = join(process.cwd(), 'apps/desktop-shell/src/renderer/src/shell/bypass')

const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8')


/** 两处调用都在自己文件里，形如 `<BypassEmbedSurface className="…" …>`。 */
function surfaceClassNames(source: string): string[] {
  return [...source.matchAll(/<BypassEmbedSurface[\s\S]{0,200}?className="([^"]+)"/gu)]
    .map((match) => match[1] ?? '')
    .filter((name) => name !== '')
}

/** 取某条类选择器的规则体；没有这条规则返回 undefined。 */
function ruleFor(css: string, className: string): string | undefined {
  return new RegExp(`\\.${className}\\s*\\{([^}]*)\\}`, 'u').exec(css)?.[1]
}

describe('解析器自己不许空转', () => {
  it('已知有尺寸规则的类必须解析得出来（否则「扫不到」会冒充通过）', () => {
    const pageCss = read('bypassEmbedPage.css')
    expect(ruleFor(pageCss, 'bypass-embed-page')).toContain('height: 100%')
    expect(ruleFor(read('bypassEmbedDrawer.css'), 'bypass-embed-drawer__fill')).toContain('inset: 0')
  })

  it('两处调用都真的传了 className（扫描不能是空的）', () => {
    expect(surfaceClassNames(read('BypassEmbedPage.tsx')).length).toBeGreaterThan(0)
    expect(surfaceClassNames(read('BypassEmbedDrawer.tsx')).length).toBeGreaterThan(0)
  })
})

describe('被量元素必须有显式高度', () => {
  /**
   * **规则写了但没人 import，等于没有规则**（2026-12-05 真机 120px 的真正根因：
   * `BypassEmbedPage.tsx` 里那行 `import './bypassEmbedPage.css'` 在重构时被删掉了，
   * 于是整条规则一条都没加载；我把规则补了两轮，真机毫无变化）。
   * 判据：每个渲染这个页面的组件，都必须 import 它自己的样式表。
   */
  it('页面组件必须 import 它自己的样式表', () => {
    expect(read('BypassEmbedPage.tsx')).toContain("import './bypassEmbedPage.css'")
  })

  it('页签传给 Surface 的类有 height: 100%（丢了它页签就塌成一条）', () => {
    const names = surfaceClassNames(read('BypassEmbedPage.tsx'))
    const css = read('bypassEmbedPage.css')
    for (const name of names) {
      const rule = ruleFor(css, name)
      expect(rule, `页签类 ${name} 在 bypassEmbedPage.css 里没有规则`).toBeDefined()
      expect(rule).toContain('height: 100%')
      expect(rule).toContain('min-height: 0')
    }
  })

  it('抽屉传给 Surface 的类也有 height: 100%', () => {
    const names = surfaceClassNames(read('BypassEmbedDrawer.tsx'))
    const css = read('bypassEmbedDrawer.css')
    for (const name of names) {
      const rule = ruleFor(css, name)
      expect(rule, `抽屉类 ${name} 在 bypassEmbedDrawer.css 里没有规则`).toBeDefined()
      expect(rule).toContain('height: 100%')
    }
  })

  it('两处都要能撑满父级：不允许用 auto / 不写高度糊过去', () => {
    for (const [source, cssFile] of [['BypassEmbedPage.tsx', 'bypassEmbedPage.css'], ['BypassEmbedDrawer.tsx', 'bypassEmbedDrawer.css']] as const) {
      const css = read(cssFile)
      for (const name of surfaceClassNames(read(source))) {
        expect(ruleFor(css, name)).not.toContain('height: auto')
      }
    }
  })
})

/**
 * 同源的第二个丢规则（2026-12-05 一起修）：状态块样式原本写在**抽屉**的样式表里，
 * 而页签不 import 抽屉的 CSS —— 页签上的「加载/出错」就没有任何规则（不居中、不铺满）。
 * 判据：组件的样式必须跟着组件走，两个宿主都拿得到。
 */
describe('组件的样式跟着组件走', () => {
  it('BypassEmbedSurface 自己 import 自己的样式表', () => {
    expect(read('BypassEmbedSurface.tsx')).toContain("import './bypassEmbedSurface.css'")
  })

  it('状态块规则在组件样式表里，而不是藏在某一个宿主的样式表里', () => {
    expect(ruleFor(read('bypassEmbedSurface.css'), 'bypass-embed-surface__status')).toContain('height: 100%')
    expect(read('bypassEmbedDrawer.css')).not.toContain('.bypass-embed-surface__status')
  })
})
