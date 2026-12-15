import { describe, expect, it } from 'vitest'

import { NEWS_SENTIMENT_EVENT_KINDS } from '../schema/newsSentiment'
import { magnitudeSystemFor, NEWS_MAGNITUDE_CLASS_ANCHORS } from './newsSentimentMagnitudePrompt'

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

  it('题面始终包含「各判各的」与「不要编」的硬话，且用 7 行键值格式', () => {
    const text = magnitudeSystemFor('exploit')
    expect(text).toContain('五个小项各判各的整数，互不推导')
    expect(text).toContain('不要编一个数')
    expect(text).toContain('sensitivity=高/中/低')
    expect(text).not.toContain('{}')
  })
})
