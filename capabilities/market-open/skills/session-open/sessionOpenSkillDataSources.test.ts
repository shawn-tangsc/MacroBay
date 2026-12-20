import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { marketOpenCapabilityManifest } from '../../capability.manifest'

/**
 * 盘口这一档「每一问从哪里取数」写死在 skill 里（用户 2026-12-06 17:3x）：
 * 模型不许自由发挥「这次要查什么」，工具名必须是酉鸡 agent 在能力声明里真实列出的只读工具。
 *
 * 声明来源：`agents/roles.ts` 的 `tools` → manifest `agents[].tools`；平台生成期校验 agent 的
 * `tools` 必须存在于各能力 entrypoints，所以这里对 manifest 的校验就是对能力目录的校验。
 */
const SKILL = readFileSync(join(import.meta.dirname, 'SKILL.md'), 'utf8')
const DECLARED_TOOLS: ReadonlySet<string> = new Set(
  marketOpenCapabilityManifest.agents.flatMap(agent => agent.tools ?? [])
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

  it('names exactly the tools declared on the rooster agent', () => {
    const named = [...new Set([...SKILL.matchAll(/`((?:get|query)_[a-z_]+)`/gu)].map(match => match[1]!))]
    expect(named.length).toBeGreaterThan(0)
    expect([...named].sort()).toEqual([...DECLARED_TOOLS].sort())
  })
})
