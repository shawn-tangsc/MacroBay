import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 殿样式守卫（用户 2026-12-11：设计样式开发不许自己发挥）。
 *
 * 来源只有两个：v2 原型的样式段（**本目录的版本管理夹具**）与平台既有 token 档位。
 * 殿目录（zodiacHall/**）里出现的 px / hex / rgb 字面量，必须能在来源里找到，否则红。
 * 例外必须登记「值 + 理由」，不许只写值。
 *
 * 为什么原型不直接读 docs-private（2026-12-15）：设计稿在 docs-private 里，而那个目录被 gitignore，
 * 干净检出与 CI 里**永远没有它**——守卫在那里报 ENOENT，等于这条判据只在本地主仓有效。
 * 现在读同目录 `__fixtures__/hall-v2-prototype.style.txt`：它是原型 `<style>` 段的逐字副本（字面量集合与
 * 整份 HTML 逐字相同，63 个），设计改版时必须同笔更新这份夹具。**不是「文件不在就 skip」**：
 * 夹具读不到仍然红，且下面还有一条「夹具不许被清空」的判据。
 */
const HALL_DIR = 'products/market-intelligence/desktop/pages/intelligence/zodiacHall'
const PROTOTYPE = 'products/market-intelligence/desktop/pages/intelligence/zodiacHall/__fixtures__/hall-v2-prototype.style.txt'
/** 供后续核对：设计稿原件（不进 git，只作来源说明）。 */
const PROTOTYPE_ORIGIN = 'docs-private/05-desktop/ui-audit/prototypes/2026-12-10-十二生肖殿-v2.html'

/** 平台既有档位：间距 4/6/8/10/12/16、头像 22、圆角 10/8/6、边框 1 等（README 与 token 表）。 */
const TOKEN_SCALE = new Set(['0', '1', '2', '4', '6', '8', '10', '12', '14', '16', '20', '22', '24', '32', '44', '56'])

/** 例外：值必须带理由（白名单不许只写值）。 */
const ALLOWLIST: ReadonlyArray<{ value: string; reason: string }> = [
  { value: '999px', reason: '圆头像的 pill 形状，原型用 border-radius:50%，等价写法' },
  { value: '2px', reason: '焦点环与 1px 边框叠加的可访问性描边，原型 :focus-visible 同值' }
]

