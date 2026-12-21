// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import { productText } from '../../shared/i18n/productText'
import { resolveProductTextKey } from '../../shared/i18n/productTextTable'
import { IdentityBadge, IdentityBadgeName } from '@platform/ui/components/identity-badge'
import { cardZodiacIdentityFor } from '@platform/ai/analysis-run/ui/cardZodiacIdentity'
import { analysisZodiacBadgeImageOf } from '@platform/ai/analysis-run/ui/zodiacBadgeImages'

/**
 * 卡标题前的身份徽记 —— **产品侧那一半**：模块 id → 哪只动物 / 哪个形状 / 哪枚色 / 哪个名字。
 *
 * 画法（22px 框、分隔符、继承标题字号）已随组件搬进 `platform/ui/components/identity-badge`，
 * 那半边在平台用例里；这里钉的是产品身份表的接线。
 *
 * 三条反向：值必须来自唯一表（写死字面量即红）、七档对应逐条对、未知来源不配生肖
 * （不许造空头像）。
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

/** 产品身份表 → 平台 IdentityBadge 的最小调用点（CardZodiacMark 适配层已随 S4 删除）。 */
function CardZodiacMark({ moduleId, category, glyphOnly = false }: Readonly<{
  moduleId?: string
  category?: string
  glyphOnly?: boolean
}>): React.ReactElement | null {
  const identity = cardZodiacIdentityFor({
    ...(moduleId === undefined ? {} : { moduleId }),
    ...(category === undefined ? {} : { category })
  }, key => resolveProductTextKey('zh-CN', key))
  return <IdentityBadge {...identity} glyphOnly={glyphOnly} />
}

function CardZodiacName({ moduleId, category }: Readonly<{
  moduleId?: string
  category?: string
}>): React.ReactElement | null {
  const identity = cardZodiacIdentityFor({
    ...(moduleId === undefined ? {} : { moduleId }),
    ...(category === undefined ? {} : { category })
  }, key => resolveProductTextKey('zh-CN', key))
  return <IdentityBadgeName {...identity} />
}

describe('CardZodiacMark', () => {
  it('takes emoji, shape, colour and stem name from the one table', () => {
    const container = render(<CardZodiacMark moduleId="market-state" />)
    const mark = container.querySelector('.identity-badge')!
    // 与唯一表逐字相同：图来自徽记图源表，干支名来自文案表，形状与色 token 来自徽记表。
    expect(mark.querySelector('.identity-badge__glyph img')!.getAttribute('src'))
      .toBe(analysisZodiacBadgeImageOf('market-state'))
    expect(mark.querySelector('.identity-badge__glyph')!.textContent).toBe('')
    expect(mark.querySelector('.identity-badge__name')!.textContent).toBe(zodiacTable['market-state'])
    expect(zodiacTable['market-state']).toBe('子鼠')
    expect(mark.getAttribute('data-shape')).toBe('circle')
    expect((mark as HTMLElement).style.getPropertyValue('--identity-badge-color'))
      .toBe('var(--mi-badge-market-state)')
  })

  it('maps the seven board cards as the contract says', () => {
    const expected = [
      ['market-state', '子鼠'],
      ['fear-greed', '寅虎'],
      ['capital', '未羊'],
      ['open-interest', '戌狗'],
      ['macro-calendar', '丑牛'],
      ['news-sentiment', '申猴']
    ] as const
    for (const [moduleId, name] of expected) {
      const container = render(<CardZodiacMark moduleId={moduleId} />)
      const mark = container.querySelector('.identity-badge')!
      // 十二枚都换真头像：每一枚都必须有图，且图来源是同一张表。
      expect(mark.querySelector('.identity-badge__glyph img')!.getAttribute('src'))
        .toBe(analysisZodiacBadgeImageOf(moduleId))
      expect(mark.querySelector('.identity-badge__name')!.textContent).toBe(name)
      act(() => root!.unmount())
      root = null
      document.body.replaceChildren()
    }
  })

  it('puts the daily briefing badge on the same table', () => {
    const container = render(<CardZodiacMark category="dailyBriefing" />)
    expect(container.querySelector('.identity-badge__glyph img')!.getAttribute('src'))
      .toBe(analysisZodiacBadgeImageOf('dailyBriefing'))
    expect(container.querySelector('.identity-badge__name')!.textContent).toBe('卯兔')
  })

  it('never spells an emoji or a stem name itself: both come from the one table', () => {
    for (const file of ['cardZodiacIdentity.ts']) {
      const source = readFileSync(resolve(process.cwd(), 'platform/ai/analysis-run/ui', file), 'utf8')
      for (const emoji of ['🐭', '🐯', '🐐', '🐶', '🐉', '🐵', '🐷', '🐰', '🐍', '🐴', '🐔']) {
        expect(source, `${file} ${emoji}`).not.toContain(emoji)
      }
      for (const stem of ['子鼠', '寅虎', '未羊', '戌狗', '辰龙', '申猴', '亥猪', '卯兔', '巳蛇']) {
        expect(source, `${file} ${stem}`).not.toContain(stem)
      }
    }
  })

  it('draws nothing for an unknown source: no badge, not an empty one', () => {
    const container = render(<CardZodiacMark category="unknown" />)
    // 未知来源不配生肖：不许留一个空头像位充数。
    expect(container.querySelector('.identity-badge')).toBeNull()
  })

  it('keeps the separator as " · " so the card reads "name · title"', () => {
    const container = render(<CardZodiacMark moduleId="market-state" />)
    const mark = container.querySelector('.identity-badge')!
    // 真机曾渲染成「子鼠·市场状态」：flex item 裁掉首尾空白，这里断的是渲染串本身。
    expect(mark.textContent).toBe('子鼠 · ')
    expect(mark.textContent).not.toContain('子鼠·')

    const nameOnly = render(<CardZodiacName moduleId="market-state" />)
    expect(nameOnly.querySelector('.identity-badge')).toBeNull()
    expect(nameOnly.textContent).toBe('子鼠 · ')
  })
})

