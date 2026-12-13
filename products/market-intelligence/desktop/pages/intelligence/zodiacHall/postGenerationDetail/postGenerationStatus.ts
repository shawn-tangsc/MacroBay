import type { StatusPillTone } from '@platform/ui/components/status-pill'

import { POST_RUN_TEXT } from '../postRunDetail/postRunDetailText'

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

export type StatusPayload = Readonly<{
  detail?: string
  seconds?: number
  /** 契约：`{state, channel, at}`，`at` 可能是 null（没投递记录时整个 delivery 不存在）。 */
  delivery?: Readonly<{ state?: string; channel?: string; reason?: string; at?: string | null }>
}>

export function postGenerationStatusSegmentsOf(
  payload: StatusPayload,
  status: string | undefined,
  resolveText: StatusResolve,
  timeOf: (iso: string) => string
): Readonly<{ segments: readonly string[]; tone: StatusPillTone }> {
  const detail = textOf(payload.detail)
  if (status === 'running') return { segments: [resolveText(POST_RUN_TEXT.outcome.run), detail].filter((part) => part !== ''), tone: TONE.running! }
  // 判「不能出」是合格结论：写「本次不写」，不许借 partial（那在中文表里是「成稿成功」）冒充成稿。
  if (status === 'refused') return { segments: [resolveText(POST_RUN_TEXT.outcome.refused), detail].filter((part) => part !== ''), tone: TONE.refused! }
  const failed = status === 'failed'
  const head = failed
    ? [resolveText(POST_RUN_TEXT.outcome.fail), detail].filter((part) => part !== '').join(' ')
    : resolveText(POST_RUN_TEXT.outcome.ok)
  const delivery = payload.delivery
  const sentAt = delivery === undefined ? '' : timeOf(textOf(delivery.at))
  const send = delivery?.state === 'sent'
    ? [resolveText(POST_RUN_TEXT.send.sent), sentAt].filter((part) => part !== '').join(' ')
    : delivery?.state === 'failed'
      ? resolveText(POST_RUN_TEXT.send.failed)
      // `none`＝没接推送，本来就没有「发出」这个动作：第二段不出现，只留第三段「手机 未投递」。
      : ''
  const reason = textOf(delivery?.reason ?? '')
  const phone = delivery === undefined
    ? ''
    : delivery.state === 'sent'
      ? [resolveText(POST_RUN_TEXT.statusPhone), resolveText(POST_RUN_TEXT.phone.ok)].join(' ')
      : delivery.state === 'failed'
        ? `${[resolveText(POST_RUN_TEXT.statusPhone), resolveText(POST_RUN_TEXT.phoneNotDelivered)].join(' ')}${reason === '' ? '' : `（${reason}）`}`
        : delivery.state === 'none' ? [resolveText(POST_RUN_TEXT.statusPhone), resolveText(POST_RUN_TEXT.phone.none)].join(' ') : ''
  return { segments: [head, send, phone].filter((part) => part !== ''), tone: failed ? TONE.failed! : TONE.ok! }
}