function literalsOf(text: string): string[] {
  const found = new Set<string>()
  for (const match of text.matchAll(/(#[0-9a-fA-F]{3,8})\b/g)) found.add(match[1]!.toLowerCase())
  for (const match of text.matchAll(/\brgba?\([^)]*\)/g)) found.add(match[0]!.replace(/\s+/g, '').toLowerCase())
  for (const match of text.matchAll(/(?<![\w.-])(\d+(?:\.\d+)?)px\b/g)) found.add(`${match[1]}px`)
  return [...found]
}

/**
 * 字号 token 不许带 px 兜底（界面设计 2026-12-15 第 4 条）。
 *
 * `var(--font-meta, 11px)` 里的 `11px` 是**写死字号**：token 缺值时读者看到的是 11，
 * 而不是平台档位（`--font-meta` 现在是 11）。`check:font-size-literals` 只数字面量声明，
 * 认不出 `var()` 兜底里的数，所以这条单独钉。判据是结构（不许有兜底），不是视觉测量。
 *
 * 2026-12-15 复签补一句：行高同样不许带兜底（`var(--line-meta, 1.5)`）——兜底会把「作用域丢了」
 * 静默盖成一个看起来正常的数，和字号是同一种病。两条一起钉，不写只钉字号的半边话。
 */
describe('字号与行高只许用 token，不许带兜底', () => {
  it('殿目录的 CSS 里 0 处 `var(--font-…, <数>px)` 与 `var(--line-…, <数>)`', () => {
    const dir = join(process.cwd(), HALL_DIR)
    const offenders: string[] = []
    for (const file of readdirSync(dir, { recursive: true }) as string[]) {
      if (!file.endsWith('.css')) continue
      // `__fixtures__` 是设计稿的逐字副本（出处材料），不是殿自己的样式，不参与这条判据。
      if (file.startsWith('__fixtures__')) continue
      const text = readFileSync(join(dir, file), 'utf8')
      for (const match of text.matchAll(/var\(--(?:font|line)-[a-z-]+,\s*[\d.]+(?:px)?/gu)) {
        offenders.push(`${file}: ${match[0]}`)
      }
    }
    expect(offenders, '字号 token 带了 px 兜底').toEqual([])
  })
})

describe('殿样式只有一个来源（v2 原型 CSS + 平台 token）', () => {
  it('殿目录里的 px / hex / rgb 都能找到出处；例外必须带理由', () => {
    const prototype = readFileSync(join(process.cwd(), PROTOTYPE), 'utf8')
    const allowed = new Set(literalsOf(prototype))
    // 夹具被清空/截断时不许静默变绿：判据从此没有出处，等于整条守卫失效。
    expect(allowed.size, `夹具字面量太少（${String(allowed.size)}）——原型来源见 ${PROTOTYPE_ORIGIN}`).toBeGreaterThanOrEqual(50)
    for (const entry of ALLOWLIST) {
      expect(entry.reason.trim(), `例外 ${entry.value} 没有理由`).not.toBe('')
      allowed.add(entry.value)
    }
    for (const file of ['zodiacHall.css', 'ZodiacHall.tsx', 'ZodiacHallContainer.tsx']) {
      const source = readFileSync(join(process.cwd(), HALL_DIR, file), 'utf8')
      const violations = literalsOf(source).filter((value) => {
        if (value.endsWith('px')) {
          const number = value.slice(0, -2)
          return !allowed.has(value) && !TOKEN_SCALE.has(number)
        }
        return !allowed.has(value)
      })
      expect(violations, `${file} 出现来源里没有的样式字面量`).toEqual([])
    }
  })
})

describe('12 格照 v2：没有格框、字号/字重按稿', () => {
  const css = readFileSync(join(process.cwd(), HALL_DIR, 'zodiacHall.css'), 'utf8')
  const ruleOf = (selector: string): string => {
    const start = css.indexOf(`${selector} {`)
    expect(start, `找不到规则 ${selector}`).toBeGreaterThanOrEqual(0)
    return css.slice(start, css.indexOf('}', start))
  }

  it('.actor 必须复位按钮 UA 样式：appearance/background 为 none、border/padding 为 0，行高 22', () => {
    const rule = ruleOf('.zodiac-hall__actor')
    expect(rule).toMatch(/appearance:\s*none/u)
    expect(rule).toMatch(/background:\s*none/u)
    expect(rule).toMatch(/border:\s*0/u)
    expect(rule).toMatch(/padding:\s*0/u)
    expect(rule).toContain('height: 22px')
    // 不许出现任何真实底色/边框/圆角（v2 里格子没有框）
    expect(rule).not.toMatch(/background:\s*(var|#|rgb)/u)
    expect(rule).not.toMatch(/border(-width|-radius)?:\s*[1-9]/u)
  })

  it('名字 12 / 500；时刻 11 且次级色；收起是正文次级色不是强调色', () => {
    expect(ruleOf('.zodiac-hall__actor-name')).toMatch(/font-size: var\(--font-body/u)
    expect(ruleOf('.zodiac-hall__actor-name')).toContain('font-weight: 500')
    expect(ruleOf('.zodiac-hall__actor-time')).toMatch(/font-size: var\(--font-meta/u)
    expect(ruleOf('.zodiac-hall__actor-time')).toMatch(/color: var\(--muted-strong/u)
    const collapse = ruleOf('.zodiac-hall__collapse')
    expect(collapse).toMatch(/color: var\(--text-secondary/u)
    expect(collapse).not.toMatch(/color: var\(--accent/u)
  })
})
