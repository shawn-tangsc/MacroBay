// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import { CardZodiacMark } from './CardZodiacMark'
import { analysisZodiacBadgeImageOf } from './zodiacBadgeImages'
import { productText } from '../../shared/i18n/productText'

/**
 * 卡标题前的生肖徽记（用户 2026-12-04）。
 *
 * 三条反向：值必须来自唯一表（写死字面量即红）、七档对应逐条对、未知来源不配生肖（不许造空头像）。
 */
let root: Root | null = null

afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  document.body.replaceChildren()
})

function render(node: React.ReactElement): HTMLElement {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(<ShellLanguageProvider language="zh-CN">{node}</ShellLanguageProvider>))
  return container
}

const zodiacTable = productText['zh-CN'].pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac

describe('CardZodiacMark', () => {
  it('takes emoji and stem name from the one table, never a literal of its own', () => {
    const container = render(<CardZodiacMark moduleId="market-state" />)
    const mark = container.querySelector('.mi-card-zodiac')!
    // 与唯一表逐字相同：图来自徽记图源表（2026-12-06 起十二枚都换真头像），干支名来自文案表。
    expect(mark.querySelector('.mi-card-zodiac__glyph img')!.getAttribute('src')).toBe(analysisZodiacBadgeImageOf('market-state'))
    // 换图之后框里不再有 emoji 字形（图与字叠着会挤）。
    expect(mark.querySelector('.mi-card-zodiac__glyph')!.textContent).toBe('')
    expect(mark.querySelector('.mi-card-zodiac__name')!.textContent).toBe(zodiacTable['market-state'])
    expect(zodiacTable['market-state']).toBe('子鼠')
  })

  it('maps the seven board cards as the contract says', () => {
    const expected = [
      ['market-state', '子鼠'],
      ['fear-greed', '寅虎'],
      ['capital', '未羊'],
      ['open-interest', '戌狗'],
      ['macro-calendar', '辰龙'],
      ['news-sentiment', '申猴']
    ] as const
    for (const [moduleId, name] of expected) {
      const container = render(<CardZodiacMark moduleId={moduleId} />)
      const mark = container.querySelector('.mi-card-zodiac')!
      expect(mark.getAttribute('data-zodiac')).toBe(moduleId)
      // 十二枚都换真头像：每一枚都必须有图，且图来源是同一张表。
      expect(mark.querySelector('.mi-card-zodiac__glyph img')!.getAttribute('src'))
        .toBe(analysisZodiacBadgeImageOf(moduleId as never))
      expect(mark.querySelector('.mi-card-zodiac__name')!.textContent).toBe(name)
      act(() => root!.unmount())
      root = null
      document.body.replaceChildren()
    }
  })

  it('puts the daily briefing badge on the same table', () => {
    const container = render(<CardZodiacMark category="dailyBriefing" />)
    expect(container.querySelector('.mi-card-zodiac__glyph img')!.getAttribute('src'))
      .toBe(analysisZodiacBadgeImageOf('dailyBriefing'))
    expect(container.querySelector('.mi-card-zodiac__name')!.textContent).toBe('卯兔')
  })

  it('injects the badge colour token, exactly like the timeline badge does', () => {
    const container = render(<CardZodiacMark moduleId="market-state" />)
    const mark = container.querySelector('.mi-card-zodiac') as HTMLElement
    // 不注入就退回 `var(--border)`，十二枚色等于没用。
    expect(mark.style.getPropertyValue('--mi-badge-color')).toBe('var(--mi-badge-market-state)')
  })

  it('never spells an emoji or a stem name itself: both come from the one table', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const source = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/CardZodiacMark.tsx'), 'utf8')
    // 任何一枚生肖 emoji 或任一干支字面量出现在组件里都算第二份真源。
    for (const emoji of ['🐭', '🐯', '🐐', '🐶', '🐉', '🐵', '🐷', '🐰', '🐍', '🐴', '🐔']) {
      expect(source, emoji).not.toContain(emoji)
    }
    for (const stem of ['子鼠', '寅虎', '未羊', '戌狗', '辰龙', '申猴', '亥猪', '卯兔', '巳蛇']) {
      expect(source, stem).not.toContain(stem)
    }
  })

  it('draws nothing for an unknown source: no badge, not an empty one', () => {
    const container = render(<CardZodiacMark category="unknown" />)
    // 未知来源不配生肖（用户 2026-12-03）：不许留一个空头像位充数。
    expect(container.querySelector('.mi-card-zodiac')).toBeNull()
  })
})

