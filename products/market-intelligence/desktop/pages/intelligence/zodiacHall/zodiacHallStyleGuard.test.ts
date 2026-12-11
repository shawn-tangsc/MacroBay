import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 殿样式守卫（用户 2026-12-11：设计样式开发不许自己发挥）。
 *
 * 来源只有两个：v2 原型 CSS（docs-private/.../2026-12-10-十二生肖殿-v2.html）与平台既有 token 档位。
 * 殿目录（zodiacHall/**）里出现的 px / hex / rgb 字面量，必须能在来源里找到，否则红。
 * 例外必须登记「值 + 理由」，不许只写值。
 */
const HALL_DIR = 'products/market-intelligence/desktop/pages/intelligence/zodiacHall'
const PROTOTYPE = 'docs-private/05-desktop/ui-audit/prototypes/2026-12-10-十二生肖殿-v2.html'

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

describe('殿样式只有一个来源（v2 原型 CSS + 平台 token）', () => {
  it('殿目录里的 px / hex / rgb 都能找到出处；例外必须带理由', () => {
    const prototype = readFileSync(join(process.cwd(), PROTOTYPE), 'utf8')
    const allowed = new Set(literalsOf(prototype))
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
