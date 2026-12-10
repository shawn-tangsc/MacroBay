import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { marketIntelligenceSkills } from '../../contracts/agentSkills'
import { CALENDAR_EVIDENCE_SCOUT_AGENT_ID, marketIntelligenceAgents } from '../../contracts/productAgents'
import { intelligenceAgentCapabilities } from '../../service/intelligence/agent-capabilities/capabilityCatalog'
import { createProductAgentSeed } from './calendarEvidenceScout'

/**
 * 日历取证员（用户 2026-12-10 定：取证改成一次一条、零上下文的一次性任务）。
 *
 * 三条硬约束，删任一即红：
 * 1. **只读**：工具清单里没有任何写库/写文件能力（在清单里加一个写工具 → 红）；
 * 2. **三条禁令**：instructions 里「不带历史 / 不猜 / 不写库」都在（删一条 → 红）；
 * 3. **与解读是两个 profile**：这份取证的 id 与丑牛的发布后解读不是同一个（合并即红）。
 */
const SKILLS_DIR = join(import.meta.dirname, '..', 'skills')
const SCOUT_SKILL_ID = 'calendar-evidence-scout-skill-v1'

const registration = marketIntelligenceAgents.find((agent) => agent.id === CALENDAR_EVIDENCE_SCOUT_AGENT_ID)

describe('日历取证员（一次性、零上下文）', () => {
  it('is registered with its own id and its own skill — never the interpretation profile', () => {
    expect(CALENDAR_EVIDENCE_SCOUT_AGENT_ID).toBe('calendar-evidence-scout')
    // 与「发布后解读」是两个 profile：不是丑牛本体（zodiac-ox），也不是宏观事件分析师。
    expect(CALENDAR_EVIDENCE_SCOUT_AGENT_ID).not.toBe('zodiac-ox')
    expect(CALENDAR_EVIDENCE_SCOUT_AGENT_ID).not.toBe('macro-event-analyst')
    expect(registration, '取证员没在产品清单里注册').toBeDefined()
    expect(registration!.skillIds).toEqual([SCOUT_SKILL_ID])
    expect(registration!.skillIds).not.toContain('ox-macro-event-analysis-skill-v1')

    // 一次性任务：不随启动建常驻 bot；技能真的注册过，文件也在。
    expect(registration!.seedOnStartup).toBe(false)
    expect(marketIntelligenceSkills.map((skill) => skill.id)).toContain(SCOUT_SKILL_ID)
    expect(existsSync(join(SKILLS_DIR, 'calendar-evidence-scout', 'SKILL.md'))).toBe(true)

    const seed = createProductAgentSeed([], { language: 'zh-CN' })
    expect(seed.agents).toHaveLength(1)
    expect(seed.agents![0]!.id).toBe(CALENDAR_EVIDENCE_SCOUT_AGENT_ID)
    expect(seed.agentSkills!.map((skill) => [skill.agentId, skill.skillId]))
      .toEqual([[CALENDAR_EVIDENCE_SCOUT_AGENT_ID, SCOUT_SKILL_ID]])
    // 与解读那份的配置档也不是同一个：合并成一个 profile 即红。
    expect(seed.agents![0]!.configuration?.configProfileId).toBe('calendar-evidence-scout-v1')
    expect(seed.agents![0]!.configuration?.dataAccessProfileId).toBe('calendar-evidence-scout-v1')
  })

  it('gives the scout read-only tools only — no database or file writing', () => {
    const kinds = new Map(intelligenceAgentCapabilities.map((entry) => [entry.id as string, entry.kind as string]))
    expect(registration!.toolIds).toEqual(['search_release_value'])
    for (const toolId of registration!.toolIds!) {
      // 能力目录的闭集判据：只许 read。写工具进来（如 operate_intelligence_source）当场红。
      expect(kinds.get(toolId), `取证员被给了非只读工具 ${toolId}`).toBe('read')
    }
    // 工具包本身也只读：模型拿不到写库/写文件的执行面。
    const seed = createProductAgentSeed([], { language: 'zh-CN' })
    expect(seed.agentProductToolPackages!.map((pack) => [pack.agentId, pack.permissionMode]))
      .toEqual([[CALENDAR_EVIDENCE_SCOUT_AGENT_ID, 'allow-read-only']])
  })

  it('states the three prohibitions in its instructions, in both languages', () => {
    const zh = createProductAgentSeed([], { language: 'zh-CN' }).agents![0]!.instructions ?? ''
    for (const marker of ['不带历史', '不猜', '不写库']) {
      expect(zh, `取证 instructions 缺「${marker}」`).toContain(marker)
    }
    const en = createProductAgentSeed([], { language: 'en-US' }).agents![0]!.instructions ?? ''
    for (const marker of ['no history', 'never guess', 'never write']) {
      expect(en, `scout instructions missing "${marker}"`).toContain(marker)
    }
    // 输出契约（结构化、不许散文）也必须在 instructions 里，且指向取证那份 skill。
    expect(zh).toContain('JSON')
    expect(zh).toContain('calendar-evidence-scout')
    expect(zh).not.toContain('六个小标题')
  })

  it('defines the structured output contract in its skill, with the same prohibitions', () => {
    const skill = readFileSync(join(SKILLS_DIR, 'calendar-evidence-scout', 'SKILL.md'), 'utf8')
    for (const marker of ['不带历史', '不猜', '不写库']) {
      expect(skill, `skill 文本缺「${marker}」`).toContain(marker)
    }
    // 结构化结果的闭集：查到了 / 页面没有 / 没有官方页 / 没有手段，四态拆开。
    for (const state of ['"state": "found"', '"state": "not-found"', '"state": "no-public-page"', '"state": "no-means"']) {
      expect(skill).toContain(state)
    }
    // 它是取证，不是解读：不许把发布解读那份的骨架拿进来。
    expect(skill).not.toContain('ox-macro-event-analysis')
  })
})
