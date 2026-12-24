import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { macroResearchCapabilityManifest } from '../../capability.manifest'

/**
 * 辰龙宏观解读 skill（用户 2026-12-25 定）：给读者看的短判断（200–300 字），
 * 按「结论 / 为什么 / 已定价 / 推翻 / 接下来怎么做」排；发布解读那套规则归丑牛自己的
 * `ox-macro-event-analysis` skill，不再在辰龙这份里复写。
 */
const SKILL = readFileSync(join(import.meta.dirname, 'SKILL.md'), 'utf8')

describe('辰龙宏观解读 skill（短判断）', () => {
  it('写明读者结构与硬要求：200–300 字、无表格/Markdown、不逐行标来源、末尾一行数据截至', () => {
    expect(SKILL).toContain('200–300 字')
    expect(SKILL).toContain('不超过 50 字')
    expect(SKILL).toContain('暂不判断')
    expect(SKILL).toContain('无表格、无 Markdown')
    expect(SKILL).toContain('不逐行写来源 / 窗口 / 截至时刻')
    expect(SKILL).toContain('数据截至：…')
    expect(SKILL).toContain('缺口：…')
    for (const piece of ['一句结论', '为什么', '已定价多少', '什么情况推翻', '接下来看什么、怎么做', '建议：', '避免：']) {
      expect(SKILL, piece).toContain(piece)
    }
    expect(SKILL).toContain('同一结论、同一个数字只说一次')
    expect(SKILL).toContain('缺口最多一句')
  })

  it('五个问题与题面一一对应，数据按 skill 调六个只读工具现取', () => {
    for (const id of ['conclusion', 'why', 'pricing', 'invalidation', 'plan']) {
      expect(SKILL).toContain(id)
    }
    expect(SKILL).not.toContain('chip')
    const declaredTools: ReadonlySet<string> = new Set(
      macroResearchCapabilityManifest.agents.flatMap(agent => agent.tools ?? [])
    )
    const named = [...SKILL.matchAll(/`((?:get|query|explain)_[a-z_]+)`/gu)].map(match => match[1]!)
    expect(new Set(named)).toEqual(new Set(declaredTools))
    expect(SKILL).toContain('按需调')
    expect(SKILL).toContain('一年分位')
    expect(SKILL).toContain('期望水平')
    expect(SKILL).toContain('离岸人民币')
    expect(SKILL).toContain('覆盖不满 30 天')
  })

  it('不再保留旧版的读者结构与矛盾句', () => {
    expect(SKILL).not.toContain('### 1. 这场发布')
    expect(SKILL).not.toContain('六个小标题')
    expect(SKILL).not.toContain('只用这些')
    expect(SKILL).not.toContain('正文里的数字只能来自这里')
    expect(SKILL).not.toContain('正文里的数字只能来自冻结快照')
    expect(SKILL).not.toContain('### 2. 关键变量')
    expect(SKILL).not.toContain('### 3. 传导与定价')
    expect(SKILL).not.toContain('乐观 / 中性 / 悲观')
  })
})
