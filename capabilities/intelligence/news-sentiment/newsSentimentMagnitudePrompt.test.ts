import { describe, expect, it } from 'vitest'

import { NEWS_SENTIMENT_EVENT_KINDS } from '../schema/newsSentiment'
import {
  magnitudeSystemFor,
  NEWS_MAGNITUDE_CLASS_ANCHORS,
  NEWS_MAGNITUDE_MISSING_FACT_GUIDANCE
} from './newsSentimentMagnitudePrompt'
import { scoreOfChecklist } from './newsSentimentMagnitude'

/**
 * 量级题面按事件类取锚点与例子（用户 2026-12-13）。
 *
 * 内容逐字来自《分类评分表》（21 号文档）：同一件事在不同类里 7 分不是一个意思，
 * 所以先判类、再判量级。表里没有该类内容时退回通用版，不报错、不猜类。
 */
describe('量级题面按事件类取锚点', () => {
  it('13 类键齐全、每类三档锚点与误判点都有值，只有 capital-flow 的例子是空数组', () => {
    const keys = Object.keys(NEWS_MAGNITUDE_CLASS_ANCHORS)
    expect(keys.sort()).toEqual([...NEWS_SENTIMENT_EVENT_KINDS].sort())
    for (const kind of NEWS_SENTIMENT_EVENT_KINDS) {
      const anchor = NEWS_MAGNITUDE_CLASS_ANCHORS[kind]
      expect(anchor, kind).toBeDefined()
      expect(anchor!.mid, kind).toBeTruthy()
      expect(anchor!.major, kind).toBeTruthy()
      expect(anchor!.systemic, kind).toBeTruthy()
      expect(anchor!.pitfall, kind).toBeTruthy()
      expect(anchor!.examples!.length, kind).toBe(kind === 'capital-flow' ? 0 : 2)
    }
  })

  it('exploit 题面带本类三档锚点、两条真实例子与误判点', () => {
    const text = magnitudeSystemFor('exploit')
    expect(text).toContain('这一类的量级感')
    // 三档锚点（逐字取文档关键短语）。
    expect(text).toContain('单一协议或小项目，损失百万美元级')
    expect(text).toContain('头部协议或千万美元级')
    expect(text).toContain('跨协议连环')
    // 两条真实例子。
    expect(text).toContain('这一类的真实例子')
    expect(text).toContain('Accretion承认在7月审计降级后误判Hylo漏洞')
    expect(text).toContain('Bamboo冻结提现')
    // 误判点。
    expect(text).toContain('最容易误判')
  })

  it('capital-flow 只有锚点、没有例子——真库零行，不编一条', () => {
    const text = magnitudeSystemFor('capital-flow')
    expect(text).toContain('这一类的量级感')
    expect(text).toContain('十亿美元级净流')
    expect(text).not.toContain('这一类的真实例子')
    expect(text).not.toContain('Accretion')
  })

  it('事件类缺席 → 只有通用判据，没有按类参考', () => {
    const absent = magnitudeSystemFor(undefined)
    expect(absent).toContain('S1=0-3 | 一句依据')
    expect(absent).toContain('S1 规模：0 原文没有任何金额或数量')
    expect(absent).toContain('S5 时效')
    expect(absent).not.toContain('这一类的量级感')
    expect(absent).not.toContain('这一类的真实例子')
  })

  it('表里没有这个类（或以后删掉某一类）→ 退回通用版而不报错', () => {
    // 未知键：与「该类没填内容」同一分支——只给通用兜底，不抛错、不猜类。
    const unknown = magnitudeSystemFor('not-a-kind' as never)
    expect(unknown).toContain('S1 规模：0 原文没有任何金额或数量')
    expect(unknown).not.toContain('这一类的量级感')
  })

  it('S5 时效：事件时间未知时按发布时间算，只有明确超过 72 小时才给 0', () => {
    const text = magnitudeSystemFor('exploit')
    expect(text).toContain('按题面给的 published_at（发布时间，UTC）算')
    expect(text).toContain('并在依据里写明「按发布时间算」')
    expect(text).toContain('只有明确超过 72 小时才给 0')
    expect(text).toContain('把 S5= 留空，不要猜、不要填 0')
  })

  it('题面不再教「判不出就留空」：没有对应事实按 0 档给，只有读不到内容才留空（2026-12-20）', () => {
    const text = magnitudeSystemFor('other')
    // 事故原话：旧题面写着「判不出哪一项就把等号后留空」，模型照做后解析拒绝（score-missing）。
    expect(text).not.toContain('判不出哪一项就把等号后留空')
    // 每个小项缺事实时落到自己的 0 档，且明说不要留空。
    expect(text).toContain('原文没有金额或数量（纯定性）→ S1=0')
    expect(text).toContain('不许留空')
    expect(text).toContain('S2=0')
    expect(text).toContain('S3=0')
    expect(text).toContain('S4=0')
    // 唯一的留空条件：真的读不到内容，且必须写明读不到什么——不能拿 0 冒充读过。
    expect(text).toContain('只有真的读不到新闻内容、整条判不了时')
    expect(text).toContain('读不到正文')
    expect(text).toContain('不要把「没读到」写成 0')
    // 不编数的硬话还在。
    expect(text).toContain('不要编一个数')
    expect(text).toContain('五个小项各判各的整数，互不推导')
    // 引导段是导出常量，能独立断言、也能被题面整体引用。
    expect(NEWS_MAGNITUDE_MISSING_FACT_GUIDANCE.length).toBeGreaterThan(0)
  })

  it('解析的严格口径没放宽：S1 留空仍拼不出分（不拿 0 顶，也不拿别的项凑）', () => {
    // 事故那条的形态：S1 缺席、其余四项都在——必须仍是 undefined，提示词要求 0 不等于解析把空当 0。
    expect(scoreOfChecklist({ s2: 3, s3: 3, s4: 3, s5: 3 })).toBeUndefined()
    // 五项都给 0 是合法的「一条都不沾」：0 分≠缺项。
    expect(scoreOfChecklist({ s1: 0, s2: 0, s3: 0, s4: 0, s5: 0 })).toBe(0)
  })

  it('题面始终包含「各判各的」与「不要编」的硬话，且用 7 行键值格式', () => {
    const text = magnitudeSystemFor('exploit')
    expect(text).toContain('五个小项各判各的整数，互不推导')
    expect(text).toContain('不要编一个数')
    expect(text).toContain('sensitivity=高/中/低')
    expect(text).not.toContain('{}')
  })
})
