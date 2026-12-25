import { describe, expect, it } from 'vitest'

import {
  TOOL_SCOPE_BUILTIN_SKILL_NAMES,
  TOOL_SCOPE_KEPT_GLOBAL_SKILLS,
  computeToolScopeSkillPlans,
  isToolScopeSkillName
} from './dshToolScopeSkills.ts'

const known = [
  ...TOOL_SCOPE_KEPT_GLOBAL_SKILLS,
  ...TOOL_SCOPE_BUILTIN_SKILL_NAMES,
  'news-sentiment-analysis',
  'plain-speech',
  'publish-angle',
  'publish-write',
  'publish-review',
  'capability-map',
  'bad skill name'
]

describe('剪固定前缀 G5：技能目录白名单', () => {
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

  it('excluded = 已知合法技能 − 允许；角色挂载与 6 本全局保留都不在 excluded', () => {
    const snake = plans.roles['zodiac-snake']!
    for (const name of ['publish-angle', 'publish-write', 'publish-review', 'plain-speech']) {
      expect(snake.allowed).toContain(name)
      expect(snake.excluded).not.toContain(name)
    }
    for (const name of TOOL_SCOPE_KEPT_GLOBAL_SKILLS) {
      expect(snake.allowed).toContain(name)
      expect(snake.excluded).not.toContain(name)
    }
    for (const name of TOOL_SCOPE_BUILTIN_SKILL_NAMES) {
      expect(snake.excluded).toContain(name)
    }
    expect(snake.excluded).toContain('capability-map')
    expect(plans.roles['publish-writer-bailin']!.excluded).not.toContain('publish-angle')
    // 白鳞的 skillDirs 里有 plain-speech → 允许；未挂的 publish-write 才是排除项。
    expect(plans.roles['publish-writer-bailin']!.allowed).toContain('plain-speech')
    expect(plans.roles['publish-writer-bailin']!.excluded).not.toContain('plain-speech')
    expect(plans.roles['publish-writer-bailin']!.excluded).toContain('publish-write')
  })

  it('非法技能名不参与 excluded（写进去会让 preset 激活失败），单独报告', () => {
    expect(isToolScopeSkillName('plain-speech')).toBe(true)
    expect(isToolScopeSkillName('bad skill name')).toBe(false)
    expect(plans.roles['zodiac-snake']!.excluded).not.toContain('bad skill name')
    expect(plans.invalidKnownSkills).toEqual(['bad skill name'])
  })

  it('未知 allowed 名字不凭空进入 excluded；excluded 是稳定排序', () => {
    const one = computeToolScopeSkillPlans({
      knownSkills: ['ai-output-no-gating', 'plain-speech', 'office'],
      roles: [{ roleId: 'r', mountedSkills: ['plain-speech', 'not-there'], namedSkills: ['dsh-doc'] }]
    }).roles.r!
    expect(one.allowed).toEqual(['ai-output-no-gating', 'plain-speech'])
    expect(one.excluded).toEqual(['office'])
    expect([...one.excluded].sort()).toEqual(one.excluded)
  })
})
