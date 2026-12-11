import { describe, expect, it } from 'vitest'

import { BYPASS_PRESETS } from './bypassEmbedPresets'
import { buildRosterPlans } from './bypassEmbedDsBotRoster'
import { readGeneratedBypassRoles } from './bypassEmbedGeneratedRoles'

/**
 * 侧栏颜色（用户 2026-12-11）：不同的小弟/写手要能一眼分开。
 *
 * 三条判据：
 * ① 颜色只从角色表生成物来（平台不手写第二份）；
 * ② 同一分组内两两不同（主人 + 它的小弟/写手）；
 * ③ 只许用平台调色板里的名字，不许自造。
 */
const PALETTE = new Set([
  'deepseek', 'blue', 'violet', 'orange', 'green', 'magenta', 'cyan', 'red', 'yellow',
  'brown', 'gray', 'black', 'aurora', 'charcoal', 'graphite', 'rose', 'sky', 'tangerine', 'cobalt'
])

describe('侧栏颜色：一处派生、同组不重复、只在调色板里', () => {
  it('每只预置的颜色来自角色表生成物（缺省才允许没有）', () => {
    const generated = new Map(readGeneratedBypassRoles().map((role) => [role.id, role.color]))
    for (const preset of BYPASS_PRESETS) {
      const fromTable = generated.get(preset.id)
      if (fromTable === undefined) continue
      expect(preset.color, `${preset.id} 的颜色不是从角色表来的`).toBe(fromTable)
    }
  })

  it('同一分组内颜色两两不同', () => {
    const byGroup = new Map<string, Array<{ id: string; color: string }>>()
    for (const preset of BYPASS_PRESETS) {
      const color = (preset.color ?? '').trim()
      if (color === '') continue
      const group = preset.section ?? preset.name
      const list = byGroup.get(group) ?? []
      list.push({ id: preset.id, color })
      byGroup.set(group, list)
    }
    for (const [group, members] of byGroup) {
      const colors = members.map((entry) => entry.color)
      expect(new Set(colors).size, `${group} 内颜色重复：${colors.join(',')}`).toBe(colors.length)
    }
  })

  it('所有用到的颜色都在平台调色板里', () => {
    for (const preset of BYPASS_PRESETS) {
      const color = (preset.color ?? '').trim()
      if (color === '') continue
      expect(PALETTE.has(color), `${preset.id} 用了调色板外的颜色 ${color}`).toBe(true)
    }
    for (const role of readGeneratedBypassRoles()) {
      const color = (role.color ?? '').trim()
      if (color === '') continue
      expect(PALETTE.has(color), `${role.id} 用了调色板外的颜色 ${color}`).toBe(true)
    }
  })

  it('建 bot 的计划里带的是预置颜色，不是写死的 violet', () => {
    const plans = buildRosterPlans({ sharedWriting: '' })
    const colors = plans.map((plan) => plan.color)
    expect(colors.length).toBeGreaterThan(0)
    expect(new Set(colors).size).toBeGreaterThan(1)
    for (const plan of plans) {
      const preset = BYPASS_PRESETS.find((candidate) => candidate.id === plan.id)
      if (preset?.color === undefined) continue
      expect(plan.color, plan.id).toBe(preset.color)
    }
  })
})
