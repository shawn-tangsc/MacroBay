import { LoadingSpinner } from '@platform/ui/components/loading'

import type { MacroIndicatorDrawerText } from './macroIndicatorDrawerText'
import type { CalendarPushUpcomingState } from './useCalendarPushUpcoming'

/**
 * 日期页手动触发丑牛播报的**两个纯展示件**（用户 2026-12-04）：
 * 按钮（发送中换成转圈 + 那句「正在发到手机…」）与头部行下方那行结果句。
 *
 * 从 `MiniReleaseCalendar` 抽出来只为体积门禁；判据与状态机在 `useCalendarPushUpcoming`，
 * 这里不判任何东西——`run === undefined` 就是「不摆按钮」，由 hook 按通道就绪与否给。
 */
export function MinicalPushUpcomingButton(input: Readonly<{
  push: CalendarPushUpcomingState
  text: MacroIndicatorDrawerText['minicalTools']
}>): React.ReactElement | null {
  if (input.push.run === undefined) return null
  return (
    <button className="mk-textbtn mk-minical__pushupcoming" type="button"
      aria-label={input.text.pushUpcoming} disabled={input.push.sending}
      onClick={() => { void input.push.trigger() }}>
      {input.push.sending
        ? <><LoadingSpinner size="sm" /><span>{input.text.pushUpcomingSending}</span></>
        : input.text.pushUpcoming}
    </button>
  )
}

export function MinicalPushUpcomingNote(input: Readonly<{ push: CalendarPushUpcomingState }>): React.ReactElement | null {
  if (input.push.note === undefined) return null
  return (
    <div className={`mk-minical__note${input.push.noteKind === 'rejected' ? ' is-alert' : ''}`}
      role={input.push.noteKind === 'rejected' ? 'alert' : 'status'}>{input.push.note}</div>
  )
}
