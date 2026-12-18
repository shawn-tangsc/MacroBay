import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 生成物守卫：`products/generated/productSkillsRoots.ts` 必须与「现在仓里真实存在的产品技能目录」一致。
 *
 * 判据与别处的生成物一致：**重新渲染一次，与树上逐字相同**——不是比条目数。
 * 渲染实现就是 `scripts/generate-product-skills-roots.mts` 的规则（扫描 `products/<id>/agents/skills`）。
 */
const ROOT = process.cwd()
const GENERATED = join(ROOT, 'products', 'generated', 'productSkillsRoots.ts')

function discover(): string[] {
  const dirs: string[] = []
  for (const entry of readdirSync(join(ROOT, 'products'), { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'generated') continue
    if (!existsSync(join(ROOT, 'products', entry.name, 'agents', 'skills'))) continue
    dirs.push(`products/${entry.name}/agents/skills`)
  }
  return dirs.sort()
}

describe('产品技能目录生成物', () => {
  it('树上的清单与重新扫描的结果逐条相同（少一个或多一个都红）', () => {
    const source = readFileSync(GENERATED, 'utf8')
    const listed = [...source.matchAll(/'([^']+)'/gu)].map((match) => match[1]!).filter((value) => value.includes('/agents/skills'))
    expect(listed).toEqual(discover())
  })

  it('清单不为空（空清单等于「十二只 bot 一个技能都读不到」）', () => {
    expect(discover().length).toBeGreaterThan(0)
  })

  it('共享技能根也由同一份生成物给出，且目录真实存在', () => {
    const source = readFileSync(GENERATED, 'utf8')
    expect(source).toContain("export const SHARED_SKILLS_DEV_DIR = 'capabilities/shared-skills'")
    expect(existsSync(join(ROOT, 'capabilities', 'shared-skills', 'index.ts'))).toBe(true)
  })
})
