import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { allAgentRoles } from '../../../../contracts/agentRoles'
import { ACTOR_RING_FALLBACK, ACTOR_RING_HEX, actorColorOf, actorRingStyleOf } from './zodiacHallActorColors'

/**
 * 头像外圈颜色（用户 2026-12-12）四条守卫：
 * ① 每个 actor 都能取到颜色（12 只 + 写手 + 小弟全覆盖，缺一即红）；
 * ② 同一分组内颜色两两不同（取色落点是角色表，这里按分组核）；
 * ③ 色值只在本文件出现一次（别处再出现同组 hex 即红）；
 * ④ 未启用那两只的圈带降饱和/降透明（改回满饱和即红）。
 */
const HALL_DIR = 'products/market-intelligence/desktop/pages/intelligence/zodiacHall'
const COLOR_FILE = join(HALL_DIR, 'zodiacHallActorColors.ts')

describe('殿头像外圈：每只一色，色值一处', () => {
  it('① 所有角色都能取到颜色，且未配置时回中性灰而不是空', () => {
    expect(actorColorOf('not-a-role')).toBe(ACTOR_RING_FALLBACK)
    for (const role of allAgentRoles) {
      const hex = actorColorOf(role.agentId)
      expect(hex, role.agentId).toMatch(/^#[0-9a-f]{6}$/u)
      if (role.color !== undefined) expect(hex).toBe(ACTOR_RING_HEX[role.color])
    }
  })

  it('② 写手/小弟与主人同色；12 生肖之间两两不同（用户 2026-12-12）', () => {
    const byId = new Map(allAgentRoles.map((role) => [role.agentId, role]))
    for (const role of allAgentRoles) {
      if (role.ownerAgentId === undefined) continue
      const owner = byId.get(role.ownerAgentId)
      expect(role.color, `${role.agentId} 应与主人 ${role.ownerAgentId} 同色`).toBe(owner?.color)
    }
    const zodiac = allAgentRoles.filter((role) => role.ownerAgentId === undefined && role.beastAge !== undefined)
    const colors = zodiac.map((role) => role.color)
    expect(colors).toHaveLength(12)
    expect(new Set(colors).size, `12 生肖颜色重复：${colors.join(',')}`).toBe(12)
  })

  it('③ 色值只出现在 zodiacHallActorColors.ts（别处再写同组 hex 即红）', () => {
    const files = [
      'ZodiacHall.tsx',
      'zodiacHall.css',
      'zodiacHallCardLines.ts'
    ]
    for (const file of files) {
      const text = readFileSync(join(HALL_DIR, file), 'utf8')
      for (const hex of Object.values(ACTOR_RING_HEX)) {
        // 中性灰是 CSS 里的兜底常量，允许出现一次；身份色一个都不许散写。
        if (hex === ACTOR_RING_FALLBACK && file === 'zodiacHall.css') continue
        expect(text.toLowerCase().includes(hex.toLowerCase()), `${file} 里出现了身份色 ${hex}`).toBe(false)
      }
    }
  })

  it('④ 未启用的圈降饱和降透明；启用的是满饱和', () => {
    const live = actorRingStyleOf({ actorKey: 'zodiac-rat', enabled: true })
    const off = actorRingStyleOf({ actorKey: 'zodiac-horse', enabled: false })
    expect(live['--actor-ring-saturate']).toBe('1')
    expect(live['--actor-ring-alpha']).toBe('1')
    expect(Number(off['--actor-ring-saturate'])).toBeLessThan(1)
    expect(Number(off['--actor-ring-alpha'])).toBeLessThan(1)
    // 圈仍在（色值照样给），只是弱化——不是「不画」。
    expect(off['--actor-ring']).toBe(actorColorOf('zodiac-horse'))
  })

  it('⑤ CSS 只用变量画圈，不写身份色；22px 头像尺寸与布局不变', () => {
    const css = readFileSync(join(HALL_DIR, 'zodiacHall.css'), 'utf8')
    const ringRule = css.slice(css.indexOf('头像外圈'))
    expect(ringRule).toContain('var(--actor-ring')
    expect(ringRule).toContain('--actor-ring-saturate')
    // 尺寸不许在这里改大（圈靠 box-shadow，不挤文字）。
    expect(ringRule).not.toMatch(/width:\s*(2[3-9]|[3-9]\d)px/u)
    // 用户 2026-12-12：外圈太粗 → 圈 1px（缝 2px 不动）。改成 2px 圈或更粗即红。
    expect(ringRule).toMatch(/box-shadow:[\s\S]*0 0 0 2px var\(--surface/u)
    expect(ringRule).toMatch(/box-shadow:[\s\S]*0 0 0 3px color-mix/u)
    expect(ringRule, '外圈又变粗了').not.toMatch(/0 0 0 4px color-mix/u)
  })
})
