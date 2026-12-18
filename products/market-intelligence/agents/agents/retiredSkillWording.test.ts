import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { RETIRED_SKILL_WORDING } from './retiredSkillWording'

/**
 * 「旧口径 → 新规则」守卫（用户 2026-12-11 定，Chief 三条约束）。
 *
 * 只扫三本 SKILL.md 的**正文**：设计稿要能引用旧句，扫它必然误伤；技能正文里没有变更记录。
 *
 * 两条断言，都是**整句匹配**：
 * 1. 表里每条旧句，**不许**再出现在对应技能的正文里——报错直接说「第 X 行这句已被 Y 取代」；
 * 2. 范围声明那一行（就是 `后面的 R1–RNNN 是细则` 那句）**必须等于当前最大 R 号**——
 *    只对这一行生效，别全文件扫（正文里引用旧号是合法的）。
 */
const SKILLS_DIR = join(import.meta.dirname, '..', 'skills')
/** 能力包技能根：`publish-*` 六本已搬进 we-media（架构师 2026-12-18），产品根不再有。 */
const CAPABILITY_SKILLS_DIR = join(import.meta.dirname, '../../../../capabilities/we-media/skills')

/** 报错里用**提交路径**（钩子的归属判据按提交路径做 includes，用短名会认不出是谁的红）。 */
function skillPath(file: string): string {
  return existsSync(join(SKILLS_DIR, file, 'SKILL.md'))
    ? `products/market-intelligence/agents/skills/${file}/SKILL.md`
    : `capabilities/we-media/skills/${file}/SKILL.md`
}

function skillText(file: string): string {
  const productPath = join(SKILLS_DIR, file, 'SKILL.md')
  return readFileSync(existsSync(productPath) ? productPath : join(CAPABILITY_SKILLS_DIR, file, 'SKILL.md'), 'utf8')
}

/** 1-based 行号；找不到返回 0。 */
function lineOf(text: string, needle: string): number {
  const index = text.split('\n').findIndex((line) => line.includes(needle))
  return index < 0 ? 0 : index + 1
}

describe('旧口径守卫', () => {
  it('表里每条都四样俱全（缺一样就等于没登记）', () => {
    for (const entry of RETIRED_SKILL_WORDING) {
      const label = `${entry.file} / ${entry.oldText}`
      expect(entry.file, label).toMatch(/^publish-(write|angle|review|playbook)$/)
      expect(entry.oldText.trim().length, label).toBeGreaterThan(0)
      expect(entry.retiredAt, label).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(entry.replacedBy.trim().length, label).toBeGreaterThan(0)
      expect(entry.why.trim().length, label).toBeGreaterThan(5)
    }
  })

  it('旧句不许还留在技能正文里（整句匹配，含行号与取代者）', () => {
    for (const entry of RETIRED_SKILL_WORDING) {
      const text = skillText(entry.file)
      const line = lineOf(text, entry.oldText)
      // 报错要能让人一眼看懂：第几行、被谁取代、为什么。
      expect(
        line,
        `${skillPath(entry.file)} 第 ${line} 行这句已被 ${entry.replacedBy} 取代（${entry.retiredAt}）：`
        + `「${entry.oldText}」——${entry.why}`
      ).toBe(0)
    }
  })

  it('范围声明等于当前最大 R 号（只查那一行，不扫全文）', () => {
    const text = skillText('publish-write')
    const declared = /后面的\s*R1[–-]R(\d+)\s*是/u.exec(text)
    expect(declared, '找不到范围声明那一行').not.toBeNull()
    const maxRule = Math.max(...[...text.matchAll(/R(\d+)/gu)].map((match) => Number(match[1])))
    expect(
      Number(declared![1]),
      `范围句写的是 R1–R${declared![1]}，但文件里最大的是 R${maxRule}——范围句必须等于当前最大 R 号`
    ).toBe(maxRule)
  })
})
