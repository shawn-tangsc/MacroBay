import { describe, expect, it } from 'vitest'

import { PLATFORM_ROLES } from '@platform/ai/agent/roles/platformRoles'

import { ACTOR_RING_FALLBACK, ACTOR_RING_HEX } from './actorColors'

/**
 * 角色身份色调色板守卫（2026-12-18 最终表）：
 * 14 色互不重复、无灰（C* 下限）、终端底 #0a0815 对比度 ≥4.5、按首页卡序相邻 ΔE ≥34。
 * 反向跑红：把戌狗改回 gray（角色色键由产品身份用例挡，色值改灰由 C* 挡）。
 */
const CARD_ORDER = [
  'aqua',
  'bronze',
  'sky',
  'orange',
  'red',
  'rose',
  'periwinkle',
  'green',
  'brown',
  'yellow',
  'violet',
  'lime',
  'teal',
  'magenta'
] as const

const TERMINAL_BG = '#0a0815'

function rgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '')
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)]
}

function linear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

function contrast(a: string, b: string): number {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x)
  const [hi, lo] = values as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

function lab(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map(linear) as [number, number, number]
  const x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047
  const y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750
  const z = (r * 0.0193339 + g * 0.1191920 + b * 0.9503041) / 1.08883
  const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : ((841 / 108) * t + 4 / 29))
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))]
}

function deltaE(a: string, b: string): number {
  const [l1, a1, b1] = lab(a)
  const [l2, a2, b2] = lab(b)
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2)
}

function chroma(hex: string): number {
  const [, a, b] = lab(hex)
  return Math.hypot(a, b)
}

describe('角色身份色 14 色调色板', () => {
  it('14 个身份色互不重复，且固定角色 color 都在表里', () => {
    expect(Object.keys(ACTOR_RING_HEX)).toHaveLength(14)
    expect(Object.keys(ACTOR_RING_HEX).sort()).toEqual([...CARD_ORDER].sort())
    expect(Object.values(ACTOR_RING_HEX)).toHaveLength(14)
    expect(new Set(Object.values(ACTOR_RING_HEX)).size).toBe(14)
    expect(PLATFORM_ROLES.chief.color).toBe('aqua')
    expect(PLATFORM_ROLES['channel-bot'].color).toBe('bronze')
    expect(ACTOR_RING_HEX[PLATFORM_ROLES.chief.color]).toBeDefined()
    expect(ACTOR_RING_HEX[PLATFORM_ROLES['channel-bot'].color]).toBeDefined()
  })

  it('没有灰/无彩色：14 色 C* 下限 30（戌狗是松石青 C* 35.3，不是灰）', () => {
    for (const key of CARD_ORDER) {
      expect(chroma(ACTOR_RING_HEX[key]!), `${key} 彩度太低，接近灰`).toBeGreaterThanOrEqual(30)
    }
    // 回退色不是身份色，但也不是灰。
    expect(chroma(ACTOR_RING_FALLBACK)).toBeGreaterThan(15)
    expect(ACTOR_RING_FALLBACK).toBe('#7e86a8')
  })

  it('终端底 #0a0815 上 14 色对比度全部 ≥4.5（最低申猴 4.69）', () => {
    for (const key of CARD_ORDER) {
      expect(contrast(ACTOR_RING_HEX[key]!, TERMINAL_BG), `${key}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('按首页卡序相邻 ΔE ≥34', () => {
    const min = CARD_ORDER.slice(0, -1).map((key, index) => {
      const next = CARD_ORDER[index + 1]!
      return deltaE(ACTOR_RING_HEX[key]!, ACTOR_RING_HEX[next]!)
    })
    expect(Math.min(...min)).toBeGreaterThanOrEqual(34)
  })

  it('回退色与 14 个身份色 ΔE 全部 ≥30', () => {
    for (const key of CARD_ORDER) {
      expect(deltaE(ACTOR_RING_FALLBACK, ACTOR_RING_HEX[key]!), `fallback vs ${key}`).toBeGreaterThanOrEqual(30)
    }
  })
})
