import type { TelegramMessage, TelegramNormalizedUpdate, TelegramUpdate } from './TelegramContracts'
import { stableTelegramAttachment } from './TelegramContracts'

export function normalizeTelegramUpdate(update: TelegramUpdate, botUsername?: string): TelegramNormalizedUpdate | null {
  if (!Number.isSafeInteger(update.update_id) || update.update_id < 0) return null
  const message = update.message ?? update.channel_post
  if (!message || !isMessage(message)) return null
  const conversationKind = message.chat.type === 'private' ? 'direct' : message.chat.type === 'channel' ? 'channel' : 'group'
  const text = (message.text ?? message.caption)?.slice(0, 64 * 1024)
  const entities = message.entities ?? message.caption_entities ?? []
  // Group authorization relies on Telegram entity offsets, not unstructured text matching.
  const mentioned = entities
    .filter((entity) => entity.type === 'mention' && text !== undefined)
    .map((entity) => text!.slice(entity.offset, entity.offset + entity.length).toLowerCase())
  const ourMention = botUsername === undefined ? undefined : `@${botUsername.toLowerCase()}`
  const mentionedBotByTag = ourMention !== undefined && mentioned.includes(ourMention)
  // 回复**我这条推送**等于对我说话（用户 2026-12-10 真机：引用一条推送回「写一篇帖子」，
  // 没有 @ 就被当成没人说话，读到他那边就是「发了没反应」）。
  // 边界：被引用那条必须确实是本 bot 发的；同一条里 @ 了别的角色就不抢答。
  const replyToOwnMessage = botUsername !== undefined
    && message.reply_to_message?.from?.username?.toLowerCase() === botUsername.toLowerCase()
  const mentionedOthers = ourMention !== undefined && mentioned.some((value) => value !== ourMention)
  const mentionedBot = conversationKind === 'direct' || mentionedBotByTag || (replyToOwnMessage && !mentionedOthers)
  const photo = message.photo?.at(-1)
  const attachments = [
    photo ? stableTelegramAttachment({ kind: 'image', fileId: photo.file_id, mimeType: photo.mime_type, size: photo.file_size }) : null,
    message.document ? stableTelegramAttachment({ kind: 'file', fileId: message.document.file_id, name: message.document.file_name, mimeType: message.document.mime_type, size: message.document.file_size }) : null
  ].filter((attachment): attachment is NonNullable<typeof attachment> => Boolean(attachment))
  // 「你在回哪一条」必须一路带到派发：原生 message id，跨平台不引平台枚举。
  const replyTo = message.reply_to_message?.message_id
  const replyToProviderMessageId = typeof replyTo === 'number' && Number.isSafeInteger(replyTo) && replyTo > 0
    ? String(replyTo)
    : undefined
  // 被引用那条的原文：**不知道来源角色也该知道他在回什么**（用户 2026-12-07 真机）。
  const replyToText = (message.reply_to_message?.text ?? message.reply_to_message?.caption)?.slice(0, 64 * 1024)
  const quotedFrom = message.reply_to_message?.from
  // 被引用者是「本 bot 自己」还是「别的（人或别的 bot）」：知道是别人就记 false，
  // 完全拿不到作者才是 undefined（那才是判不了归属）。
  const replyToFromBot = quotedFrom === undefined
    ? undefined
    : quotedFrom.is_bot === true && botUsername !== undefined
      ? quotedFrom.username?.toLowerCase() === botUsername.toLowerCase()
      : false
  const userLabel = (message.from?.first_name ?? message.from?.username ?? '').trim().slice(0, 128)
  return {
    eventKey: `telegram:update:${update.update_id}`,
    messageKey: `telegram:message:${message.message_id}`,
    conversationKey: `telegram:chat:${message.chat.id}`,
    userKey: `telegram:user:${message.from?.id ?? message.chat.id}`,
    ...(userLabel ? { userLabel } : {}),
    conversationKind,
    mentionedBot,
    ...(text ? { text } : {}),
    ...(replyToProviderMessageId === undefined ? {} : { replyToProviderMessageId }),
    ...(replyToText === undefined || replyToText.trim().length === 0 ? {} : { replyToProviderText: replyToText }),
    ...(replyToFromBot === undefined ? {} : { replyToFromBot }),
    ...(attachments.length ? { attachments } : {})
  }
}

function isMessage(value: TelegramMessage): boolean {
  return Number.isSafeInteger(value.message_id) && value.chat && (typeof value.chat.id === 'string' || Number.isSafeInteger(value.chat.id))
}