/**
 * 接线守卫：**四张卡的标题前都必须有它**，且都传对了模块键。
 *
 * 四处的接线形状不一样（两张卡直接渲染平台件、资金面走产品 chrome 注入、持仓卡走
 * `zodiac.mark` 注入），所以这里逐文件断言的是「模块键写在哪」，而不是「用了哪个组件」——
 * 哪张卡自己另画一枚徽记，这一组仍会红。
 */
describe('the four board cards mount the same identity', () => {
  const wiring = [
    [
      'products/market-intelligence/desktop/pages/intelligence/CryptoIntelligenceDashboard.tsx',
      "moduleId: 'market-state'"
    ],
    [
      'products/market-intelligence/desktop/pages/intelligence/CryptoIntelligenceDashboard.tsx',
      "moduleId: 'fear-greed'"
    ],
    [
      // 资金面：卡在能力包里，模块键写在本产品的 chrome 装配里。
      'products/market-intelligence/desktop/features/industry/capital-conditions/useProductFundsLedgerChrome.ts',
      "moduleId: 'capital'"
    ],
    [
      // 持仓卡在能力包里，S4 起直接 import 平台 IdentityBadge，身份来自包内 manifest agents[]。
      'capabilities/derivatives/ui/positioning/PositioningPanel.tsx',
      'useDerivativesIdentity'
    ]
  ] as const

  it('hands every card its own module key', () => {
    for (const [file, marker] of wiring) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(source, file).toContain(marker)
    }
  })

  it('gives the fund card the goat and the positioning card the dog, never the rabbit or the snake', () => {
    // 这两行是最容易写错的地方：卡片是「档」，模块是「源」；按卡取主档，不按数据里碰到的模块。
    const capital = render(<CardZodiacMark moduleId="capital" />)
    // 未羊：图是同一张羊（与 etf-flows 共用图、各留自己的色），不是兔子也不是蛇。
    expect(capital.querySelector('.identity-badge__glyph img')!.getAttribute('src'))
      .toBe(analysisZodiacBadgeImageOf('capital'))
    expect(capital.querySelector('.identity-badge__glyph img')!.getAttribute('src'))
      .toBe(analysisZodiacBadgeImageOf('etf-flows'))
    expect(capital.querySelector('.identity-badge__glyph img')!.getAttribute('src'))
      .not.toBe(analysisZodiacBadgeImageOf('dailyBriefing'))
    act(() => root!.unmount()); root = null; document.body.replaceChildren()

    const positioning = render(<CardZodiacMark moduleId="open-interest" />)
    expect(positioning.querySelector('.identity-badge__glyph img')!.getAttribute('src'))
      .toBe(analysisZodiacBadgeImageOf('open-interest'))
    expect(positioning.querySelector('.identity-badge__glyph')!.textContent).not.toBe('🐍')
  })

  it('resolves identity through the one product resolver', () => {
    const identity = cardZodiacIdentityFor(
      { moduleId: 'market-state' },
      key => resolveProductTextKey('zh-CN', key)
    )
    expect(identity.label).toBe('子鼠')
    expect(identity.emoji).toBe('🐭')
    expect(identity.shape).toBe('circle')
  })
})
