import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { BYPASS_DATA_GUARD } from '@platform/desktop/main/bypassEmbed/bypassEmbedPresets'

import { renderAnalystSharedWritingBlock } from '../../contracts/analystSharedWriting'
import { marketIntelligenceAgents } from '../../contracts/productAgents'
import { intelligenceAgentCapabilities } from '../../service/intelligence/agent-capabilities/capabilityCatalog'
import {
  INTELLIGENCE_CHIEF_AGENT_ID, INTELLIGENCE_CHIEF_SKILL_IDS, INTELLIGENCE_CHIEF_TOOL_IDS, createProductAgentSeed
} from './intelligenceChief'

/**
 * 观潮参谋（用户 2026-12-05）：**一个**智能体 + 四份技能，不建三个独立智能体。
 *
 * 三条反向（改回即红）：instructions 少了第 1 段护栏句；skillIds 少了四份里任一份；
 * toolIds 里出现写工具（能力目录里不是 `kind: 'read'` 的那些）。
 */
const SKILLS_DIR = join(import.meta.dirname, '..', 'skills')

describe('观潮参谋', () => {
  it('starts its instructions with the platform guardrail, names the four skills, and appends the one shared writing block', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      const instructions = createProductAgentSeed([], { language }).agents![0]!.instructions ?? ''
      // ① 平台统一护栏句：原样在句首（唯一来源是 BYPASS_DATA_GUARD，不手抄）。
      expect(instructions.startsWith(BYPASS_DATA_GUARD), language).toBe(true)
      // ② 一句话 + 指向四份 skill（细节在 SKILL.md，instructions 里不复述）。
      for (const skill of ['daily-review', 'market-trading', 'publish-review', 'market-state']) {
        expect(instructions, `${language} 少了 ${skill}`).toContain(skill)
      }
      // ③ 共用写法：来自 `renderAnalystSharedWritingBlock()`，不在这里抄第二份。
      expect(instructions).toContain(renderAnalystSharedWritingBlock())
    }
  })

  it('mounts exactly the four skills, each with a SKILL.md that exists', () => {
    const seed = createProductAgentSeed([], { language: 'zh-CN' })
    const mounted = seed.agentSkills?.map((entry) => entry.skillId).sort()
    expect(mounted).toEqual([...INTELLIGENCE_CHIEF_SKILL_IDS].sort())
    for (const dir of ['daily-review', 'market-trading', 'publish-review', 'market-state']) {
      expect(existsSync(join(SKILLS_DIR, dir, 'SKILL.md')), dir).toBe(true)
    }
  })

  it('gives only read tools — every tool id is a read capability in the catalog', () => {
    const kinds = new Map(intelligenceAgentCapabilities.map((entry) => [entry.id, entry.kind]))
    expect(INTELLIGENCE_CHIEF_TOOL_IDS.length).toBeGreaterThan(0)
    for (const toolId of INTELLIGENCE_CHIEF_TOOL_IDS) {
      expect(kinds.get(toolId), `${toolId} 不在能力目录里`).toBe('read')
    }
    // 写工具一个都不许给：名字族一眼能认出来的那几类，以及目录里所有非 read 的 id。
    const writeIds = [...kinds].filter(([, kind]) => kind !== 'read').map(([id]) => id)
    for (const writeId of writeIds) expect(INTELLIGENCE_CHIEF_TOOL_IDS as readonly string[]).not.toContain(writeId)
  })

  it('is registered once, with the same skill and tool lists the seed uses', () => {
    const registered = marketIntelligenceAgents.filter((agent) => agent.id === INTELLIGENCE_CHIEF_AGENT_ID)
    expect(registered).toHaveLength(1)
    expect(registered[0]!.skillIds).toEqual([...INTELLIGENCE_CHIEF_SKILL_IDS])
    expect(registered[0]!.toolIds).toEqual([...INTELLIGENCE_CHIEF_TOOL_IDS])
    // 既有四个助手一个都不动（不建三个智能体、也不顺手改别人的字段）。
    expect(marketIntelligenceAgents.map((agent) => agent.id).sort())
      .toEqual(['crypto-market-analyst', 'daily-brief-editor', INTELLIGENCE_CHIEF_AGENT_ID, 'macro-event-analyst', 'news-sentiment-analyst'])
  })
})
