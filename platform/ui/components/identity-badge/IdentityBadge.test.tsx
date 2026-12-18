// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import { IdentityBadge, IdentityBadgeName, type IdentityBadgeData } from './IdentityBadge'
import { IDENTITY_BADGE_SEPARATOR_KEY, resolveIdentityBadgeText } from './identityBadgeText'

/**
 * 身份徽记（卡标题前那一枚）。
 *
 * 组件不认识「哪只动物配哪个模块」：形状 / emoji / 色 token / 名字 / 头像全是入参。
 * 所以这里的夹具用**中性身份**（`Ab` / `Dw`），一枚干支名都不写——写进来就等于把产品数据
 * 带进平台（人设名与生肖表归产品）。
 */
let root: Root | null = null

afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  document.body.replaceChildren()
})

function render(node: React.ReactElement, language: 'zh-CN' | 'en-US' = 'zh-CN'): HTMLElement {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(<ShellLanguageProvider language={language}>{node}</ShellLanguageProvider>))
  return container
}

const IDENTITY: IdentityBadgeData = {
  shape: 'circle',
  emoji: 'D',
  color: '--accent',
  label: 'Ab'
}

describe('IdentityBadge', () => {
  it('draws the frame, the glyph and the name from the props alone', () => {
    const container = render(<IdentityBadge {...IDENTITY} />)
    const mark = container.querySelector('.identity-badge')!
    expect(mark.getAttribute('data-shape')).toBe('circle')
    expect(mark.querySelector('.identity-badge__glyph')!.textContent).toBe('D')
    expect(mark.querySelector('.identity-badge__name')!.textContent).toBe('Ab')
    expect(mark.getAttribute('aria-hidden')).toBe('true')
  })

  it('replaces the glyph with the avatar image when one is given', () => {
    const container = render(<IdentityBadge {...IDENTITY} avatarUrl="/avatar.png" />)
    const glyph = container.querySelector('.identity-badge__glyph')!
    expect(glyph.querySelector('img')!.getAttribute('src')).toBe('/avatar.png')
    // 图与字叠着会挤：有头像时字形不再画。
    expect(glyph.textContent).toBe('')
  })

  it('injects the colour as a token, never as a colour value', () => {
    const container = render(<IdentityBadge {...IDENTITY} />)
    // 不注入就退回 `var(--border)`，这一枚色等于没用。
    expect((container.querySelector('.identity-badge') as HTMLElement).style.getPropertyValue('--identity-badge-color'))
      .toBe('var(--accent)')
  })

  it('keeps the card-head hook so the call site can order the row', () => {
    const container = render(<IdentityBadge {...IDENTITY} glyphOnly />)
    const mark = container.querySelector('.identity-badge')!
    expect(mark.hasAttribute('data-card-head-mark')).toBe(true)
    // 只画头像时名字与分隔符交给标题行，这里不许再画一遍。
    expect(mark.querySelector('.identity-badge__name')).toBeNull()
    expect(mark.querySelector('.identity-badge__separator')).toBeNull()
  })

  it('merges the mount class instead of replacing its own', () => {
    const container = render(<IdentityBadge {...IDENTITY} className="card-head-mark" />)
    const mark = container.querySelector('.identity-badge')!
    expect(mark.className).toContain('identity-badge')
    expect(mark.className).toContain('card-head-mark')
  })

  it('draws nothing at all when there is no glyph and no name', () => {
    // 「判不出来源」不许用空头像位充数：三样都空时整枚不出现。
    const container = render(<IdentityBadge shape="dashed" emoji="" color="--accent" label="" />)
    expect(container.querySelector('.identity-badge')).toBeNull()
  })

  it('renders the name fragment for the title row, without a frame and without aria-hidden', () => {
    const container = render(<IdentityBadgeName {...IDENTITY} />)
    expect(container.querySelector('.identity-badge')).toBeNull()
    const name = container.querySelector('.identity-badge__name')!
    expect(name.textContent).toBe('Ab')
    // 标题读出来就是「身份名 · 标题」，与视觉一致：这段不许被 aria-hidden。
    expect(name.closest('[aria-hidden="true"]')).toBeNull()
  })

  it('takes the separator from its own table in both languages', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      const container = render(<IdentityBadge {...IDENTITY} />, language)
      expect(container.querySelector('.identity-badge__separator')!.textContent)
        .toBe(resolveIdentityBadgeText(language, IDENTITY_BADGE_SEPARATOR_KEY))
      expect(resolveIdentityBadgeText(language)).not.toBe('')
    }
    // 前后各一个空格：flex item 会裁掉首尾空白，值里必须有这段空白。
    expect(resolveIdentityBadgeText('zh-CN')).toBe(' · ')
  })
})

/**
 * 结构守卫：徽记必须与标题**同一行**、**占固定尺寸位**。
 *
 * 这三条是「就在标题前面加、别动布局」的可判定形式：写成新的 `display:block` 行、
 * 让身份名自由伸缩（左缘参差）、或把框做成跟字号走的相对尺寸，都在这三条里红。
 */
describe('the mark keeps the title row and the left edge', () => {
  const css = (): string => readFileSync(resolve(process.cwd(), 'platform/ui/components/identity-badge/identityBadge.css'), 'utf8')

  it('is an inline, non-shrinking row that never wraps away from the title', () => {
    const source = css()
    expect(source).toMatch(/\.identity-badge\s*\{[^}]*display:\s*inline-flex/)
    expect(source).toMatch(/\.identity-badge\s*\{[^}]*flex:\s*none/)
    expect(source).toMatch(/\.identity-badge\s*\{[^}]*align-items:\s*center/)
  })

  it('fixes the frame at 22px instead of letting it follow the title size', () => {
    const source = css()
    const block = source.slice(source.indexOf('.identity-badge__glyph {'), source.indexOf('}', source.indexOf('.identity-badge__glyph {')))
    expect(block).toContain('width: 22px')
    expect(block).toContain('height: 22px')
    expect(block).toContain('border: 1px solid')
    // 相对字号那版（1.6em）会让 13px 的卡是 20.8px、14px 的卡是 22.4px —— 旧口径作废。
    expect(block).not.toContain('em;')
  })

  it('gives the name the very same type as the title: no size, weight or colour of its own', () => {
    const source = css()
    const start = source.indexOf('.identity-badge__name {')
    const block = source.slice(start, source.indexOf('}', start))
    expect(block).not.toContain('font-size')
    expect(block).not.toContain('font-weight')
    expect(block).not.toContain('color')
    expect(block).toContain('white-space: nowrap')
  })

  it('keeps the separator spaces by declaring `pre`, not by editing the shared table', () => {
    const source = css()
    const start = source.indexOf('.identity-badge__separator {')
    expect(source.slice(start, source.indexOf('}', start))).toContain('white-space: pre')
  })

  it('ships the three frame shapes the identity data declares', () => {
    const source = css()
    expect(source).toContain("[data-shape='square']")
    expect(source).toContain("[data-shape='dashed']")
    // 判不出来源那一档是虚线圈，不是空框：虚线的边框必须真画出来。
    expect(source).toMatch(/\[data-shape='dashed'\][^{]*\{[^}]*border-style:\s*dashed/)
  })
})
