import { describe, expect, it } from 'vitest'

import {
  TOOL_SCOPE_BUILTIN_SKILL_NAMES,
  TOOL_SCOPE_KEPT_GLOBAL_SKILLS,
  computeToolScopeSkillPlans,
  isToolScopeSkillName
} from './dshToolScopeSkills.ts'

// 与真机相同结构的已知集合：48 本 ~/.agents/skills（6 本保留 + 42 本 superpowers）+ 12 本内置。
const userSkills = [
  ...TOOL_SCOPE_KEPT_GLOBAL_SKILLS,
  ...Array.from({ length: 42 }, (_, index) => `superpower-skill-${index}`)
]
const known = [...userSkills, ...TOOL_SCOPE_BUILTIN_SKILL_NAMES, 'bad skill name']

describe('剪固定前缀 G5：技能目录白名单（阻断 1 修订）', () => {
  const plans = computeToolScopeSkillPlans({
    knownSkills: known,
    roles: [
      {
        roleId: 'zodiac-snake',
        mountedSkills: ['publish-angle', 'publish-write', 'publish-review', 'plain-speech'],
        namedSkills: ['publish-write'],
        skillDirs: ['publish-angle', 'publish-write', 'publish-review', 'plain-speech']
      },
      {
        roleId: 'publish-writer-bailin',
        mountedSkills: ['publish-angle'],
        skillDirs: ['publish-angle', 'plain-speech']
      }
    ]
  })

  it('excluded 恰为 12 本内置 + 42 本非保留用户技能（54 名）；6 本全局保留不在 excluded', () => {
    const snake = plans.roles['zodiac-snake']!
    expect(snake.excluded).toHaveLength(54)
    for (const name of TOOL_SCOPE_KEPT_GLOBAL_SKILLS) {
      expect(snake.allowed).toContain(name)
      expect(snake.excluded).not.toContain(name)
    }
    for (const name of TOOL_SCOPE_BUILTIN_SKILL_NAMES) {
      expect(snake.excluded).toContain(name)
    }
  })

  it('能力库技能 / 角色 skillDirs 不在 known 时，不进 excluded（运行期新挂仍可见、可按名加载）', () => {
    const snake = plans.roles['zodiac-snake']!
    for (const name of ['publish-angle', 'publish-write', 'publish-review', 'plain-speech', 'capability-map']) {
      expect(snake.allowed).not.toContain(name)
      expect(snake.excluded).not.toContain(name)
    }
    const bailin = plans.roles['publish-writer-bailin']!
    expect(bailin.excluded).not.toContain('publish-angle')
    expect(bailin.excluded).not.toContain('plain-speech')
  })

  it('非法技能名不参与 excluded（写进去会让 preset 激活失败），单独报告', () => {
    expect(isToolScopeSkillName('plain-speech')).toBe(true)
    expect(isToolScopeSkillName('bad skill name')).toBe(false)
    expect(plans.roles['zodiac-snake']!.excluded).not.toContain('bad skill name')
    expect(plans.invalidKnownSkills).toEqual(['bad skill name'])
  })

  it('文本点名的内置技能保持可加载（其余内置仍排除）', () => {
    const plan = computeToolScopeSkillPlans({
      knownSkills: [...TOOL_SCOPE_KEPT_GLOBAL_SKILLS, ...TOOL_SCOPE_BUILTIN_SKILL_NAMES],
      roles: [{ roleId: 'r', namedSkills: ['office'] }]
    }).roles.r!
    expect(plan.allowed).toContain('office')
    expect(plan.excluded).not.toContain('office')
    expect(plan.excluded).toContain('dsh-doc')
    expect(plan.excluded).toHaveLength(11)
  })

  it('未知 allowed 名字不凭空进入 excluded；excluded 是稳定排序', () => {
    const one = computeToolScopeSkillPlans({
      knownSkills: ['ai-output-no-gating', 'office', 'some-user-skill'],
      roles: [{ roleId: 'r', mountedSkills: ['plain-speech', 'not-there'], namedSkills: ['office'] }]
    }).roles.r!
    expect(one.allowed).toEqual(['ai-output-no-gating', 'office'])
    expect(one.excluded).toEqual(['some-user-skill'])
    expect([...one.excluded].sort()).toEqual(one.excluded)
  })
})
