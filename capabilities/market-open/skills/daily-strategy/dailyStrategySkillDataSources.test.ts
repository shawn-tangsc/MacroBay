import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 酉鸡新档 skill 守卫（2026-12-26，用户确认「跨资产策略师」实现）：
 * - 08:00 主 skill 走单次结构化 `strategyCall`，不再有旧三场 / 五问 / 四段 / 盘口额度那一套；
 * - 失效价格条件默认按 1 小时收盘确认（confirmation: 1h-close），不再写「24 小时内涨回」式的盘中口径；
 * - 深度复核五项（今天的主线 / 最强反证 / 改口条件 / 和上次比）都进题面，且不调工具、不另取数；
 * - 盘中复判 skill 固定四段、逐只三值、只作附注、不改原判断、不判已不算数。
 *
 * 只钉用户/契约已定的题面规则，不钉措辞风格；题面改了措辞不该把这条守卫逼成词表。
 */
const SKILL = readFileSync(join(import.meta.dirname, 'SKILL.md'), 'utf8')
const INTRADAY = readFileSync(join(import.meta.dirname, '..', 'intraday-review', 'SKILL.md'), 'utf8')

describe('酉鸡 08:00 主 skill（跨资产策略师）', () => {
  it('输出是单次 strategyCall，旧三场 / 五问 / 四段 / 额度都退场', () => {
    expect(SKILL).toContain('strategyCall')
    for (const legacy of ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', '过去 8 小时', '盘口额度', '三个开盘']) {
      expect(SKILL, `残留旧档口径：${legacy}`).not.toContain(legacy)
    }
  })

  it('深度复核五项都写进题面', () => {
    for (const field of ['transmission', 'dominantDriver', 'impactOnInstrument', 'counterEvidence', 'weighBack', 'flipConditions', 'changeSinceLast']) {
      expect(SKILL, field).toContain(field)
    }
    for (const word of ['今天的主线', '最有力的反证', '反过来会怎样', '和上次比']) {
      expect(SKILL, word).toContain(word)
    }
  })

  it('价格失效默认 1h-close，插针不算；utc-day-close 不作 24h 默认', () => {
    expect(SKILL).toContain('confirmation')
    expect(SKILL).toContain('1h-close')
    expect(SKILL).toContain('插针')
    expect(SKILL).toContain('utc-day-close')
    expect(SKILL).toContain('含边界')
  })

  it('no-call 要具名原因、投入为 null；不写概率/仓位%/目标价', () => {
    expect(SKILL).toContain('no-call')
    expect(SKILL).toContain('noCallReason24h')
    expect(SKILL).toContain('allocation24h` 必须是 `null')
    for (const forbidden of ['概率', '目标价']) expect(SKILL).toContain(forbidden)
  })

  it('不调工具、只用本次冻结快照，不再列一堆读口工具名当取数清单', () => {
    expect(SKILL).toContain('不调工具')
    expect(SKILL).toContain('只用本次冻结快照')
    expect([...SKILL.matchAll(/`((?:get|query)_[a-z_]+)`/gu)]).toHaveLength(0)
  })

  it('不引辰龙宏观解读成品（只引利率读数）', () => {
    expect(SKILL).toContain('不引用辰龙的「宏观解读」成品')
  })

  it('可选 postCard：只在明确判断或有变化时送，约 300 字五件，送不送自判、收不收由巳蛇初读判', () => {
    expect(SKILL).toContain('postCard')
    expect(SKILL).toContain('观点池')
    expect(SKILL).toContain('约 300 字')
    expect(SKILL).toContain('巳蛇初读')
    expect(SKILL).toContain('不冒充分析师本人持仓')
    expect(SKILL).toContain('不新造 @handle')
    expect(SKILL).toContain('不贴整篇报告')
    // 输出示例必须是顶层 strategyCall（+ 可选 postCard），不是裸 schemaVersion。
    expect(SKILL).toContain('"strategyCall": {')
  })

  it('postCard 高门槛（§9.46.1 / PRD v73）：六条同时满足才送，不送清单与宁缺毋滥写进技能', () => {
    expect(SKILL).toContain('六条同时满足')
    expect(SKILL).toContain('宁缺毋滥')
    for (const rule of [
      '有明确判断', '管到什么时候', '2–4 个可核读数', '截至时刻与出处', '失效条件', '什么算看错',
      '影响面', 'BTC / ETH', '美股 / 宏观级', '正在发生具体的大风险 / 大机会',
      '与上次比有变化', '新催化', '反常识', '读者今天可能因此动钱 / 防亏 / 改判断'
    ]) {
      expect(SKILL, `缺高门槛条款：${rule}`).toContain(rule)
    }
    for (const nope of ['震荡、轻仓等确认', '没有方向或没有失效条件', '日报式更新', '单币种小币', '同判断且没有变化']) {
      expect(SKILL, `缺不送条款：${nope}`).toContain(nope)
    }
  })
})

describe('酉鸡 盘中复判 skill（只作附注）', () => {
  it('固定四段 + 逐只三值 + 只作附注', () => {
    for (const word of ['发生了什么', '对今天这条判断意味着什么', '原判断还成不成立', '接下来盯什么']) {
      expect(INTRADAY, word).toContain(word)
    }
    for (const word of ['holds', 'not-holds', 'unclear']) expect(INTRADAY, word).toContain(word)
    expect(INTRADAY).toContain('只作附注')
  })

  it('不改原判断、不判失效、不出新版、不调工具', () => {
    for (const phrase of ['不改原判断', '不出新版本', '不是「已不算数」', '不调工具', '只读快照', '单次调用']) {
      expect(INTRADAY, phrase).toContain(phrase)
    }
    expect([...INTRADAY.matchAll(/`((?:get|query)_[a-z_]+)`/gu)]).toHaveLength(0)
  })

  it('规定每段 1–2 句、不写概率/仓位/目标价/止损', () => {
    expect(INTRADAY).toContain('每段 1–2 句')
    for (const forbidden of ['概率', '仓位百分比', '目标价', '止损']) expect(INTRADAY).toContain(forbidden)
  })

  it('可选 postCard：只在明确判断时送，约 300 字五件，不把不成立写成已不算数', () => {
    expect(INTRADAY).toContain('postCard')
    expect(INTRADAY).toContain('观点池')
    expect(INTRADAY).toContain('约 300 字')
    expect(INTRADAY).toContain('巳蛇初读')
    expect(INTRADAY).toContain('不冒充分析师本人持仓')
    expect(INTRADAY).toContain('不新造 @handle')
    expect(INTRADAY).toContain('不能把「不成立」写成「已不算数 / 已失效」')
  })

  it('postCard 高门槛（§9.46.1 / PRD v73）：六条同时满足才送，不送清单与宁缺毋滥写进技能', () => {
    expect(INTRADAY).toContain('六条同时满足')
    expect(INTRADAY).toContain('宁缺毋滥')
    for (const rule of [
      '有明确判断', '管到什么时候', '2–4 个可核读数', '截至时刻与出处', '失效条件', '什么算看错',
      '影响面', 'BTC / ETH', '美股 / 宏观级', '正在发生具体的大风险 / 大机会',
      '与上次比有变化', '新催化', '反常识', '读者今天可能因此动钱 / 防亏 / 改判断'
    ]) {
      expect(INTRADAY, `缺高门槛条款：${rule}`).toContain(rule)
    }
    for (const nope of ['震荡、轻仓等确认', '没有方向或没有失效条件', '日报式更新', '单币种小币', '同判断且没有变化']) {
      expect(INTRADAY, `缺不送条款：${nope}`).toContain(nope)
    }
  })
})
