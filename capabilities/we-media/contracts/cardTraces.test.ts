import { describe, expect, it } from 'vitest'

import { cardTracesOf, parseCardTraces } from './cardTraces'

/**
 * 开工卡两项留痕（2026-12-12 用户问「观点／人设／情绪／证据怎么留痕」）：
 * 论证与心情此前只在群里的人话里，现在按固定形状抄进 `segment_positions_json`。
 * 边界：**只判形状**——卡里没写就 null，不许替它补。
 */
describe('开工卡留痕：论证与心情（只判形状，不评价内容）', () => {
  it('卡里有论证与心情 → 结构正确（n／text／basis／ref，reader／author／because）', () => {
    const traces = parseCardTraces([
      'CARD:ok',
      '论证①：加州这条只淘汰「不安全协议」，与「收币」不是一回事｜依据：素材原文：加州议会 12-10 提案第 3 条',
      '论证②：链上持仓早就不在这批协议里，迁移成本几乎为零｜依据：读数：DefiLlama 该协议 TVL 1.2 亿美元',
      '读者心情：松一口气但觉得被标题骗了',
      '笔者心情：同上，有点恼火',
      '心情依据：他手上的币不会因此被动，但标题让他以为要出事'
    ].join('\n'))
    expect(traces.arguments).toHaveLength(2)
    expect(traces.arguments?.[0]).toEqual({
      n: 1, text: '加州这条只淘汰「不安全协议」，与「收币」不是一回事',
      basis: '素材原文', ref: '加州议会 12-10 提案第 3 条'
    })
    expect(traces.arguments?.[1]?.n).toBe(2)
    expect(traces.arguments?.[1]?.basis).toBe('读数')
    expect(traces.emotion).toEqual({
      reader: '松一口气但觉得被标题骗了',
      author: '同上，有点恼火',
      because: '他手上的币不会因此被动，但标题让他以为要出事'
    })
    expect(traces.assertionOnly).toBe(false)
  })

  it('卡里没有这两项 → 都是 null（不编、不留空数组），键仍然写出去', () => {
    const traces = parseCardTraces('CARD:ok\nWAIT\nCHAT:\n巳蛇 · 选了第二条')
    expect(traces.arguments).toBeNull()
    expect(traces.emotion).toBeNull()
    expect(traces.assertionOnly).toBe(false)
    // 卡里没写也照写 null：键要在，空着也要能查出来。
    expect(cardTracesOf(traces)).toEqual({ arguments: null, assertionOnly: false, emotion: null })
  })

  it('论证只有一条 → 照实存，并标 assertionOnly（＝断言，不替它凑第二条）', () => {
    const traces = parseCardTraces('论证①：这条对持仓人没有影响｜依据：事实：24 小时价格未变')
    expect(traces.arguments).toHaveLength(1)
    expect(traces.assertionOnly).toBe(true)
  })

  it('占位与拆不开的写法都不算内容：写「未写」＝没写，拆不开的依据整句当类别', () => {
    const traces = parseCardTraces([
      '论证①：未写',
      '论证②：这条会传导到矿工收益｜依据：素材原文',
      '论证③：矿工收益下滑会带来抛压｜依据：读数'
    ].join('\n'))
    expect(traces.arguments).toHaveLength(2)
    expect(traces.arguments?.[0]?.text).toBe('这条会传导到矿工收益')
    expect(traces.arguments?.[0]?.basis).toBe('素材原文')
    expect(traces.arguments?.[0]?.ref).toBe('')
    expect(traces.assertionOnly).toBe(false)
  })

  it('阿拉伯数字序号与半角冒号也认（模型不一定写全角）', () => {
    const traces = parseCardTraces('论证1: 第一句｜依据: 事实: 官网原文\n读者心情: 紧张')
    expect(traces.arguments?.[0]).toEqual({ n: 1, text: '第一句', basis: '事实', ref: '官网原文' })
    expect(traces.emotion?.reader).toBe('紧张')
    expect(traces.emotion?.author).toBe('')
  })
})
