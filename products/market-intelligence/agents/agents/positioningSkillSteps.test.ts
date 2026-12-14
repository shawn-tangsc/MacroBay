import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 戌狗 `SKILL.md` 的静态守卫（用户 2026-12-09 定的三件事之一：skill 要按四步走）。
 *
 * 这份文件是模型读得到的题面，所以守的是**顺序与硬约束在不在**，不是措辞好不好：
 * 四步的顺序、只用大户持仓比、两个资产不许取平均、费率必须带符号、触发的三条件、
 * 「没有 2 小时分析冷却」、失败与记录怎么落。这些句子被删或被挪位，模型的分析顺序就跟着变。
 */
const SKILL = readFileSync(join(import.meta.dirname, '..', 'skills', 'positioning', 'SKILL.md'), 'utf8')

const stepTitles = [
  '### 第 1 步 · 四象限',
  '### 第 2 步 · 谁在推：只用大户持仓比',
  '### 第 3 步 · 费率：符号与松紧',
  '### 第 4 步 · 下一拍看什么'
]

describe('positioning SKILL.md', () => {
  it('walks the four steps in order', () => {
    const positions = stepTitles.map(title => SKILL.indexOf(title))
    for (const [index, position] of positions.entries()) {
      expect(position, `missing step heading: ${stepTitles[index]}`).toBeGreaterThan(-1)
      if (index > 0) expect(position, `${stepTitles[index]} must follow the previous step`).toBeGreaterThan(positions[index - 1]!)
    }
  })

  it('names the four quadrants and keeps them apart', () => {
    for (const quadrant of ['新多', '空头回补', '新空', '多头被清']) {
      expect(SKILL, `missing quadrant: ${quadrant}`).toContain(quadrant)
    }
    // 两个资产不同象限时分两段说，不许取平均——用户 2026-12-09 原话。
    expect(SKILL).toContain('不许取平均')
    expect(SKILL).toContain('分两段写')
  })

  it('judges "who is adding" from the top-trader position ratio only', () => {
    expect(SKILL).toContain('只用大户持仓比')
    // 另外两条只在方向相反时并列，且不许平均成一个数。
    expect(SKILL).toContain('只在方向与大户持仓比相反时')
    expect(SKILL).toContain('不许平均成一个数')
  })

  it('keeps funding signs visible instead of collapsing to 0', () => {
    expect(SKILL).toContain('必须带符号与量级')
    expect(SKILL).toContain('0.000178%')
    expect(SKILL).toContain('不许写成 `0%`')
  })

  it('states the trigger conditions and denies a 2-hour analysis cooldown', () => {
    expect(SKILL).toContain('15 分钟桶')
    expect(SKILL).toContain('−1.5%')
    expect(SKILL).toContain('−0.8%')
    expect(SKILL).toContain('+0.8%')
    expect(SKILL).toContain('2×')
    expect(SKILL).toContain('0.004%/8h')
    expect(SKILL).toContain('没有 2 小时分析冷却')
  })

  it('says how a failure and a work record are stored, without gating output', () => {
    expect(SKILL).toContain('失败按一次运行记')
    expect(SKILL).toContain('不写半份稿')
    // 殿上一行 = 一次状态变化；payload 三样与 `contracts/workLogActors.ts` 的 zodiac-dog 同口径。
    expect(SKILL).toContain('殿上一行 = 一次状态变化')
    expect(SKILL).toContain('持仓这一腿的窗口与覆盖')
    expect(SKILL).toContain('费率这一腿的窗口与覆盖')
    expect(SKILL).toContain('两条腿的覆盖**各记各的**')
    expect(SKILL).toContain('都不许拦发布')
  })

  it('does not copy the shared writing contract text', () => {
    // 共用写法归 `contracts/analystSharedWriting.ts`；这里出现它的原句就是两份真源。
    expect(SKILL).toContain('contracts/analystSharedWriting.ts')
    expect(SKILL).not.toContain('方向只取这五个词之一')
    expect(SKILL).not.toContain('六个小标题按此顺序')
  })
})
