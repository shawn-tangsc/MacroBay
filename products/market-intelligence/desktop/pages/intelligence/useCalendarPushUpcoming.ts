import { useState } from 'react'

import { channelResultWords } from '@capabilities/briefing/ui'
import { useAnalysisConclusionSendReadiness, sendActionOf } from './useAnalysisConclusionSendReadiness'
import { macroEconomicCalendarClient, type CalendarPushUpcomingView } from '../../shared/ipc/macroEconomicCalendarClient'

/**
 * 日期页「手动触发丑牛播报」的**状态与判据**（用户 2026-12-04）。
 *
 * 抽成一处只为两件事：抽屉与日历组件共用同一份判据（0 条通道 / 读不到通道都不摆按钮，
 * 与「发送到频道」同一份 `sendActionOf`），以及把五态状态机从组件里挪出去，组件保持只管画。
 */
export type CalendarPushUpcomingState = Readonly<{
  /** `undefined` ＝ 不摆按钮（没通道 / 读不到 / 还在读）。 */
  run?: () => Promise<CalendarPushUpcomingView>
  sending: boolean
  note?: string
  noteKind: 'status' | 'rejected'
  /** 点一下：成功点名通道、空窗口说没有、失败写具名原因。 */
  trigger: () => Promise<void>
  /** 失败原因码 → 读者句子；认不出写兜底句。 */
  reasonText: (reasonCode: string | undefined) => string
}>

export function useCalendarPushUpcoming(input: Readonly<{
  open: boolean
  locale: 'zh-CN' | 'en-US'
  text: Readonly<{
    pushUpcomingSent: string; pushUpcomingEmpty: string; pushUpcomingFailed: string
    pushUpcomingCalendarUnreadable?: string
  }>
}>): CalendarPushUpcomingState {
  const readiness = useAnalysisConclusionSendReadiness({ open: input.open })
  const run = sendActionOf(readiness, () => macroEconomicCalendarClient.pushUpcomingToPhone())
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState<string | undefined>(undefined)
  const [noteKind, setNoteKind] = useState<'status' | 'rejected'>('status')
  const words = channelResultWords[input.locale]

  const reasonText = (reasonCode: string | undefined): string =>
    reasonCode === undefined
      ? ''
      : (words.reasons[reasonCode as keyof typeof words.reasons] ?? words.reasonUnknown)

  const plainFailure = (): string =>
    input.text.pushUpcomingFailed.replace(/[：:]?\{reason\}/u, '').trim()

  async function trigger(): Promise<void> {
    if (run === undefined) return
    setSending(true)
    setNote(undefined)
    try {
      const result = await run()
      if (result.state === 'sent') {
        setNoteKind('status')
        setNote(input.text.pushUpcomingSent.replace('{channel}', result.channels.join(' / ') || '—'))
        return
      }
      if (result.state === 'empty') {
        setNoteKind('status')
        setNote(input.text.pushUpcomingEmpty)
        return
      }
      // 读不到日历**不是**「没有要关注的发布」：用专门那句，不落到「没发出去」的兜底。
      if (result.reasonCode === 'calendar-unreadable' && input.text.pushUpcomingCalendarUnreadable !== undefined) {
        setNoteKind('rejected')
        setNote(input.text.pushUpcomingCalendarUnreadable)
        return
      }
      const reason = reasonText(result.reasonCode)
      setNoteKind('rejected')
      setNote(reason === '' ? plainFailure() : input.text.pushUpcomingFailed.replace('{reason}', reason))
    } catch {
      setNoteKind('rejected')
      setNote(plainFailure())
    } finally {
      setSending(false)
    }
  }

  return {
    ...(run === undefined ? {} : { run }),
    sending, ...(note === undefined ? {} : { note }), noteKind, trigger, reasonText
  }
}
