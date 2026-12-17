import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { builtinSkillResourceRoots, existingPlatformSkillsRoot, PLATFORM_SKILLS_DEV_DIR, PLATFORM_SKILLS_RESOURCE_DIR } from './skillRoots'

/**
 * 内置技能扫描根（用户 2026-12-16）：`resources/skills` 下那两本与祖师爷的两本起卦技能
 * 一起搬进平台技能根。两处基址不同，相对路径必须与打包映射一字不差——
 * 写成两套拼法，装好之后就是「技能清单少了四本」而界面看不出来。
 */
describe('内置技能扫描根：开发与打包两条基址', () => {
  it('开发期 = 仓库根 + platform/ai/agent/skills', () => {
    const roots = builtinSkillResourceRoots({ appPath: '/repo', resourcesPath: '/installed/Resources' })
    expect(roots[0]).toBe(join('/repo', ...PLATFORM_SKILLS_DEV_DIR))
    expect(roots[0]).toBe('/repo/platform/ai/agent/skills')
  })

  it('打包后 = resourcesPath + skills/platform', () => {
    const roots = builtinSkillResourceRoots({ appPath: '/app', resourcesPath: '/installed/Resources' })
    expect(roots[1]).toBe(join('/installed/Resources', ...PLATFORM_SKILLS_RESOURCE_DIR))
    expect(roots[1]).toBe('/installed/Resources/skills/platform')
  })

  it('平台根与产品根并列、互不嵌套', () => {
    expect(PLATFORM_SKILLS_RESOURCE_DIR.join('/')).toBe('skills/platform')
    expect(PLATFORM_SKILLS_RESOURCE_DIR.join('/').startsWith('skills/product/')).toBe(false)
    expect('skills/product'.startsWith(`${PLATFORM_SKILLS_RESOURCE_DIR.join('/')}/`)).toBe(false)
  })

  it('运行时取实际存在的那一条根', () => {
    expect(existingPlatformSkillsRoot({
      appPath: '/repo',
      resourcesPath: '/installed/Resources',
      exists: (path) => path === '/repo/platform/ai/agent/skills'
    })).toBe('/repo/platform/ai/agent/skills')
    expect(existingPlatformSkillsRoot({
      appPath: '/repo',
      resourcesPath: '/installed/Resources',
      exists: (path) => path === '/installed/Resources/skills/platform'
    })).toBe('/installed/Resources/skills/platform')
    expect(existingPlatformSkillsRoot({
      appPath: '/repo',
      resourcesPath: '/installed/Resources',
      exists: () => false
    })).toBeUndefined()
  })
})
