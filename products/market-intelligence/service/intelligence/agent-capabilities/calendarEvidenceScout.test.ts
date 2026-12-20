import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { marketIntelligenceSkills } from '@products/market-intelligence/catalogs/agentSkills'
import { marketIntelligenceAgents } from '../../../contracts/productAgents'

/**
 * 日历取证员（用户 2026-12-10 定：取证改成一次一条、零上下文的一次性任务）。
 *
 * C3b-2（架构师 §11.2.4）：产品 manifest 不再登记独立的 `calendar-evidence-scout` agent——
 * 实际在用的是 `event-watch/skills/calendar-evidence-scout` 技能与 `ox-division-fetcher`（铁角）角色。
 * 这里守两件：技能仍注册且文件在；产品 agent 清单里不再有这条退役声明。
 */
const SKILLS_DIR = join(import.meta.dirname, '../../../../../capabilities/event-watch/skills')
const SCOUT_SKILL_ID = 'calendar-evidence-scout-skill-v1'

describe('日历取证员技能与退役声明', () => {
  it('keeps the capability skill registered and removes the retired product agent declaration', () => {
    expect(marketIntelligenceSkills.map((skill) => skill.id)).toContain(SCOUT_SKILL_ID)
    expect(existsSync(join(SKILLS_DIR, 'calendar-evidence-scout', 'SKILL.md'))).toBe(true)
    expect(marketIntelligenceAgents.map((agent) => agent.id)).toEqual(['crypto-market-analyst'])
    expect(marketIntelligenceAgents.map((agent) => agent.id)).not.toContain('calendar-evidence-scout')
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
