import { describe, expect, it } from 'vitest'

import { BYPASS_PRESETS } from './bypassEmbedPresets.ts'
import {
  DATA_HANDBOOK_MARKER,
  buildDataCommonSense,
  buildDataHandbook,
  buildRoleReadingLines
} from './bypassEmbedDataHandbook.ts'
import { readGeneratedBypassRoles, readGeneratedReadCapabilities } from './bypassEmbedGeneratedRoles.ts'
import { buildRosterPlans, buildChiefInstructions } from './bypassEmbedDsBotRoster.ts'
import { buildChannelBotInstructions } from './bypassEmbedDsBotRosterInputs.ts'

/**
 * 「数据常识」四条守卫（Chief 2026-12-11）：
 * ① 地图里出现的每个工具名必须存在于能力目录（在这里＝生成物里的只读能力集）；
 * ② 每个 bot 的 instructions 里必须有这段（缺即红）；
 * ③ 每只「你这块怎么读」的工具名必须是**它自己** tools 的子集（越界即红——写了取不到的工具最糟）；
 * ④ 六只手上有关键数据的（子鼠/丑牛/寅虎/辰龙/未羊/戌狗）自己那段不许空。
 */

const SIX_KEY_DATA_AGENTS = ['zodiac-rat', 'zodiac-ox', 'zodiac-tiger', 'zodiac-dragon', 'zodiac-goat', 'zodiac-dog'] as const
const TOOL_IN_TEXT = /mcp__macrobay__([a-z0-9_]+)/gu
/** 平台自己的工具（不是产品只读能力）：`ask_bot` 是派活用，能力目录里没有它，断言时排除。 */
const PLATFORM_TOOLS = new Set(['ask_bot'])
/** 「你这块怎么读」那一段的起头（用它切段，避免把上面「怎么取」那句里的同一句话切进来）。 */
const READING_HEADER = '你这块怎么读（工具名 + 参数 → 返回什么）：'

const toolsIn = (text: string): string[] => [...text.matchAll(TOOL_IN_TEXT)].map((match) => match[1]!)

describe('数据常识（每个 bot 必知）', () => {
  it('生成物在：只读能力与角色表都读得到（读不到就不注入，这里先红）', () => {
    expect(readGeneratedReadCapabilities().length).toBeGreaterThan(30)
    expect(readGeneratedBypassRoles().length).toBeGreaterThan(0)
  })

  it('地图里出现的工具名全部存在于只读能力目录', () => {
    const known = new Set(readGeneratedReadCapabilities().map((capability) => capability.id))
    const handbook = buildDataHandbook()
    expect(handbook).toContain(DATA_HANDBOOK_MARKER)
    // 通用段只列「谁最清楚」，不写工具名也可以；一旦写了，就必须真在目录里。
    for (const tool of toolsIn(handbook)) {
      if (PLATFORM_TOOLS.has(tool)) continue
      expect(known.has(tool), tool).toBe(true)
    }
    // 每只自己那段写的工具同样必须存在。
    for (const role of readGeneratedBypassRoles()) {
      for (const tool of toolsIn(buildRoleReadingLines(role.tools))) {
        expect(known.has(tool), `${role.name}:${tool}`).toBe(true)
      }
    }
  })

  it('每个 bot 的 instructions 里都有这段（20 只 + 祖师爷 + 小道童）', () => {
    const plans = buildRosterPlans({ sharedWriting: '' })
    expect(plans.length).toBeGreaterThan(0)
    for (const plan of plans) {
      expect(plan.instructions, plan.id).toContain(DATA_HANDBOOK_MARKER)
      expect(plan.instructions, plan.id).toContain('取不到就说清哪一块取不到')
    }
    expect(buildChannelBotInstructions({ sharedWriting: '' })).toContain(DATA_HANDBOOK_MARKER)
    expect(buildChiefInstructions({ sharedWriting: '' })).toContain(DATA_HANDBOOK_MARKER)
  })

  it('每只「你这块怎么读」的工具名是它自己 tools 的子集，不越界', () => {
    const plans = new Map(buildRosterPlans({ sharedWriting: '' }).map((plan) => [plan.id, plan.instructions]))
    for (const preset of BYPASS_PRESETS) {
      const instructions = plans.get(preset.id)
      if (instructions === undefined) continue
      // 「你这块怎么读」那段里出现的工具，必须是这只自己的工具（写工具、别人的工具都不许写）。
      const section = instructions.includes(READING_HEADER) ? instructions.split(READING_HEADER)[1] ?? '' : ''
      const own = new Set(preset.tools ?? [])
      for (const tool of toolsIn(section)) {
        expect(own.has(tool), `${preset.id} 写了不该有的工具 ${tool}`).toBe(true)
      }
    }
  })

  it('六只手上有关键数据的，各自那段都不空、且带必填参数与返回字段', () => {
    for (const agentId of SIX_KEY_DATA_AGENTS) {
      const preset = BYPASS_PRESETS.find((candidate) => candidate.id === agentId)
      expect(preset, agentId).toBeDefined()
      const section = buildRoleReadingLines(preset!.tools ?? [])
      expect(section.length, agentId).toBeGreaterThan(20)
      expect(section).toContain('必填参数')
      expect(section).toContain('返回')
      // 全段（通用 + 自己）也是非空的一整份。
      expect(buildDataCommonSense(preset!.tools ?? []).length).toBeGreaterThan(200)
    }
  })

  it('没有工具的角色不注入空壳段落（宁可没有，也不写半份清单）', () => {
    expect(buildRoleReadingLines([])).toBe('')
    expect(buildDataCommonSense([])).toBe(buildDataHandbook())
  })
})
