import { describe, expect, it } from 'vitest'

import { channelAttachmentOnlyTurn, channelTextWithAttachmentsTurn } from './channelAttachmentTurnText'

const image = (overrides: Partial<{ kind: 'image' | 'file'; stableRef: string; name: string | null; mimeType: string; sizeBytes: number | null }> = {}) => ({
  kind: 'image' as const,
  stableRef: 'qq:file:stable-1',
  name: null,
  mimeType: 'image/png',
  sizeBytes: 1024,
  ...overrides
})

/**
 * 「只带图、没有配文」那一轮（0.4.5 缺陷）：气泡与模型拿到的东西**必须分开**。
 *
 * - 气泡里只描述发生了什么：`收到 1 张图片，没有文字。`——不许替读者表态（那会读成读者在说
 *   「我看不到内容」），所以能力边界一个词都不许出现在这一句里；
 * - 模型拿到的 `text` 里才有引用与那条约束：只有引用、没有画面时只确认收到、不许描述或猜测画面。
 *
 * 数字形式是刻意的：单条「收到 1 张图片」与多条「收到 3 个附件」同一个句式。
 */
describe('the turn an attachment-only channel message produces', () => {
  it('keeps the reader bubble to what happened, with no capability claim in it', () => {
    const zh = channelAttachmentOnlyTurn('zh-CN', [image()])
    expect(zh.displayText).toBe('收到 1 张图片，没有文字。')
    // 气泡里不许出现这些词：它们等于让读者替我们表态。
    for (const claim of ['看不到', '读不到', '这一版', '附件引用']) {
      expect(zh.displayText).not.toContain(claim)
    }
    expect(zh.displayText).not.toContain('qq:file:')
    expect(channelAttachmentOnlyTurn('en-US', [image()]).displayText).toBe('Received 1 image, with no text.')
  })

  it('counts several attachments in the same numeric voice', () => {
    const zh = channelAttachmentOnlyTurn('zh-CN', [
      image(),
      image({ kind: 'file', stableRef: 'qq:file:doc-9', name: '报表.pdf', mimeType: 'application/pdf', sizeBytes: null })
    ])
    expect(zh.displayText).toBe('收到 2 个附件，没有文字。')
  })

  it('gives the model the references and the rule that forbid guessing the picture', () => {
    const zh = channelAttachmentOnlyTurn('zh-CN', [image()])
    expect(zh.text.startsWith(zh.displayText)).toBe(true)
    expect(zh.text).toContain('qq:file:stable-1')
    // 要求写在这里（进提示词，不是句式守卫）：用工具按 ref 读；读不了就照实说；不许描述或猜测画面。
    expect(zh.text).toContain('Acknowledge receipt')
    expect(zh.text).toContain('mcp__macrobay__read_channel_attachment')
    expect(zh.text).toContain('Do not describe or guess')
  })
})

/**
 * 带配文 + 附件（用户 2026-12-14 真机）：读者发「截图 + 一句话」，模型只收到那句话、完全不知道有图。
 * 口径：气泡里仍是读者那句话（逐字不变），模型那一轮追加附件引用行；没附件时逐字不变。
 */
describe('the turn a channel message with text and attachments produces', () => {
  it('模型那一轮同时含原话与附件引用行（带工具名），气泡仍是原话', () => {
    const text = '让巳蛇基于目前的戌狗驾驶舱出一个稿子'
    const turn = channelTextWithAttachmentsTurn('zh-CN', text, [{
      kind: 'image', stableRef: 'telegram:file:abc', name: 'shot.png', mimeType: 'image/jpeg', sizeBytes: 1, capture: { state: 'stored', fileRef: 'sha256:abc' }
    }])
    expect(turn.displayText).toBe(text)
    expect(turn.text.startsWith(text)).toBe(true)
    expect(turn.text).toContain('image image/jpeg ref=telegram:file:abc')
    expect(turn.text).toContain('mcp__macrobay__read_channel_attachment')
    expect(turn.text).toContain('按 ref 读')
  })

  it('多张附件逐行列出，同一套 ref 格式', () => {
    const turn = channelTextWithAttachmentsTurn('en-US', 'look', [
      { kind: 'image', stableRef: 'telegram:file:a', name: null, mimeType: 'image/png', sizeBytes: 1 },
      { kind: 'file', stableRef: 'telegram:file:b', name: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 1 }
    ])
    expect(turn.text).toContain('ref=telegram:file:a')
    expect(turn.text).toContain('ref=telegram:file:b')
    expect(turn.displayText).toBe('look')
  })
})
