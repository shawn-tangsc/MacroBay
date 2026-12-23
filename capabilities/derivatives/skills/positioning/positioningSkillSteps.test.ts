import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 戌狗 `SKILL.md` 的静态守卫（2026-12-24 改版：建议 → 依据 → 要盯的三件事 → 什么情况下改口）。
 *
 * 这份文件是模型读得到的题面，所以守的是**顺序与硬约束在不在**，不是措辞好不好：
 * 四块的顺序、动作句与不给行情方向 / 点位、五档仓位状态、只用大户持仓比、两个资产不许取平均、
 * 费率必须带符号、先行触发表与两条确认、样本不足与缺数怎么写、失败与记录怎么落。
 */
const SKILL = readFileSync(join(import.meta.dirname, 'SKILL.md'), 'utf8')

const blockTitles = [
  '### 第 1 块 · 建议',
  '### 第 2 块 · 依据（仓位状态）',
  '### 第 3 块 · 要盯的三件事',
  '### 第 4 块 · 什么情况下改口'
]

describe('positioning SKILL.md', () => {
  it('walks the four output blocks in order', () => {
    const positions = blockTitles.map(title => SKILL.indexOf(title))
    for (const [index, position] of positions.entries()) {
      expect(position, `missing block heading: ${blockTitles[index]}`).toBeGreaterThan(-1)
      if (index > 0) expect(position, `${blockTitles[index]} must follow the previous block`).toBeGreaterThan(positions[index - 1]!)
    }
  })

  it('puts an action-sentence advice first and forbids direction words and price targets', () => {
    expect(SKILL).toContain('第一句就是动作句')
    expect(SKILL).toContain('只写动作句')
    expect(SKILL).toContain('不写行情方向词')
    expect(SKILL).toContain('看多')
    expect(SKILL).toContain('看空')
    expect(SKILL).toContain('震荡')
    expect(SKILL).toContain('不写目标价、点位预测、收益或胜率承诺')
    expect(SKILL).toContain('有单 / 空仓分开给')
    // 不再把「不给买卖建议」当口径：给的是风险管理动作建议。
    expect(SKILL).not.toContain('不给买卖建议')
  })

  it('names the five position states and keeps them apart', () => {
    for (const state of ['新多', '空头回补', '新空', '多头被清', '判不出']) {
      expect(SKILL, `missing position state: ${state}`).toContain(state)
    }
    // 两个资产不同象限时分两段说，不许取平均。
    expect(SKILL).toContain('不许取平均')
    expect(SKILL).toContain('分两段')
    // 缺腿写缺哪条，不落未定。
    expect(SKILL).toContain('缺哪条')
    expect(SKILL).not.toContain('undecided')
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
    expect(SKILL).toContain('偏紧')
    expect(SKILL).toContain('偏松')
    expect(SKILL).toContain('接近拥挤')
  })

  it('requires numbers, distance and time in the three watch items and checkable flip conditions', () => {
    expect(SKILL).toContain('每条都带数、距离、时间')
    expect(SKILL).toContain('具名缺口')
    expect(SKILL).toContain('可核对')
    expect(SKILL).toContain('什么情况下改口')
    expect(SKILL).not.toContain('下一拍看什么？')
  })

  it('writes the leading trigger gates with their thresholds and sample floors', () => {
    expect(SKILL).toContain('crowd-buildup')
    expect(SKILL).toContain('liq-band-near')
    expect(SKILL).toContain('funding-pre-settlement')
    expect(SKILL).toContain('short-covering')
    expect(SKILL).toContain('new-long')
    expect(SKILL).toContain('new-short')
    expect(SKILL).toContain('divergence')
    expect(SKILL).toContain('OI 4h 增速分位 ≥ 90')
    expect(SKILL).toContain('距最近强平带近侧边 ≤ 3%')
    expect(SKILL).toContain('带厚 ≥ 当轮全部清算档名义额 10%')
    expect(SKILL).toContain('结算前 ≤ 60 分钟')
    expect(SKILL).toContain('样本不足')
    // 两条旧规则是确认 / 记录，不作预警。
    expect(SKILL).toContain('oi-flush')
    expect(SKILL).toContain('funding-sign-flip')
    expect(SKILL).toContain('确认 / 记录')
    expect(SKILL).toContain('不作预警')
    expect(SKILL).toContain('−1.5%')
    expect(SKILL).toContain('−0.8%')
    expect(SKILL).toContain('+0.8%')
    expect(SKILL).toContain('2×')
    expect(SKILL).toContain('0.004%/8h')
  })

  it('states the cooldown / merge window and denies the old 2-hour analysis cooldown', () => {
    expect(SKILL).toContain('没有 2 小时分析冷却')
    expect(SKILL).toContain('2 小时只是通知合并窗')
    expect(SKILL).toContain('同一个桶 / 同一个结算点')
  })

  it('says how a failure and a work record are stored, without gating output', () => {
    expect(SKILL).toContain('失败按一次运行记')
    expect(SKILL).toContain('不写半份稿')
    // 殿上一行 = 一次状态变化；payload 与本包 `contracts/workLogActorDeclaration.ts` 的 zodiac-dog 同口径。
    expect(SKILL).toContain('殿上一行 = 一次状态变化')
    expect(SKILL).toContain('持仓这一腿的窗口与覆盖')
    expect(SKILL).toContain('费率这一腿的窗口与覆盖')
    expect(SKILL).toContain('两条腿的覆盖**各记各的**')
    expect(SKILL).toContain('都不许拦发布')
  })

  it('does not copy the shared writing contract text', () => {
    // 共用写法归共享契约；这里出现它的原句就是两份真源。
    expect(SKILL).toContain('contracts/analystSharedWriting.ts')
    expect(SKILL).not.toContain('方向只取这五个词之一')
    expect(SKILL).not.toContain('六个小标题按此顺序')
  })
})
