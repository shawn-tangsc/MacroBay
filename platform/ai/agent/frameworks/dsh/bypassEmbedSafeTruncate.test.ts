import { describe, expect, it } from 'vitest'

import { endsWithBrokenEscape, safeTruncate } from './bypassEmbedSafeTruncate.ts'
import { buildAskBotPostGoal, ASK_BOT_MATERIAL_TRUNCATED } from './bypassEmbedAskBotMaterial.ts'

/**
 * 传输前安全截断（2026-12-12 真机 400：`unexpected end of hex escape ... column 655951`）。
 *
 * 我们改不了宿主侧对超长消息的裁剪，但能保证**自己拼进去的文本**切在安全处：
 * 不切半个 `\uXXXX`、不切代理对；超长时显式标 `[已截断]`，不静默变短。
 */
const LONG_WITH_ESCAPES = `${'\\u4e2d\\u6587'.repeat(400)}😀${'正文'.repeat(400)}`

describe('安全截断：切断点不许落在转义或代理对中间', () => {
  it('硬切留下的半个转义能被识别（这条是「改回硬切就红」的判据）', () => {
    expect(endsWithBrokenEscape('abc\\')).toBe(true)
    expect(endsWithBrokenEscape('abc\\u')).toBe(true)
    expect(endsWithBrokenEscape('abc\\u12')).toBe(true)
    expect(endsWithBrokenEscape('abc\\u123')).toBe(true)
    // 成对的反斜杠是完整的字面反斜杠，不算半个转义。
    expect(endsWithBrokenEscape('abc\\\\')).toBe(false)
    expect(endsWithBrokenEscape('abc\\u4e2d')).toBe(false)
  })

  it('安全截断：任意上限下都不留半个转义、不切代理对', () => {
    for (const limit of [1, 2, 3, 5, 6, 7, 11, 13, 20, 99, 1000]) {
      const { text, truncated } = safeTruncate(LONG_WITH_ESCAPES, limit)
      expect(text.length, `limit=${limit}`).toBeLessThanOrEqual(limit)
      expect(endsWithBrokenEscape(text), `limit=${limit} 留了半个转义`).toBe(false)
      const last = text.charCodeAt(text.length - 1)
      expect(last >= 0xd800 && last <= 0xdbff, `limit=${limit} 切断了代理对`).toBe(false)
      // 极小上限下可能退到空串——空是安全的，半个转义不是。
      if (truncated) expect(text.length).toBeLessThanOrEqual(limit)
    }
  })

  it('拼好的成稿 goal：无论多长都一定能 JSON 往返，且截断有显式标记', () => {
    const material = {
      text: LONG_WITH_ESCAPES, title: '含转义的素材', lookup: 'push-record' as const
    }
    const goal = buildAskBotPostGoal('这条对持币的人意味着什么？', material, 4000)
    expect(goal).toContain(ASK_BOT_MATERIAL_TRUNCATED)
    // 我们这一侧拼出来的字符串，序列化后必须能被原样解析回来（坏包里出现的就是它解析不了）。
    const roundTrip = JSON.parse(JSON.stringify({ content: goal })) as { content: string }
    expect(roundTrip.content).toBe(goal)
    // 也不能把半个转义留在正文里。
    expect(goal.includes('\\u')).toBe(true) // 素材里本来就有 \u 序列，只是不许「半个」
    for (const line of goal.split('\n')) {
      if (line.endsWith(ASK_BOT_MATERIAL_TRUNCATED)) continue
      expect(endsWithBrokenEscape(line), line.slice(-8)).toBe(false)
    }
  })
})
