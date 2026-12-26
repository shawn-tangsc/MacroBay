import type { StatusPillTone } from '@platform/ui/components/status-pill'

import { POST_RUN_TEXT } from '../postRunDetail/postRunDetailText'
import { postConclusionOf } from '../../contracts/postRunOutcome'

/**
 * 状态条的三段（界面设计 2026-12-13 不签意见）：首词 · 已发出 HH:MM · 手机 X。
 *
 * 为什么必须是 span（渲染侧负责）：共用 CSS 只给 `.post-run__status > span:first-child`
 * 上色（`postRunDetail.css:111-119`，成功走 accent、`[data-tone='bad']` 走 danger），
 * 纯文本没有 span，失败也不变红。
 *
 * 第二段的时刻取手机推送那一刻（`delivery.at`），秒数不进状态条——秒数在 ⑧ 发布组的「用时」。
 * 没有投递记录（`delivery` 缺席）时第二、三段整段不出现：「没有记录」不等于「没发出去」。
 */
export type StatusResolve = (key: string, params?: Record<string, string | number>) => string

const TONE: Readonly<Record<string, StatusPillTone>> = Object.freeze({ ok: 'ok', failed: 'bad', running: 'info', refused: 'warn' })

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export type DeliveryStateKey = keyof typeof POST_RUN_TEXT.deliverState

/**
 * 投递 state + reason → 文案键（唯一一处查表；状态条与 ⑨ 发布组「手机」共用）。
 * 只认记录里的值与原因，不改写入语义；reason 缺失不猜，按中性「未发送」。
 */
export function deliveryStateKeyOf(
  delivery: Readonly<{ state?: string; reason?: string }> | undefined
): DeliveryStateKey | undefined {
  const state = delivery?.state
  const reason = typeof delivery?.reason === 'string' ? delivery.reason.trim() : ''
  if (state === 'sent') return 'sent'
  if (state === 'failed') return 'failed'
  if (state === 'unconfirmed') return 'unconfirmed'
  if (state === 'no-channel') return 'nochannel'
  if (state === 'none') {
    if (reason === 'awaiting-send') return 'awaitingSend'
    if (reason === 'no-channel') return 'nochannel'
    return 'none'
  }
  return undefined
}

export function deliveryStateTextOf(
  delivery: Readonly<{ state?: string; reason?: string }> | undefined,
  resolveText: StatusResolve
): string {
  const key = deliveryStateKeyOf(delivery)
  return key === undefined ? '' : resolveText(POST_RUN_TEXT.deliverState[key])
}

export type StatusPayload = Readonly<{
  detail?: string
  seconds?: number
  /** 契约：`{state, channel, at}`，`at` 可能是 null（没投递记录时整个 delivery 不存在）。 */
  delivery?: Readonly<{ state?: string; channel?: string; reason?: string; at?: string | null }>
}>

/**
 * 两条轴（用户 2026-12-14）：**稿生成＝成稿成功；推没推到手机是另一个状态位**。
 * 所以结论只看 `payload.post` 有没有成品，投递失败不改结论；投递单独一段（已发出／未发出／
 * 发出但没回执／无可用频道），`delivery` 整个不存在就不画那一段（没有记录 ≠ 失败）。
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
  const delivery = payload.delivery
  const sentAt = delivery === undefined ? '' : timeOf(textOf(delivery.at))
  const deliveryKey = deliveryStateKeyOf(delivery)
  const deliveryText = deliveryStateTextOf(delivery, resolveText)
  const delivered = deliveryKey === 'sent'
    ? [deliveryText, sentAt].filter((part) => part !== '').join(' ')
    : deliveryText
  const reasonSegment = conclusion === 'refused' ? detail : ''
  return {
    segments: [head, reasonSegment, delivered].filter((part) => part !== ''),
    tone: conclusion === 'run' ? TONE.running! : conclusion === 'ok' ? TONE.ok! : conclusion === 'refused' ? TONE.refused! : TONE.failed!
  }
}
