import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { weMediaDeputyRoles, weMediaLeadRole } from './roles'

const here = dirname(fileURLToPath(import.meta.url))

describe('巳蛇候选初读技能与工具提示', () => {
  it('weMediaLeadRole 挂上 publish-candidate-gate 技能，并提示初读与挑选工具；小弟不挂', () => {
    expect(weMediaLeadRole.skillIds).toContain('publish-candidate-gate-skill-v1')
    expect(weMediaLeadRole.tools).toEqual(expect.arrayContaining([
      'read_post_candidate', 'decide_post_candidate', 'get_post_candidate',
      'list_post_candidates', 'pick_post_candidates'
    ]))
    for (const deputy of weMediaDeputyRoles) {
      expect(deputy.skillIds).not.toContain('publish-candidate-gate-skill-v1')
      expect(deputy.tools).not.toContain('read_post_candidate')
      expect(deputy.tools).not.toContain('list_post_candidates')
      expect(deputy.tools).not.toContain('pick_post_candidates')
    }
  })

  it('技能目录 publish-candidate-gate/SKILL.md 存在', () => {
    expect(existsSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'))).toBe(true)
  })
})
