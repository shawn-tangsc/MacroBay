import { describe, expect, it } from 'vitest'

import { normalizeTelegramUpdate } from './TelegramUpdateNormalizer'

/** 手机「回复某条推送」：入站必须把「他在回哪一条」带出去（原生 message id）。 */
describe('telegram reply association', () => {
  it('keeps “which message is this replying to” as the native id, and nothing for a plain message', () => {
    // 手机「回复某条推送」时，后端必须知道他在回哪一条；身份只用原生 id，不引平台枚举。
    const reply = normalizeTelegramUpdate({
      update_id: 9,
      message: {
        message_id: 10,
        reply_to_message: { message_id: 450, text: '12/07 17:30 发布 · Eurostat · https://ec.europa.eu/eurostat' },
        chat: { id: 7, type: 'private' }, from: { id: 4 }, text: '这条怎么看？'
      }
    })
    expect(reply?.replyToProviderMessageId).toBe('450')
    // 被引用原文也带出去：来源角色查不到时，模型仍要知道他在回什么。
    expect(reply?.replyToProviderText).toContain('ec.europa.eu')

    const plain = normalizeTelegramUpdate({
      update_id: 10,
      message: { message_id: 11, chat: { id: 7, type: 'private' }, from: { id: 4 }, text: '普通一句' }
    })
    expect(plain).not.toHaveProperty('replyToProviderMessageId')
  })

})