/**
 * 接线守卫：**四张卡的标题前都必须有它**，且都传对了分类。
 *
 * 各卡自己手写徽记是这次要避免的事：这里读四个卡的源码，断言它们都用同一个组件、
 * 兜住的是自己那一枚键——删掉任一处的接线即红。
 */
describe('the four board cards mount the same mark', () => {
  const cards = [
    ['cross-asset/CrossAssetStatusHeading.tsx', 'market-state'],
    ['market-sentiment/SentimentOptionsCard.tsx', 'fear-greed'],
    ['capital-conditions/CapitalConditionsPanel.tsx', 'capital'],
    ['positioning/PositioningPanel.tsx', 'open-interest']
  ] as const

  it('gives the fund card the goat and the positioning card the dog, never the rabbit or the snake', () => {
    // 这两行是最容易写错的地方：卡片是「档」，模块是「源」；按卡取主档，不按数据里碰到的模块。
    const capital = render(<CardZodiacMark moduleId="capital" />)
    // 未羊：图是同一张羊（与 etf-flows 共用图、各留自己的色），不是兔子也不是蛇。
    expect(capital.querySelector('.mi-card-zodiac__glyph img')!.getAttribute('src'))
      .toBe(analysisZodiacBadgeImageOf('capital'))
    expect(capital.querySelector('.mi-card-zodiac__glyph img')!.getAttribute('src'))
      .toBe(analysisZodiacBadgeImageOf('etf-flows'))
    expect(capital.querySelector('.mi-card-zodiac__glyph img')!.getAttribute('src'))
      .not.toBe(analysisZodiacBadgeImageOf('dailyBriefing'))
    act(() => root!.unmount()); root = null; document.body.replaceChildren()

    const positioning = render(<CardZodiacMark moduleId="open-interest" />)
    expect(positioning.querySelector('.mi-card-zodiac__glyph img')!.getAttribute('src'))
      .toBe(analysisZodiacBadgeImageOf('open-interest'))
    expect(positioning.querySelector('.mi-card-zodiac__glyph')!.textContent).not.toBe('🐍')
  })

  it('mounts the shared mark in every card, with its own module key', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    for (const entry of cards) {
      const file = entry[0]
      const moduleId = entry[1]
      // 从仓库根解析：happy-dom 环境下 `import.meta.url` 不是 file: URL，用 cwd 最稳。
      const source = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/features/industry', file), 'utf8')
      expect(source, file).toContain('CardZodiacMark')
      expect(source, file).toContain(`moduleId="${moduleId}"`)
    }
  })
})

/**
 * 结构守卫：徽记必须与标题**同一行**、**占固定宽度位**，窄档只收干支名。
 *
 * 这三条是用户点的「就在标题前面加、别动布局」的可判定形式：写成新的 `display:block` 行、
 * 或让干支名自由伸缩（左缘参差）、或窄档把卡名一起收掉，都在这三条里红。
 */
