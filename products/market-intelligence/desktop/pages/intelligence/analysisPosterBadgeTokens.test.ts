import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { analysisPosterModuleBadges, analysisPosterNonModuleBadges } from './analysisPosterBadges'

/**
 * 十二枚徽记色：**深浅两套都要有值，且同一套里十二个值两两不相同**（用户 2026-11-30 定）。
 *
 * 为什么要「不相同」这一条：`capital` 与 `funding-rate` 曾经都指向 lime、`fear-greed` 与定时盘口
 * 都指向 `--info-mark`——同一个屏里两个来源一个颜色，读者分不出是谁在说，而界面上不会报任何错。
 * 缺色或两枚同色的表现都只是「看着一样」，所以只能靠守卫挡。
 */
const cssPath = fileURLToPath(new URL('./analysisPosterBadges.css', import.meta.url))

/** 徽记表里那十二个 token 名（去掉 `--mi-badge-` 前缀）——表是唯一来源，测试不另抄一份名字。 */
const EXPECTED_KEYS = Object.values({ ...analysisPosterModuleBadges, ...analysisPosterNonModuleBadges })
  .map((badge) => badge.colorToken.replace('--mi-badge-', ''))
  .sort()

function blocks(): Readonly<{ dark: Map<string, string>; light: Map<string, string> }> {
  const css = readFileSync(cssPath, 'utf8')
  const lightStart = css.indexOf(":root[data-theme='light'] :is(")
  expect(lightStart).toBeGreaterThan(0)
  const read = (text: string): Map<string, string> => new Map(
    [...text.matchAll(/--mi-badge-([a-z-]+):\s*(#[0-9a-fA-F]{6})/g)].map((match) => [match[1]!, match[2]!.toLowerCase()])
  )
  return { dark: read(css.slice(0, lightStart)), light: read(css.slice(lightStart)) }
}

describe('analysis poster badge palette', () => {
  it('defines a colour for all twelve badges', () => {
    const { dark } = blocks()
    expect([...dark.keys()].sort()).toEqual(EXPECTED_KEYS)
  })

  it('defines every colour again for the light theme', () => {
    const { light } = blocks()
    expect([...light.keys()].sort()).toEqual(EXPECTED_KEYS)
  })

  it('keeps the twelve colours pairwise distinct in each theme', () => {
    const { dark, light } = blocks()
    for (const [name, palette] of [['dark', dark], ['light', light]] as const) {
      const values = [...palette.values()]
      expect(new Set(values).size, `${name}: 有两枚徽记同色`).toBe(values.length)
    }
  })

  it('names a --mi-badge token from the badge table, never a shared or literal colour', () => {
    const badges = { ...analysisPosterModuleBadges, ...analysisPosterNonModuleBadges } as Record<string, { colorToken: string }>
    for (const [key, badge] of Object.entries(badges)) {
      expect(badge.colorToken, key).toMatch(/^--mi-badge-[a-z-]+$/)
      expect(badge.colorToken).not.toMatch(/#[0-9a-f]{3,8}/i)
    }
  })
})
