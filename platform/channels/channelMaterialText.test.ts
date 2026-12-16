import { describe, expect, it } from 'vitest'

import { looksLikeCardName, materialItemIdOf, materialNewsTitleOf } from './channelMaterialText'

/**
 * 引用材料里的素材 id / 标题（2026-12-14 真机）：
 * 用户把 id 挪到了消息**头部第二行**，正文再长、被截断也不影响它。
 * 解析只认确定性形状：行首标签 `素材 id：…` / `Item id: …`，或正文里 `item-<source>:<数字>`；
 * 取不到就是 undefined——不回落「最近一条」、不按时间猜。
 */
const ITEM = 'item-binance-square-news:398483682207362'

describe('素材 id：从消息里的确定性位置取，不依赖正文长短', () => {
  it('① id 在头部第二行、正文很长且被截断 → 仍能逐字取到', () => {
    const text = [
      '🐵 申猴 · 重点舆情',
      `素材 id：${ITEM}`,
      '刚刚收到消息：US Leveraged Chip ETFs Repeat Korea\'s $12 Billion Wipeout',
      '',
      '## 发生了什么',
      '- 正文第一段……',
      '被截断到这里'
    ].join('\n')
    expect(materialItemIdOf(text)).toBe(ITEM)
    // 标题仍从「刚刚收到消息：」那一行取，不拿卡名顶。
    expect(materialNewsTitleOf(text)).toBe("US Leveraged Chip ETFs Repeat Korea's $12 Billion Wipeout")
  })

  it('② id 在末尾（旧位置）也能取到；中英标签、全/半角冒号都收', () => {
    const text = `刚刚收到消息：某新闻\n\n正文…\n\n素材 id: ${ITEM}`
    expect(materialItemIdOf(text)).toBe(ITEM)
    expect(materialItemIdOf(`Item id：${ITEM}\n正文`)).toBe(ITEM)
  })

  it('③ 没有标签行、但正文里出现条目键形状 → 取形状；都没有 → undefined', () => {
    expect(materialItemIdOf(`原文见 https://example.com/post/398483682207362 ，键：${ITEM}`)).toBe(ITEM)
    expect(materialItemIdOf('只有一段没有 id 的正文')).toBeUndefined()
  })

  it('④ 卡名不当标题：`🐵 申猴 · 重点舆情` 只是抬头', () => {
    expect(looksLikeCardName('🐵 申猴 · 重点舆情')).toBe(true)
    expect(looksLikeCardName("US Leveraged Chip ETFs Repeat Korea's $12 Billion Wipeout")).toBe(false)
  })
})
