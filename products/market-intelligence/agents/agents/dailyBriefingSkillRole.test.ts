import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { ANALYST_SHARED_WRITING_RULES } from '../../contracts/analystSharedWriting'

/**
 * 卯兔（daily-briefing）是**生成者**，不是聊日报的助手（用户 2026-12-05 22:3x）。
 *
 * 三条反向：① 再出现「不能生成」这类禁止句 → 红；② 把六块标题再抄一份进来 → 红
 * （六块只在 `analystSharedWriting` 出现，这是既有的唯一来源）；③ 不再指向共用写法 → 红。
 */
const SKILL = readFileSync(join(import.meta.dirname, '../../../../capabilities/briefing/skills/daily-briefing/SKILL.md'), 'utf8')

describe('卯兔的 skill 是生成者', () => {
  it('takes the fact packet as input and writes the issue — not a chat-only reader', () => {
    expect(SKILL).toContain('事实包')
    expect(SKILL).toContain('生成')
    // 旧版把它写成「聊日报的助手」，那两句必须消失。
    expect(SKILL).not.toContain('不能生成')
    expect(SKILL).not.toContain('读不到日报正文')
  })

  it('points at the one shared writing source instead of copying the six blocks', () => {
    expect(SKILL).toContain('analystSharedWriting')
    // 六块标题只许住在 analystSharedWriting 里。判据是「成串出现」——正文里偶然提到
    // 其中一块（例如「只在『本次变化』里对比」）不算复制；把整张清单搬过来才是。
    const sixBlocks = '判断前提、因果链、证据与推导、数据缺口、本次变化、情景与后续关注'
    expect(SKILL).not.toContain(sixBlocks)
    const titlesPerLine = SKILL.split('\n').map((line) => sixBlocks.split('、').filter((title) => line.includes(title)).length)
    expect(Math.max(...titlesPerLine), '某一行把六块清单抄进来了').toBeLessThan(4)
    // 共用的三条规则也不许抄（同一处来源）。
    for (const rule of ANALYST_SHARED_WRITING_RULES) expect(SKILL).not.toContain(rule.text)
  })

  it('keeps the gap discipline: missing block is written as a gap, never filled from yesterday', () => {
    expect(SKILL).toContain('缺口三态')
    expect(SKILL).toContain('不拿昨天的顶今天')
    // 补查工具的用途与限制表保留（判缺口要用）。
    expect(SKILL).toContain('get_daily_pulse')
    expect(SKILL).toContain('get_source_health')
    // 读者可见的红线也保留。
    expect(SKILL).toContain('不预测价格')
  })
})
