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

/**
 * 事件队列（单列，用户 2026-12-24：不用丑牛一列、申猴一列）：
 * 只列丑牛发布级读口（未来 7 天一级 + FOMC）的真实事件；突发要等申猴确认（D14）接入后再显示。
 */
export function DragonWorkbenchQueueLive(): ReactElement {
  const formatTime = useShellTimeFormat()
  // 日程队列只看未来 7 天；过去已发布的场次不进队列（用户 2026-12-24：怎么是过去的事件？）。
  const { view, reload } = useMacroReleaseWindow(7)
  const nowMs = Date.now()
  const rows = view.state === 'available'
    ? view.releases
      .filter((row) => row.eligibility.eligible)
      .filter((row) => eventTimeMs(row) >= nowMs - 60_000)
      .sort((left, right) => eventTimeMs(left) - eventTimeMs(right))
    : []

  return (
    <>
      <div className="panel-h"><h2>事件队列</h2><span className="h-right">未来 7 天</span></div>
      <div className="q-body">
        <div className="q-col">
          <div className="q-list">
            {view.state === 'loading' ? <LoadingState label="读取中" minHeight={60} /> : null}
            {view.state === 'unavailable' ? (
              <p className="q-sub">事件拿不到（{view.failureCode}）<button className="go" type="button" onClick={reload}>再试一次</button></p>
            ) : null}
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
      </div>
    </>
  )
}
