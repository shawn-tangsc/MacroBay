import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import type { MacroReleaseRow } from '@capabilities/event-watch/browser'

import { useMacroReleaseWindow } from './useMacroReleaseWindow'

function eventTimeMs(row: MacroReleaseRow): number {
  if (row.scheduledAt !== undefined) {
    const ms = Date.parse(row.scheduledAt)
    if (Number.isFinite(ms)) return ms
  }
  if (row.scheduledDate !== undefined) {
    const ms = Date.parse(`${row.scheduledDate}T00:00:00.000Z`)
    if (Number.isFinite(ms)) return ms
  }
  return 0
}

function whenText(row: MacroReleaseRow, formatTime: (instant: string) => string): string {
  if (row.scheduledAt !== undefined) return formatTime(row.scheduledAt)
  if (row.scheduledDate !== undefined) return `${row.scheduledDate} 日期`
  return '时刻未定'
}

function stateLabel(row: MacroReleaseRow, nowMs: number): string {
  if (row.releaseStatus === 'published' || row.publishedAt.state === 'present') return '已发布'
  return eventTimeMs(row) < nowMs ? '已到时间' : '预案未写'
}

/** 事件队列：日程列用丑牛发布级读口（一级 + FOMC，未来 7 天）；突发列 D14 未接，写「确认状态未接入」。 */
export function DragonWorkbenchQueueLive({
  oxAvatarUrl,
  monkeyAvatarUrl
}: Readonly<{ oxAvatarUrl: string; monkeyAvatarUrl: string }>): ReactElement {
  const formatTime = useShellTimeFormat()
  const { view, reload } = useMacroReleaseWindow(7)
  const nowMs = Date.now()
  const rows = view.state === 'available'
    ? view.releases.filter((row) => row.eligibility.eligible).sort((left, right) => eventTimeMs(left) - eventTimeMs(right))
    : []

  return (
    <>
      <div className="panel-h"><h2>事件队列</h2><span className="h-right">未来 7 天 · 最近 24 小时</span></div>
      <div className="q-body">
        <div className="q-col">
          <div className="q-h q-col-h"><span className="av sm"><img data-agent-avatar="ox" src={oxAvatarUrl} alt="丑牛" /></span><b>日程事件</b><span>丑牛 · 美国一级</span></div>
          <div className="q-list">
            {view.state === 'loading' ? <LoadingState label="读取中" minHeight={60} /> : null}
            {view.state === 'unavailable' ? (
              <p className="q-sub">日程事件拿不到（{view.failureCode}）<button className="go" type="button" onClick={reload}>再试一次</button></p>
            ) : null}
            {view.state === 'available' && rows.length === 0 ? <p className="q-sub">未来 7 天没有一级日程事件</p> : null}
            {rows.map((row) => (
              <div className="q-row" key={row.releaseKey}>
                <time>{whenText(row, formatTime)}</time>
                <b>{row.title}</b>
                <span className="tag gold">一级</span>
                <span className="chip">{stateLabel(row, nowMs)}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="q-col">
          <div className="q-h q-col-h"><span className="av sm"><img data-agent-avatar="monkey" src={monkeyAvatarUrl} alt="申猴" /></span><b>突发</b><span>申猴确认后手递</span></div>
          <div className="q-list">
            <p className="q-sub">确认状态未接入；突发只做观察与背景，不进建议。</p>
          </div>
        </div>
      </div>
    </>
  )
}
