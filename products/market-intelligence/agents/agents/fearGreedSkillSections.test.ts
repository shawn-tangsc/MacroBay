import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 寅虎（恐惧贪婪）的**四段输出契约**（用户 2026-12-07 定）。
 *
 * 起因是 14:47 那条真实记录：正文只有一句结论加半句依据，前面还挂着「这次是你手动发起的，
 * 没有触发读数」，把结论挤到第二句——没有判断、没有操作建议。用户的原话是「不管手动还是自动，
 * 返回格式都是几段式的：当前的资金面结论是什么、依据是啥、你的判断是啥、操作建议是啥」。
 *
 * 这份用例守的是**静态文本**：`SKILL.md` 是模型读得到的题面，四段少一段、顺序变了、
 * 「操作建议」允许写数字、「结论」不要求点名主语，这里都要先红。运行时那层（四段齐全的硬约束、
 * 动作段禁数字的校验）归分析框架，本文件不重复。
 */
const skillPath = join(import.meta.dirname, '..', 'skills', 'fear-greed', 'SKILL.md')

/** 四段：顺序即契约，名字即小标题。 */
const SECTIONS = ['结论', '依据', '判断', '操作建议'] as const

type SkillSection = Readonly<{ name: string; body: string }>

/**
 * 按行切 `### 标题` 段，只留下四段里有名字的那些，保持出现顺序。
 *
 * 不用正则的惰性量词：`m` 标志下 `$` 会命中每一行行尾，正文会被切成立刻结束的空串。
 */
function sections(markdown: string): readonly SkillSection[] {
  const found: SkillSection[] = []
  let current: { name: string; lines: string[] } | undefined
  for (const line of markdown.split('\n')) {
    const heading = /^### (\S+)\s*$/.exec(line)
    if (heading !== null) {
      if (current !== undefined) found.push({ name: current.name, body: current.lines.join('\n').trim() })
      current = (SECTIONS as readonly string[]).includes(heading[1]!) ? { name: heading[1]!, lines: [] } : undefined
      continue
    }
    if (current !== undefined && /^##\s/.test(line)) {
      found.push({ name: current.name, body: current.lines.join('\n').trim() })
      current = undefined
      continue
    }
    current?.lines.push(line)
  }
  if (current !== undefined) found.push({ name: current.name, body: current.lines.join('\n').trim() })
  return found
}

function markdown(): string {
  return readFileSync(skillPath, 'utf8')
}

describe('寅虎的四段输出契约', () => {
  it('四段按「结论 → 依据 → 判断 → 操作建议」出现，一段不少、顺序不乱', () => {
    const found = sections(markdown())
    expect(found.map((section) => section.name)).toEqual([...SECTIONS])
  })

  it('每一段都有正文：空标题等于少一段', () => {
    for (const section of sections(markdown())) {
      // 30 个字符只够一句半；低于它就是「标题在、内容没写」，那和缺段没区别。
      expect(section.body.length, `${section.name} 段是空的`).toBeGreaterThan(30)
    }
  })

  it('结论段要求主语点名，并明确禁掉没有主语的句子', () => {
    const conclusion = sections(markdown()).find((section) => section.name === '结论')!.body
    expect(conclusion).toContain('主语必须点名')
    // 「继续走低」这类正是 14:47 那条的病：读者不知道是谁在走低。
    expect(conclusion).toContain('继续走低')
  })

  it('判断段要求一句判断 + 一句失效条件', () => {
    const judgement = sections(markdown()).find((section) => section.name === '判断')!.body
    expect(judgement).toContain('失效条件')
  })

  it('操作建议段只写动作，并明确禁止数字、百分比与点位', () => {
    const plan = sections(markdown()).find((section) => section.name === '操作建议')!.body
    expect(plan).toContain('只写动作')
    expect(plan).toContain('不许出现任何数字')
    expect(plan).toContain('先不动')
  })

  it('「刚刚发生了什么」只在读数触发时出现，手动触发不写这句', () => {
    const text = markdown()
    // 读数触发：四段之前单独一句，含规则名、数据日、关键读数；没读数就只写规则名 + 数据日。
    expect(text).toContain('刚刚触发')
    expect(text).toContain('哪条规则、')
    expect(text).toContain('一个数都不补')
    // 手动触发：不出现触发句，也不许写「这次是你手动发起的」——那属于「最近一次判定」那行。
    expect(text).toContain('手动触发')
    expect(text).toContain('不出现这一句')
    expect(text).toContain('这次是你手动发起的')
  })

  it('芯片只回一行，不占四段的位置', () => {
    expect(markdown()).toContain('不混进正文')
  })
})
