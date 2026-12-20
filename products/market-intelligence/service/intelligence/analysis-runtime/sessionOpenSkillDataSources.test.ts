import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { allIntelligenceAgentCapabilities as intelligenceAgentCapabilities } from '../agent-capabilities/capabilityToolCatalog'

/**
 * 盘口这一档「每一问从哪里取数」写死在 skill 里（用户 2026-12-06 17:3x）：
 * 模型不许自由发挥「这次要查什么」，工具名必须是**能力目录里真实存在的只读工具**。
 */
const SKILL = readFileSync(join(import.meta.dirname, '../../../../..', 'capabilities', 'market-open', 'skills', 'session-open', 'SKILL.md'), 'utf8')
const READ_TOOL_IDS: ReadonlySet<string> = new Set(
  intelligenceAgentCapabilities.filter(capability => capability.kind === 'read').map(capability => capability.id)
)

describe('盘口 skill 的取数清单', () => {
  it('lists what each of the five questions takes, and where from', () => {
    for (const question of ['Q1', 'Q2', 'Q3', 'Q4', 'Q5']) {
      expect(SKILL, question).toContain(question)
    }
    // Q4 不许新取数：这一条是用户明确要求的约束，缺了就退回「模型自己决定查什么」。
    expect(SKILL).toContain('只用 Q1–Q3 已引用的读数，不新取')
    expect(SKILL).toContain('不取数')
  })

  it('only names tools that really exist in the capability catalog', () => {
    const named = [...SKILL.matchAll(/`(get_[a-z_]+)`/gu)].map(match => match[1]!)
    expect(named.length).toBeGreaterThan(0)
    for (const name of new Set(named)) {
      expect(READ_TOOL_IDS.has(name), `skill 里点了不存在的工具：${name}`).toBe(true)
    }
  })
})
