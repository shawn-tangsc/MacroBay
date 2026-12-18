import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  CAPABILITY_SKILLS_DEV_DIR,
  CAPABILITY_SKILLS_RESOURCE_DIR,
  duplicateSkillNamesOf,
  listCapabilitySkillsRoots
} from './capabilitySkillsRoots'

/**
 * 能力包技能根（架构师 2026-12-18 契约五条，§4.3「单消费者技能放包内」）。
 *
 * 口径：
 * - 包内布局 `capabilities/<packId>/skills/<skillId>/SKILL.md`；
 * - 开发期扫 `capabilities/*` 下确实有 `skills/` 的包，打包后扫 `resourcesPath/skills/capabilities/*`；
 * - 按 packId 字典序，**每包一个根**（不平铺、不用通配）；
 * - `skillDirs` 里的名字仍是不带前缀的 skill id——挂载按名去重，加前缀等于改 Bot 的技能名。
 */
const treeOf = (dirs: Record<string, readonly string[]>): {
  readdir: (dir: string) => readonly string[]
  exists: (path: string) => boolean
} => ({
  readdir: (dir) => dirs[normalize(dir)] ?? [],
  // 存在的目录 = 表里的键（真正「有 skills/」的空目录由用例显式登记为空数组）
  exists: (path) => Object.keys(dirs).some((dir) => normalize(dir) === normalize(path))
})

const normalize = (path: string): string => path.replace(/\/+$/u, '')
const dirnameOf = (path: string): string => path.slice(0, path.lastIndexOf('/'))

describe('能力包技能根：开发期与打包后', () => {
  it('开发期只收真有 skills/ 的包，按 packId 字典序', () => {
    const tree = treeOf({
      '/repo/capabilities': ['we-media', 'data-sources', 'event-watch'],
      '/repo/capabilities/we-media/skills': [],
      '/repo/capabilities/event-watch/skills': [],
      '/repo/capabilities/data-sources': []
    })
    expect(listCapabilitySkillsRoots({
      packaged: false,
      cwd: '/repo',
      readdir: tree.readdir,
      exists: tree.exists
    })).toEqual(['/repo/capabilities/event-watch/skills', '/repo/capabilities/we-media/skills'])
  })

  it('打包后按 resourcesPath 下的包目录，顺序同开发期', () => {
    const tree = treeOf({
      '/app/resources/skills/capabilities': ['we-media', 'event-watch'],
      '/app/resources/skills/capabilities/we-media': [],
      '/app/resources/skills/capabilities/event-watch': []
    })
    expect(listCapabilitySkillsRoots({
      packaged: true,
      cwd: '/nowhere',
      resourcesPath: '/app/resources',
      readdir: tree.readdir,
      exists: tree.exists
    })).toEqual([
      '/app/resources/skills/capabilities/event-watch',
      '/app/resources/skills/capabilities/we-media'
    ])
  })

  it('没有能力包技能目录时是空表，不是报错', () => {
    const tree = treeOf({ '/repo/capabilities': ['briefing'] })
    expect(listCapabilitySkillsRoots({ packaged: false, cwd: '/repo', readdir: tree.readdir, exists: tree.exists })).toEqual([])
  })

  it('打包后缺 resourcesPath 时退回开发期扫描，不抛', () => {
    const tree = treeOf({
      '/repo/capabilities': ['we-media'],
      '/repo/capabilities/we-media/skills': []
    })
    expect(listCapabilitySkillsRoots({ packaged: true, cwd: '/repo', readdir: tree.readdir, exists: tree.exists }))
      .toEqual(['/repo/capabilities/we-media/skills'])
  })

  it('常量与打包落点一致（skills/capabilities/<packId>）', () => {
    expect(CAPABILITY_SKILLS_DEV_DIR).toBe('capabilities')
    expect(CAPABILITY_SKILLS_RESOURCE_DIR).toBe('skills/capabilities')
  })
})

describe('真实树：技能目录名不许跨根重名', () => {
  it('产品根、各能力包根、共享根之间没有同名 skill 目录（今天）', () => {
    const root = process.cwd()
    const readdir = (dir: string): readonly string[] => {
      try {
        return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
      } catch {
        return []
      }
    }
    const entryOf = (dir: string): readonly string[] => {
      const exists = (path: string): boolean => existsSync(path)
      return readdir(dir).filter((name) => exists(join(dir, name, 'SKILL.md')))
    }
    const productRoots = readdir(join(root, 'products'))
      .map((name) => ({ label: `products/${name}/agents/skills`, dir: join(root, 'products', name, 'agents', 'skills') }))
      .filter((entry) => existsSync(entry.dir))
    const packageRoots = readdir(join(root, 'capabilities'))
      .map((name) => ({ label: `capabilities/${name}/skills`, dir: join(root, 'capabilities', name, 'skills') }))
      .filter((entry) => existsSync(entry.dir))
    const sharedRoot = { label: 'capabilities/shared-skills', dir: join(root, 'capabilities', 'shared-skills') }
    const roots = [...productRoots, ...packageRoots, ...(existsSync(sharedRoot.dir) ? [sharedRoot] : [])]
    expect(duplicateSkillNamesOf(roots, entryOf), duplicateSkillNamesOf(roots, entryOf).join('\n')).toEqual([])
  })
})

describe('同名技能守卫：一个目录名在三类根里只许出现一次', () => {
  it('同一 skill 目录名在产品根与能力包根各一份 → 点名两边', () => {
    const tree = treeOf({
      '/repo/products/market-intelligence/agents/skills': ['publish-write', 'daily-briefing'],
      '/repo/capabilities/we-media/skills': ['publish-write', 'publish-review']
    })
    expect(duplicateSkillNamesOf([
      { label: 'products/market-intelligence/agents/skills', dir: '/repo/products/market-intelligence/agents/skills' },
      { label: 'capabilities/we-media/skills', dir: '/repo/capabilities/we-media/skills' }
    ], tree.readdir)).toEqual([
      '"publish-write" 同时出现在 products/market-intelligence/agents/skills 与 capabilities/we-media/skills'
    ])
  })

  it('能力包之间撞名也红', () => {
    const tree = treeOf({
      '/repo/capabilities/a/skills': ['x'],
      '/repo/capabilities/b/skills': ['x']
    })
    expect(duplicateSkillNamesOf([
      { label: 'capabilities/a/skills', dir: '/repo/capabilities/a/skills' },
      { label: 'capabilities/b/skills', dir: '/repo/capabilities/b/skills' }
    ], tree.readdir)).toEqual(['"x" 同时出现在 capabilities/a/skills 与 capabilities/b/skills'])
  })

  it('名字不重复时静默', () => {
    const tree = treeOf({
      '/repo/products/p/agents/skills': ['a'],
      '/repo/capabilities/c/skills': ['b']
    })
    expect(duplicateSkillNamesOf([
      { label: 'products/p/agents/skills', dir: '/repo/products/p/agents/skills' },
      { label: 'capabilities/c/skills', dir: '/repo/capabilities/c/skills' }
    ], tree.readdir)).toEqual([])
  })
})