describe('the mark keeps the title row and the left edge', () => {
  const css = () => {
    const { readFileSync } = require('node:fs') as typeof import('node:fs')
    const { resolve } = require('node:path') as typeof import('node:path')
    return readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/cardZodiacMark.css'), 'utf8')
  }

  /** `.mi-card-zodiac__glyph` 那一条规则块：声明都从它读，不扫全文件。 */
  const glyphBlock = (): string => {
    const source = css()
    const start = source.indexOf('.mi-card-zodiac__glyph')
    return source.slice(start, source.indexOf('}', start))
  }

  it('is an inline, non-shrinking row that never wraps away from the title', () => {
    const source = css()
    expect(source).toMatch(/\.mi-card-zodiac\s*\{[^}]*display:\s*inline-flex/)
    expect(source).toMatch(/\.mi-card-zodiac\s*\{[^}]*flex:\s*none/)
    expect(source).toMatch(/\.mi-card-zodiac\s*\{[^}]*align-items:\s*center/)
  })

  it('gives the stem name the very same type as the card name: no size, weight or colour of its own', () => {
    const source = css()
    const block = source.slice(source.indexOf('.mi-card-zodiac__name'), source.indexOf('}', source.indexOf('.mi-card-zodiac__name')))
    // 用户 2026-12-04 真机否掉「小一档、变灰」：身份只靠圆框与 emoji。
    expect(block).not.toContain('font-size')
    expect(block).not.toContain('font-weight')
    expect(block).not.toContain('color')
    expect(block).toContain('white-space: nowrap')
  })

  it('keeps the separator as " · " by preserving its spaces, not by editing the shared table', () => {
    const source = css()
    const block = source.slice(source.indexOf('.mi-card-zodiac__separator'))
    expect(block.slice(0, block.indexOf('}'))).toContain('white-space: pre')
  })

  it('renders the separator with a space on each side', () => {
    const container = render(<CardZodiacMark moduleId="market-state" />)
    const mark = container.querySelector('.mi-card-zodiac') as HTMLElement
    // 真机曾渲染成「子鼠·市场状态」：flex item 会裁掉首尾空白，这里断的是渲染串本身。
    // 2026-12-06 起框里是照片，串里不再有 emoji。
    expect(mark.textContent).toBe(`子鼠 · `)
    expect(mark.textContent).not.toContain('子鼠·')
  })

  it('sizes the badge in fixed px, so it cannot follow each card title’s font size', () => {
    const block = glyphBlock()
    // 用户 2026-12-09 真机：「头像大小也和别人不一样」。根因是 `1.6em` 跟着卡名字号走——
    // 恐惧贪婪卡标题 13px → 20.8px、资金面 14px → 22.4px。框必须固定，十二张卡才一样大。
    expect(block).toMatch(/width:\s*22px/)
    expect(block).toMatch(/height:\s*22px/)
    expect(block).toMatch(/border:\s*1px/)
    // 反向：任何尺寸再写成 em，就等于把「跟着标题档变」这条重新引回来。
    expect(block).not.toMatch(/width:\s*[\d.]+em/)
    expect(block).not.toMatch(/height:\s*[\d.]+em/)
    expect(block).not.toMatch(/border:\s*[\d.]+em/)
    // 只盯**声明**，不盯注释：`font-size:` 这种带冒号的才算设了字号。
    expect(block).not.toMatch(/font-size\s*:/)
    expect(block).not.toMatch(/var\(--mi-badge-box/)
  })

  it('computes the same badge width under any card-title font size', () => {
    // 「跟着字号变」这件事，只有让同一份 CSS 在不同字号下**算一遍**才能证出来。
    // happy-dom 不做真布局，但 `getComputedStyle` 会把 em 解析成 px——所以这里造两个容器，
    // 一个 13px（恐惧贪婪卡）、一个 14px（资金面卡），量同一个类算出来的宽度。
    const sheet = document.createElement('style')
    sheet.textContent = css()
    document.head.append(sheet)
    const widthUnder = (fontSize: string): string => {
      const host = document.createElement('div')
      host.style.fontSize = fontSize
      const glyph = document.createElement('span')
      glyph.className = 'mi-card-zodiac__glyph'
      host.append(glyph)
      document.body.append(host)
      const width = window.getComputedStyle(glyph).width
      host.remove()
      return width
    }
    const thirteen = widthUnder('13px')
    const fourteen = widthUnder('14px')
    expect(thirteen).toBe('22px')
    expect(fourteen).toBe('22px')
    // 这条是「真的换字号也算出 22」的证明：两档必须相同，而不是各自跟着字号变。
    expect(thirteen).toBe(fourteen)
    sheet.remove()
  })

  it('aligns the left edge with the box, not a fixed width on the stem name', () => {
    const source = css()
    const nameBlock = source.slice(source.indexOf('.mi-card-zodiac__name'), source.indexOf('}', source.indexOf('.mi-card-zodiac__name')))
    expect(nameBlock).not.toContain('min-width')
  })

  it('writes no viewport-width fallback: a card is not the viewport', () => {
    // 承载「卡宽」的容器今天不存在；拿视口宽度降级就是一条从未匹配过任何节点的死规则。
    expect(css()).not.toContain('@media')
  })

  it('lets the card name yield with an ellipsis while the badge keeps its box', () => {
    const source = css()
    const name = source.slice(source.indexOf('.mi-card-zodiac__card-name'))
    expect(name).toContain('min-width: 0')
    expect(name).toContain('text-overflow: ellipsis')
    expect(name).toContain('overflow: hidden')
    expect(name).toContain('flex: 0 1 auto')
  })
})

/**
 * 240 宽（看板最窄的卡档）下渲染徽记：结构上卡名与 ⓘ 都必须还在，且徽记自身不换行。
 *
 * happy-dom 没有布局引擎，量不出像素——这条钉的是「结构不塌」：徽记是一个不可缩的组、
 * 卡名是可省略的一侧；真实挤压要真机看（已报给界面设计）。
 */
describe('at the narrowest card width nothing disappears from the DOM', () => {
  it('keeps the badge, the card name and a sibling ⓘ when the box is 240 wide', () => {
    const container = document.createElement('div')
    container.style.width = '240px'
    document.body.append(container)
    root = createRoot(container)
    act(() => root!.render(
      <ShellLanguageProvider language="zh-CN">
        <h2 data-card-title-with-zodiac>
          <CardZodiacMark moduleId="open-interest" />
          <span className="mi-card-zodiac__card-name">永续持仓与资金费率</span>
          <button type="button" aria-label="说明">i</button>
        </h2>
      </ShellLanguageProvider>
    ))
    expect(container.querySelector('.mi-card-zodiac')).not.toBeNull()
    expect(container.querySelector('.mi-card-zodiac__card-name')!.textContent).toBe('永续持仓与资金费率')
    expect(container.querySelector('button[aria-label="说明"]')).not.toBeNull()
  })
})

/**
 * 2026-12-06 20:3x：「帮我把 12 生肖殿的头像都换了」。判据三条：
 * 十二枚徽记都有图、图来自同一张表、判不出来的两档没有图。
 */
describe('十二枚徽记的图源', () => {
  it('covers exactly the twelve badges that carry an animal, and leaves the two unknown tiers out', async () => {
    const { analysisPosterModuleBadges, analysisPosterNonModuleBadges } = await import('./analysisPosterBadges')
    const withAnimal = [
      ...Object.keys(analysisPosterModuleBadges),
      ...Object.entries(analysisPosterNonModuleBadges).filter(([, badge]) => badge.emoji !== '').map(([key]) => key)
    ]
    expect(withAnimal).toHaveLength(12)
    for (const key of withAnimal) {
      expect(analysisZodiacBadgeImageOf(key as never), key).toBeDefined()
    }
    // 判不出来的两档：没有生肖，也不许贴脸。
    expect(analysisZodiacBadgeImageOf('unknown')).toBeUndefined()
    expect(analysisZodiacBadgeImageOf('readerRerun')).toBeUndefined()
  })

  it('renders an image on every card title that has an animal, never the emoji', () => {
    for (const moduleId of ['market-state', 'news-sentiment', 'macro-calendar', 'etf-flows', 'open-interest', 'capital', 'funding-rate', 'fear-greed', 'ust-rates']) {
      const container = render(<CardZodiacMark moduleId={moduleId} />)
      const glyph = container.querySelector('.mi-card-zodiac__glyph')!
      expect(glyph.querySelector('img'), moduleId).not.toBeNull()
      expect(glyph.textContent, moduleId).toBe('')
      act(() => root!.unmount())
      root = null
      document.body.replaceChildren()
    }
  })
})
