import { describe, expect, it } from 'vitest'

import { channelResultWords } from './channelResultText'

/**
 * 「失败要说人话」（用户 2026-12-06）。
 *
 * 22:0x 那次手动播报的界面只有一句「这次没成功，原因还不认识」——原因码是真的，
 * 只是这句文案表里没有它。所以这里钉两件事：
 * 1. 播报这条链路能给出的每个失败码，都必须有一句具体的话；
 * 2. 兜底句本身必须给出**可执行动作**，不能是一句「不知道」。
 *
 * 反向：删掉任一码 → 红；把兜底句改回「原因还不认识」→ 红。
 */
const broadcastFailureCodes = [
  'channel-rejected',
  'push-backoff',
  'unknown-after-send',
  'delivery-no-target-bound',
  'delivery-ambiguous-target',
  'push-unavailable',
  // 日历播报告诉我们「日期类那一路」与「手机那一跳」两层的码（2026-12-06）。
  'option-expiry-unreadable',
  'closures-unreadable',
  'calendar-unreadable',
  'push-not-attempted',
  'no-receipt',
  'daily-limit-reached',
  'minimum-gap-active',
  'unknown-event-type'
] as const

describe('失败原因码 → 读者句子', () => {
  for (const locale of ['zh-CN', 'en-US'] as const) {
    it(`${locale}：播报能给出的每个码都有一句具体的话，且不是兜底句`, () => {
      const words = channelResultWords[locale]
      const reasons = words.reasons as Record<string, string | undefined>
      for (const code of broadcastFailureCodes) {
        const sentence = reasons[code]
        expect(sentence, `${locale} 缺 ${code} 的文案`).toBeDefined()
        expect(sentence).not.toBe(words.reasonUnknown)
      }
    })

    it(`${locale}：兜底句给出可执行动作，不是「不知道」`, () => {
      const fallback = channelResultWords[locale].reasonUnknown
      // 中文要指向「再点一次」或「通道设置」；英文同理。
      const actionable = locale === 'zh-CN'
        ? /再点|通道|更新/.test(fallback)
        : /try again|channel|update/i.test(fallback)
      expect(actionable, `兜底句没有可执行动作：${fallback}`).toBe(true)
    })
  }
})
