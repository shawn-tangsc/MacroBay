import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 戌狗 `SKILL.md` 的静态守卫（2026-12-25 行业标准改版：后台三问，只展示 report 一段话）。
 *
 * 这份文件是模型读得到的题面，所以守的是**顺序与硬约束在不在**，不是措辞好不好：
 * 三问顺序、前两问不展示、report 的行业写法、五档仓位状态、只用大户持仓比、两个资产不许取平均、
 * 费率必须带符号、先行触发表与两条确认、样本不足与缺数怎么写、失败与记录怎么落。
 */
const SKILL = readFileSync(join(import.meta.dirname, 'SKILL.md'), 'utf8')

const questionTitles = [
  '### 第 1 问 · `reasoning`（仓位在说什么，内部，不展示）',
  '### 第 2 问 · `invalidation`（最近的风险在哪，内部，不展示）',
  '### 第 3 问 · `report`（写给客户的一段话，唯一展示）'
]

describe('positioning SKILL.md', () => {
  it('asks the three questions in order and only shows the report', () => {
    const positions = questionTitles.map(title => SKILL.indexOf(title))
    for (const [index, position] of positions.entries()) {
      expect(position, `missing question heading: ${questionTitles[index]}`).toBeGreaterThan(-1)
      if (index > 0) expect(position, `${questionTitles[index]} must follow the previous question`).toBeGreaterThan(positions[index - 1]!)
    }
    expect(SKILL).toContain('不展示')
    expect(SKILL).toContain('唯一展示')
    expect(SKILL).not.toContain('第 1 块 · 建议')
    expect(SKILL).not.toContain('要盯的三件事')
  })

  it('writes the report as an industry-style flash note without fixed sections or per-asset quotas', () => {
    expect(SKILL).toContain('第一句给判断和该做什么')
    expect(SKILL).toContain('不套小标题')
    expect(SKILL).toContain('不规定条数')
    expect(SKILL).toContain('不每个资产凑三条')
    expect(SKILL).toContain('风平浪静时一句话')
    expect(SKILL).toContain('200–300 字')
    expect(SKILL).toContain('按重要性排序')
    expect(SKILL).toContain('口径与免责是脚注')
    expect(SKILL).not.toContain('不给买卖建议')
  })

  it('keeps the red lines: no direction words, no price targets, original precision', () => {
    expect(SKILL).toContain('不写行情方向词')
    expect(SKILL).toContain('看多')
    expect(SKILL).toContain('看空')
    expect(SKILL).toContain('震荡')
    expect(SKILL).toContain('不写目标价、点位预测、收益或胜率承诺')
    expect(SKILL).toContain('0.000178%')
    expect(SKILL).toContain('不许写成 `0%`')
    expect(SKILL).toContain('估算 · 非交易所强平数据')
  })

  it('names the five position states and keeps them apart', () => {
    for (const state of ['新多', '空头回补', '新空', '多头被清', '判不出']) {
      expect(SKILL, `missing position state: ${state}`).toContain(state)
    }
    expect(SKILL).toContain('不许取平均')
    expect(SKILL).toContain('分写')
    expect(SKILL).toContain('缺哪条')
    expect(SKILL).not.toContain('undecided')
  })

  it('judges "who is adding" from the top-trader position ratio only', () => {
    expect(SKILL).toContain('只用大户持仓比')
    expect(SKILL).toContain('只在方向与大户持仓比相反时')
    expect(SKILL).toContain('不许平均成一个数')
  })

  it('keeps funding signs visible instead of collapsing to 0', () => {
    expect(SKILL).toContain('必须带符号与量级')
    expect(SKILL).toContain('偏紧')
    expect(SKILL).toContain('偏松')
    expect(SKILL).toContain('接近拥挤')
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
    expect(SKILL).toContain('殿上一行 = 一次状态变化')
    expect(SKILL).toContain('持仓这一腿的窗口与覆盖')
    expect(SKILL).toContain('费率这一腿的窗口与覆盖')
    expect(SKILL).toContain('两条腿的覆盖**各记各的**')
    expect(SKILL).toContain('都不许拦发布')
    expect(SKILL).toContain('三问原文都进记录供复盘')
    expect(SKILL).toContain('页面和推送只展示 `report` 那一段')
  })

  it('describes the optional postCard with the six-part high bar and the do-not-send list', () => {
    expect(SKILL).toContain('postCard?: { text: string }')
    expect(SKILL).toContain('存在＝你决定送')
    expect(SKILL).toContain('缺席或空＝不送')
    expect(SKILL).toContain('只做形状校验')
    expect(SKILL).toContain('不设字数 / 措辞内容门禁')
    expect(SKILL).toContain('巳蛇初读')
    expect(SKILL).toContain('不豁免、不直通、不自动发')
    expect(SKILL).toContain('宁缺毋滥')
    expect(SKILL).toContain('六条**同时满足**才写')
    expect(SKILL).toContain('有明确判断（方向/风险/动作）并说清管到什么时候')
    expect(SKILL).toContain('期限 / 催化 / 关键位')
    expect(SKILL).toContain('2–4 个可核读数')
    expect(SKILL).toContain('带截至时刻与出处')
    expect(SKILL).toContain('写明失效条件 / 什么算看错')
    expect(SKILL).toContain('影响面够大')
    expect(SKILL).toContain('至少到 BTC/ETH 或美股/宏观级')
    expect(SKILL).toContain('正在发生具体大风险/大机会')
    expect(SKILL).toContain('与上次比有变化 / 新催化 / 反常识')
    expect(SKILL).toContain('读者今天可能因此动钱 / 防亏 / 改判断')
    expect(SKILL).toContain('不送（任一命中就不写 `postCard`）')
    expect(SKILL).toContain('例行「震荡/轻仓等确认」')
    expect(SKILL).toContain('没有方向或没有失效条件')
    expect(SKILL).toContain('只复述读数 / 刚公布数据 / 日报式更新')
    expect(SKILL).toContain('单币种小币 / 小众事件')
    expect(SKILL).toContain('与上次同判断且无变化')
    expect(SKILL).toContain('约 300 字，五件')
    expect(SKILL).toContain('一句判断 + 管到什么时候 / 什么位置')
    expect(SKILL).toContain('失效条件 / 关键位')
    expect(SKILL).toContain('接下来盯什么验证')
    expect(SKILL).toContain('戌狗 · 永续持仓与资金费率')
    expect(SKILL).toContain('不贴整篇报告')
    expect(SKILL).toContain('不冒充分析师本人持仓 / 身份')
    expect(SKILL).toContain('不新造 @handle / 外链')
    expect(SKILL).toContain('不把预测写成事实')
    expect(SKILL).toContain('不新增角色 / 模型 / job / 定时器 / 服务 / 库表 / 通知通道')
  })

  it('does not copy the shared writing contract text', () => {
    expect(SKILL).toContain('contracts/analystSharedWriting.ts')
    expect(SKILL).not.toContain('方向只取这五个词之一')
    expect(SKILL).not.toContain('六个小标题按此顺序')
  })
})
