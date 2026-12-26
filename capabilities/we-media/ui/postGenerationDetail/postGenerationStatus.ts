import type { StatusPillTone } from '@platform/ui/components/status-pill'

import { POST_RUN_TEXT } from '../postRunDetail/postRunDetailText'
import { postConclusionOf } from '../../contracts/postRunOutcome'

/**
 * 状态条的各段（界面设计 2026-12-13 不签意见；§9.40 手机推送词表）：
 * 首词 · 推送结局（如「已推送手机 HH:MM」／「未推送手机」） · 已发。
 *
 * 为什么必须是 span（渲染侧负责）：共用 CSS 只给 `.post-run__status > span:first-child`
 * 上色（`postRunDetail.css:111-119`，成功走 accent、`[data-tone='bad']` 走 danger），
 * 纯文本没有 span，失败也不变红。
 *
 * 第二段的时刻取手机推送那一刻（优先 readyPush.at，旧记录 delivery.at），秒数不进状态条——
 * 秒数在 ⑧ 发布组的「用时」。没有推送/投递记录时第二、三段不出现：「没有记录」不等于「没发出去」。
 */
export type StatusResolve = (key: string, params?: Record<string, string | number>) => string

const TONE: Readonly<Record<string, StatusPillTone>> = Object.freeze({ ok: 'ok', failed: 'bad', running: 'info', refused: 'warn' })

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const isoTextOf = (value: unknown): string => {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString()
  return textOf(value)
}

export type DeliveryStateKey = Exclude<keyof typeof POST_RUN_TEXT.deliverState, 'confirmed'>

export type DeliveryLike = Readonly<{
  state?: string
  channel?: string
  reason?: string
  at?: string | number | null
}>

export type ReadyPushLike = Readonly<{
  state?: string
  channel?: string
  at?: string | number | null
  reason?: string
}>

export type PhonePushDisplay = Readonly<{
  key?: DeliveryStateKey
  at: string
  reason: string
  confirmed: boolean
}>

/**
 * 成稿推送显示的唯一映射（状态条与 ⑨ 发布组「手机」共用）：
 * ① `readyPush` 存在时读它（新记录）；② 缺席才退回旧 `delivery`；
 * ③ `delivery.channel='confirm'`/`reason='user-confirmed-send'` 是发送确认记录：有 `readyPush` 时仍按它显示，
 *    缺席（旧成稿点发送）时显示「未推送手机」；只在状态条追加「已发」段。
 */
export function phonePushDisplayOf(input: Readonly<{
  delivery?: DeliveryLike
  readyPush?: ReadyPushLike | null
}>): PhonePushDisplay {
  const delivery = input.delivery
  const confirmed = delivery?.channel === 'confirm' || delivery?.reason === 'user-confirmed-send'
  const readyPush = input.readyPush
  if (readyPush !== undefined && readyPush !== null) {
    const state = textOf(readyPush.state)
    const at = isoTextOf(readyPush.at)
    const reason = textOf(readyPush.reason)
    if (state === 'sent') return { key: 'sent', at, reason, confirmed }
    if (state === 'failed') return { key: 'failed', at, reason, confirmed }
    if (state === 'no-channel') return { key: 'nochannel', at, reason, confirmed }
    if (state === 'unconfirmed') return { key: 'unconfirmed', at, reason, confirmed }
    if (state === 'none') return { key: 'none', at, reason, confirmed }
    return { at: '', reason: '', confirmed }
  }
  if (confirmed) return { key: 'none', at: '', reason: '', confirmed: true }
  const state = textOf(delivery?.state)
  const at = isoTextOf(delivery?.at)
  const reason = textOf(delivery?.reason)
  if (state === 'sent') return { key: 'sent', at, reason, confirmed: false }
  if (state === 'failed') return { key: 'failed', at, reason, confirmed: false }
  if (state === 'unconfirmed') return { key: 'unconfirmed', at, reason, confirmed: false }
  if (state === 'no-channel') return { key: 'nochannel', at, reason, confirmed: false }
  if (state === 'none') return { key: reason === 'no-channel' ? 'nochannel' : 'none', at, reason, confirmed: false }
  return { at: '', reason: '', confirmed: false }
}

export function deliveryStateKeyOf(input: Readonly<{
  delivery?: DeliveryLike
  readyPush?: ReadyPushLike | null
}>): DeliveryStateKey | undefined {
  return phonePushDisplayOf(input).key
}

export function deliveryStateTextOf(
  input: Readonly<{ delivery?: DeliveryLike; readyPush?: ReadyPushLike | null }>,
  resolveText: StatusResolve
): string {
  const key = deliveryStateKeyOf(input)
  return key === undefined ? '' : resolveText(POST_RUN_TEXT.deliverState[key])
}

export type StatusPayload = Readonly<{
  detail?: string
  seconds?: number
  /** 旧记录：`{state, channel, at}`；成稿终态 `none+awaiting-send` 现在显示「未推送手机」。 */
  delivery?: DeliveryLike
  /** §9.40 新记录：成稿推手机结局（优先于 delivery）。 */
  readyPush?: ReadyPushLike | null
}>

/**
 * 两条轴（用户 2026-12-14）：**稿生成＝成稿成功；推没推到手机是另一个状态位**。
 * 所以结论只看 `payload.post` 有没有成品，推送失败不改结论；手机推送单独一段（已推送手机／没推到手机／
 * 推了手机但没回执／无可用频道／未推送手机），`readyPush` 与 `delivery` 都不存在就不画那一段
 * （没有记录 ≠ 失败）；发送确认记录另追加「已发」段。
 */
export function postGenerationStatusSegmentsOf(
  payload: StatusPayload,
  status: string | undefined,
  resolveText: StatusResolve,
  timeOf: (iso: string) => string
): Readonly<{ segments: readonly string[]; tone: StatusPillTone }> {
  const detail = textOf(payload.detail)
  const conclusion = postConclusionOf({ payload, status })
  // 四档同出一处：进行中／成稿成功／成稿未成／本次不写（判「不能出」是合格结论）。
  const head = conclusion === 'run'
    ? [resolveText(POST_RUN_TEXT.outcome.run), detail].filter((part) => part !== '').join(' ')
    : conclusion === 'ok'
      ? resolveText(POST_RUN_TEXT.outcome.ok)
      : conclusion === 'refused'
        // 判「不能出」：首段只写「本次不写」，原因原话单列一段（不改写）。
        ? resolveText(POST_RUN_TEXT.outcome.refused)
        // 没成稿才是「成稿未成」；这里附上业务给的原因原话，不改写。
        : [resolveText(POST_RUN_TEXT.outcome.fail), detail].filter((part) => part !== '').join(' ')
  const display = phonePushDisplayOf(payload)
  const phoneText = display.key === undefined ? '' : resolveText(POST_RUN_TEXT.deliverState[display.key])
  const sentAt = display.key === 'sent' && display.at !== '' ? timeOf(display.at) : ''
  const delivered = display.key === 'sent'
    ? [phoneText, sentAt].filter((part) => part !== '').join(' ')
    : phoneText
  const confirmed = display.confirmed ? resolveText(POST_RUN_TEXT.deliverState.confirmed) : ''
  const reasonSegment = conclusion === 'refused' ? detail : ''
  return {
    segments: [head, reasonSegment, delivered, confirmed].filter((part) => part !== ''),
    tone: conclusion === 'run' ? TONE.running! : conclusion === 'ok' ? TONE.ok! : conclusion === 'refused' ? TONE.refused! : TONE.failed!
  }
}
