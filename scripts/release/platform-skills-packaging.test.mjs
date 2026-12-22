import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  PLATFORM_SKILLS_DEV_DIR,
  PLATFORM_SKILLS_RESOURCE_DIR,
  builtinSkillResourceRoots
} from '../../platform/ai/agent/skills/skillRoots.ts'

/**
 * 平台技能根要真的进包。用户 2026-12-16：「resource 里面的 skill 也要挪过去」——
 * `resources/skills/{find-skills,skill-creator}` 与 `liuyao`/`meihua` 一起搬进平台技能根，
 * 打包后必须落在运行时读的那条相对路径上，否则装好就是「技能清单少了四本」，界面上看不出来。
 *
 * 对应关系只认一处真源：运行时那边是 `platform/ai/agent/skills/skillRoots.ts` 的常量与
 * `builtinSkillResourceRoots()`；打包这边是 `electron-builder.yml` 的 `from` / `to`。
 * 这里拿运行时的常量去核打包配置，任何一侧改了都会红。
 */

const REPO = process.cwd()
const YML = readFileSync(join(REPO, 'electron-builder.yml'), 'utf8')
const DEV_DIR = PLATFORM_SKILLS_DEV_DIR.join('/')
const RESOURCE_DIR = PLATFORM_SKILLS_RESOURCE_DIR.join('/')
const PRODUCT_SKILLS_RESOURCE_DIR = 'skills/product'
const REQUIRED_SKILLS = ['find-skills', 'skill-creator', 'liuyao', 'meihua']

function slash(path) {
  return path.split(sep).join('/')
}

/** `extraResources` 的 from → to 条目。 */
function extraResources() {
  const entries = new Map()
  for (const match of YML.matchAll(/^\s{2}- from: (.+?)\s*$\n\s{4}to: (.+?)\s*$/gmu)) {
    entries.set(match[1].trim(), match[2].trim())
  }
  return entries
}

function skillIds(root) {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
    .sort()
}

describe('平台技能进包', () => {
  it('运行时的两个扫描根：开发期=仓库根/平台技能根，打包后=<resources>/skills/platform', () => {
    const roots = builtinSkillResourceRoots({ appPath: '/APP', resourcesPath: '/RES' }).map(slash)
    expect(roots).toEqual([`/APP/${DEV_DIR}`, `/RES/${RESOURCE_DIR}`])
  })

  it('electron-builder.yml 把平台技能根整目录拷到运行时那个相对目录', () => {
    const to = extraResources().get(DEV_DIR)
    expect(to, `extraResources 没有把 ${DEV_DIR} 打进包：装好后平台技能静默丢失`).toBe(RESOURCE_DIR)
    // 整目录拷：新增一本平台技能不该再改打包配置。
    expect(YML).not.toMatch(new RegExp(`from: ${DEV_DIR}/`, 'u'))
  })

  it('打包落点与产品根并列、互不嵌套（嵌套会让扫描把对方当成一本技能或整个扫不到）', () => {
    expect(RESOURCE_DIR.startsWith(`${PRODUCT_SKILLS_RESOURCE_DIR}/`)).toBe(false)
    expect(PRODUCT_SKILLS_RESOURCE_DIR.startsWith(`${RESOURCE_DIR}/`)).toBe(false)
    // 产品根的映射照旧（回归：搬平台技能不许把它改掉）。
    expect(YML).toMatch(new RegExp(`to: ${PRODUCT_SKILLS_RESOURCE_DIR}`, 'u'))
  })

  it('平台根下四本技能都在、都有非空 SKILL.md', () => {
    const root = join(REPO, DEV_DIR)
    expect(existsSync(root), `平台技能根 ${DEV_DIR} 不存在`).toBe(true)
    const ids = skillIds(root)
    for (const required of REQUIRED_SKILLS) {
      expect(ids, `平台技能根里缺 ${required}`).toContain(required)
      const body = readFileSync(join(root, required, 'SKILL.md'), 'utf8').trim()
      expect(body.length, `${required}/SKILL.md 是空的`).toBeGreaterThan(0)
    }
  })

  it('resources/skills 下不再留副本（不许两份）', () => {
    const leftovers = skillIds(join(REPO, 'resources/skills'))
    expect(leftovers, `这些技能还留在 resources/skills：${leftovers.join(', ')}——搬完不许两份`).toEqual([])
  })
})
