// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import { CardZodiacMark } from './CardZodiacMark'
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
    // 与唯一表逐字相同：emoji 来自徽记表，干支名来自文案表。
    expect(mark.querySelector('.mi-card-zodiac__glyph')!.textContent).toBe('🐭')
    expect(mark.querySelector('.mi-card-zodiac__name')!.textContent).toBe(zodiacTable['market-state'])
    expect(zodiacTable['market-state']).toBe('子鼠')
  })

  it('maps the seven board cards as the contract says', () => {
    const expected = [
      ['market-state', '🐭', '子鼠'],
      ['fear-greed', '🐯', '寅虎'],
      ['capital', '🐐', '未羊'],
      ['open-interest', '🐶', '戌狗'],
      ['macro-calendar', '🐉', '辰龙'],
      ['news-sentiment', '🐵', '申猴']
    ] as const
    for (const [moduleId, emoji, name] of expected) {
      const container = render(<CardZodiacMark moduleId={moduleId} />)
      const mark = container.querySelector('.mi-card-zodiac')!
      expect(mark.getAttribute('data-zodiac')).toBe(moduleId)
      expect(mark.querySelector('.mi-card-zodiac__glyph')!.textContent).toBe(emoji)
      expect(mark.querySelector('.mi-card-zodiac__name')!.textContent).toBe(name)
      act(() => root!.unmount())
      root = null
      document.body.replaceChildren()
    }
  })

  it('puts the daily briefing badge on the same table', () => {
    const container = render(<CardZodiacMark category="dailyBriefing" />)
    expect(container.querySelector('.mi-card-zodiac__glyph')!.textContent).toBe('🐷')
    expect(container.querySelector('.mi-card-zodiac__name')!.textContent).toBe('亥猪')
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

  it('stays inline with the title and never wraps away from it', () => {
    const source = css()
    expect(source).toMatch(/\.mi-card-zodiac\s*\{[^}]*display:\s*inline-flex/)
    expect(source).toMatch(/\.mi-card-zodiac\s*\{[^}]*white-space:\s*nowrap/)
    expect(source).toMatch(/\.mi-card-zodiac\s*\{[^}]*flex:\s*none/)
  })

  it('gives the stem name a fixed width slot, which is what aligns the four titles', () => {
    expect(css()).toMatch(/\.mi-card-zodiac__name\s*\{[^}]*min-width:/)
  })

  it('drops only the stem name on narrow widths, never the card name', () => {
    const source = css()
    const narrow = source.slice(source.indexOf('@media'))
    expect(narrow).toContain('.mi-card-zodiac__name')
    expect(narrow).toContain('.mi-card-zodiac__separator')
    // 窄档不许出现隐藏标题/卡名的规则（那等于把卡名挤掉）。
    expect(narrow).not.toMatch(/h[1-6]|__title|__heading/)
  })
})
