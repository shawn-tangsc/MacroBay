import { describe, expect, it } from 'vitest'

import { BYPASS_PRESETS } from './bypassEmbedPresets.ts'
import { buildRosterPlans } from './bypassEmbedDsBotRoster.ts'
import { readGeneratedBypassRoles } from './bypassEmbedGeneratedRoles.ts'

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

  it('写手/小弟的颜色必须等于主人的颜色（用户 2026-12-12 改口径）', () => {
    const byId = new Map(BYPASS_PRESETS.map((preset) => [preset.id, preset]))
    const owners = new Map(readGeneratedBypassRoles().map((role) => [role.id, role]))
    for (const preset of BYPASS_PRESETS) {
      const generated = owners.get(preset.id)
      const ownerId = (generated as { ownerAgentId?: string } | undefined)?.ownerAgentId
      if (ownerId === undefined) continue
      const owner = byId.get(ownerId)
      if (owner?.color === undefined) continue
      expect(preset.color, `${preset.id} 应与主人 ${ownerId} 同色`).toBe(owner.color)
    }
  })

  it('12 生肖之间颜色两两不同（写手/小弟跟主人，同色是要的）', () => {
    const zodiacColors = BYPASS_PRESETS
      .filter((preset) => /^zodiac-(rat|ox|tiger|rabbit|dragon|snake|horse|goat|monkey|rooster|dog|pig)$/u.test(preset.id))
      .map((preset) => (preset.color ?? '').trim())
      .filter((color) => color !== '')
    expect(zodiacColors).toHaveLength(12)
    expect(new Set(zodiacColors).size, `12 生肖颜色重复：${zodiacColors.join(',')}`).toBe(12)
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
