import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 丑牛日历发布解读技能（§9.46.1 / PRD v73 §2.51）：
 * 高重要级且意外的发布要按六条写作标准写；送不送由系统事实自动档决定，技能不写送/不送字段。
 */
const SKILL = readFileSync(join(import.meta.dirname, 'ox-macro-event-analysis', 'SKILL.md'), 'utf8')

describe('丑牛日历发布解读技能', () => {
  it('高重要级且意外的发布按六条写作标准写，不写成内容门禁', () => {
    for (const marker of [
      '高重要级且意外的发布',
      '这是写法标准，不是内容门禁',
      '可发判断',
      '期限、下一次发布/会议、催化或关键位',
      '2–4 个可核读数支撑',
      '截至时刻与出处',
      '失效条件',
      '影响面达标',
      '与上次/上一版比',
      '反常识',
      '动钱、防亏或改判断'
    ]) {
      expect(SKILL, `skill 文本缺「${marker}」`).toContain(marker)
    }
  })

  it('送不送由系统事实自动档决定，输出保持纯文本、不写送/不送字段', () => {
    expect(SKILL).toContain('是否送观点池由系统按重要级与既有意外阈值自动判定')
    expect(SKILL).toContain('不写送/不送字段')
    expect(SKILL).toContain('不要求 JSON')
    expect(SKILL).toContain('正文保持纯文本')
    expect(SKILL).not.toContain('要求输出 JSON')
  })
})
