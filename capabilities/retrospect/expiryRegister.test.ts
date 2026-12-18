import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { retrospectCapabilityManifest } from './capability.manifest'

/**
 * retrospect 占位包的**到期清单棘轮**（Chief 2026-12-19 派的占位范围：只做占位、不写功能）。
 *
 * 「只声明、不做事」这件事必须可核，否则占位包会慢慢长出半截功能、没人说得清它到底做了什么。
 * 五条判据（到期条件：W6 复盘功能落地时转正——那时本文件连同占位声明一起消失）：
 * 1. 占位期**不声明** cards / surfaces / sources / entrypoints / internalTools / jobs / texts
 *    ——空态卡片等界面设计给形态、用户点头后再做，现在声明就是指向还不存在的东西；
 * 2. 复盘技能已搬进本包（`skills/daily-review/SKILL.md`），产品技能根不再留副本；
 * 3. 包内 0 个 `.tsx`：占位期没有卡片组件；
 * 4. README 登记了「占位」与技能归属（`@capabilities/retrospect/skills/daily-review`）；
 * 5. 双轨期产品角色表仍保留 `zodiac-horse` 一行，且仍是未启用。
 */
const ROOT = join(import.meta.dirname, '../..')
const PRODUCT_SKILLS = join(ROOT, 'products/market-intelligence/agents/skills')
const AGENT_ROLES = join(ROOT, 'products/market-intelligence/contracts/agentRoles.ts')

/** 占位期不许声明的字段：声明了就要有真东西在背后。 */
const PLACEHOLDER_UNSET_FIELDS = [
  'cards', 'surfaces', 'sources', 'entrypoints', 'internalTools', 'jobs', 'texts'
] as const

function tsxFilesUnder(dir: string, out: string[] = []): readonly string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { tsxFilesUnder(full, out); continue }
    if (entry.name.endsWith('.tsx')) out.push(full.replace(`${dir}/`, ''))
  }
  return out
}

describe('retrospect 占位包：只声明、不做事', () => {
  it('占位期不声明卡片/入口/源/任务/文案', () => {
    const declared = new Set(Object.keys(retrospectCapabilityManifest))
    for (const field of PLACEHOLDER_UNSET_FIELDS) {
      expect(declared.has(field), `占位期不该声明 ${field}`).toBe(false)
    }
  })

  it('复盘技能已搬进本包，产品技能根不再留副本', () => {
    const skill = join(import.meta.dirname, 'skills/daily-review/SKILL.md')
    expect(existsSync(skill), 'capabilities/retrospect/skills/daily-review/SKILL.md 不存在').toBe(true)
    expect(readFileSync(skill, 'utf8').length).toBeGreaterThan(0)
    expect(existsSync(join(PRODUCT_SKILLS, 'daily-review')), '产品技能根还留着 daily-review 副本').toBe(false)
  })

  it('包内 0 个 .tsx：空态卡片还没有界面设计签字', () => {
    expect(tsxFilesUnder(import.meta.dirname)).toEqual([])
  })

  it('README 登记了占位与到期条件', () => {
    const readme = readFileSync(join(import.meta.dirname, 'README.md'), 'utf8')
    for (const token of ['午马', 'zodiac-horse', '占位', '@capabilities/retrospect/skills/daily-review']) {
      expect(readme, `README 缺「${token}」`).toContain(token)
    }
  })

  it('双轨期产品角色表仍保留 zodiac-horse 一行，且仍未启用', () => {
    const table = readFileSync(AGENT_ROLES, 'utf8')
    expect(table).toContain("agentId: 'zodiac-horse'")
    expect(/agentId: 'zodiac-horse'[\s\S]{0,400}?enabled: false/u.test(table)).toBe(true)
  })
})
