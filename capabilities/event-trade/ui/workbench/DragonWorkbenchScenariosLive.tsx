import { useEffect, useRef, useState, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import type { MacroReleaseFactValueState, MacroReleaseRow } from '@capabilities/event-watch/browser'
import { policyPathReadingClient, usePolicyPathReading } from '@capabilities/macro-research/ui'

import { policyOutcomeLabel } from '../format/eventTradePresentation'
import { useMacroReleaseWindow, useNextKnownRelease } from './useMacroReleaseWindow'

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

function factText(state: MacroReleaseFactValueState, unit?: string): string {
  if (state.state === 'present') return `${state.value}${unit ?? ''}`
  if (state.state === 'missing') return '没有'
  return '拿不到'
}

function marketPricing(row: MacroReleaseRow): string {
  const consensus = row.polymarketConsensus
  if (consensus.state === 'ok') return `${consensus.value}${row.primaryMeasure.unit ?? ''}`
  if (consensus.state === 'unavailable') return '拿不到'
  return '—'
}

function thresholdText(row: MacroReleaseRow): string {
  if (row.threshold === null) return '—'
  return row.threshold.kind === 'pp' ? `±${row.threshold.value}pp` : `${row.threshold.value}%`
}

function whenText(row: MacroReleaseRow, formatTime: (instant: string) => string): string {
  if (row.scheduledAt !== undefined) return formatTime(row.scheduledAt)
  if (row.scheduledDate !== undefined) return `${row.scheduledDate} · 待排时刻`
  return '时刻未定'
}

function tabLabel(row: MacroReleaseRow, formatTime: (instant: string) => string): string {
  const when = row.scheduledAt !== undefined ? formatTime(row.scheduledAt) : row.scheduledDate ?? '时刻未定'
  return `${when} · ${row.title}`
}

function isUpcoming(row: MacroReleaseRow, fromMs: number): boolean {
  if (!row.eligibility.eligible) return false
  return eventTimeMs(row) >= fromMs
}

/** 接下来事件与情景预案（B4a 真实日程）：只放丑牛一级 12 码 + FOMC；预案还没写就写「预案未写」，不造分支。 */
export function DragonWorkbenchScenariosLive(): ReactElement {
  const formatTime = useShellTimeFormat()
  const { view, reload } = useMacroReleaseWindow(14)
  const policy = usePolicyPathReading(policyPathReadingClient, true)
  const reading = policy.result?.state === 'available' ? policy.result.reading : undefined
  const headerRef = useRef<HTMLDivElement | null>(null)

  // 旧版曾在没有事件时给 #scen 加 hidden 并给根节点加 is-no-scen；热更新后这些残留会让卡片
  // 继续被 CSS 隐藏、空出整行高度。挂载时把残留状态清掉，保证卡片始终可见。
  useEffect(() => {
    const section = headerRef.current?.closest<HTMLElement>('#scen')
    if (section == null) return
    section.removeAttribute('hidden')
    section.closest('.dragon-wb')?.classList.remove('is-no-scen')
  }, [])
  const [index, setIndex] = useState(0)
  const fromMs = Date.now() - 60_000
  const events = view.state === 'available'
    ? view.releases.filter((row) => isUpcoming(row, fromMs)).sort((left, right) => eventTimeMs(left) - eventTimeMs(right))
    : []
  // D6：短窗口（14 天）没有下一场时，向更宽窗口找下一个已知日程；只展示最早一条。
  const wideView = useNextKnownRelease(400, view.state === 'available' && events.length === 0)
  const wideEvents = wideView?.state === 'available'
    ? wideView.releases.filter((row) => isUpcoming(row, fromMs)).sort((left, right) => eventTimeMs(left) - eventTimeMs(right)).slice(0, 1)
    : []
  const shownEvents = events.length > 0 ? events : wideEvents
  const at = shownEvents.length === 0 ? 0 : Math.min(index, shownEvents.length - 1)
  const current = shownEvents[at]
  const currentDay = current === undefined ? undefined : current.scheduledDate ?? current.scheduledAt?.slice(0, 10)
  const fomcReading = current?.isFomc === true && reading !== undefined && currentDay === reading.meetingDate ? reading : undefined
  const policyPending = policy.result === undefined
  const fomcPricing = fomcReading?.probability === undefined
    ? (policyPending ? '…' : '拿不到')
    : `${policyOutcomeLabel(fomcReading.probability.outcome)} ${(fomcReading.probability.value * 100).toFixed(1)}%`
  const policyRange = reading?.targetRange === undefined
    ? (policyPending ? '…' : '拿不到')
    : `${reading.targetRange.lowerPercent.toFixed(2)}–${reading.targetRange.upperPercent.toFixed(2)}%`
  const sepMedian = reading?.sep?.medianCurrentYear === undefined
    ? (policyPending ? '…' : '拿不到')
    : `${reading.sep.medianCurrentYear.toFixed(1)}%（${reading.sep.asOf.slice(5, 10)}）`

  return (
    <>
      <div className="panel-h" ref={headerRef}>
        <h2>接下来事件与情景预案 <span>按发布先后</span></h2>
        <span className="h-right scen-nav">
          <button aria-label="上一场事件" className="scen-arrow" data-scen-prev="" type="button" onClick={() => setIndex((at - 1 + shownEvents.length) % Math.max(1, shownEvents.length))}>‹</button>
          <span className="scen-idx" id="scenIdx">{shownEvents.length === 0 ? '0 / 0' : `${at + 1} / ${shownEvents.length}`}</span>
          <button aria-label="下一场事件" className="scen-arrow" data-scen-next="" type="button" onClick={() => setIndex((at + 1) % Math.max(1, shownEvents.length))}>›</button>
        </span>
      </div>
      {view.state === 'loading' ? <LoadingState label="读取中" minHeight={80} /> : null}
      {view.state === 'unavailable' ? (
        <p className="now-empty">
          日程事件拿不到（{view.failureCode}）
          <button className="go" type="button" onClick={reload}>再试一次</button>
        </p>
      ) : null}
      {shownEvents.length > 0 ? (
        <>
          <div aria-label="接下来事件" className="scen-rail" role="tablist">
            {shownEvents.map((row, position) => (
              <button
                key={row.releaseKey}
                aria-selected={position === at}
                className={`scen-tab${position === at ? ' on' : ''}`}
                data-scen-to={position}
                role="tab"
                type="button"
                onClick={() => setIndex(position)}
              >{tabLabel(row, formatTime)}</button>
            ))}
          </div>
          <div className="scen-body" id="scenBody">
            {current === undefined ? null : (
              <div className="scen-slide" data-slide={at}>
                <div className="scen-head">
                  <div className="scen-title">
                    <b>{current.title}</b>
                    <span className="tag gold">一级</span>
                    <span className="scen-when"><em>{whenText(current, formatTime)}</em><span className="scen-state-inline">· 预案未写</span></span>
                  </div>
                  <div className="scen-mkt">
                    {current.isFomc ? (
                      <>
                        <div><span>市场定价</span><b className="c-gold">{fomcPricing}</b></div>
                        <div><span>当前政策区间</span><b>{policyRange}</b></div>
                        <div><span>SEP 中位</span><b>{sepMedian}</b></div>
                        <div><span>判定阈值</span><b>25bp 档</b></div>
                      </>
                    ) : (
                      <>
                        <div><span>市场预期</span><b>{factText(current.primaryMeasure.consensus, current.primaryMeasure.unit)}</b></div>
                        <div><span>前值</span><b>{factText(current.primaryMeasure.previous, current.primaryMeasure.unit)}</b></div>
                        <div><span>市场定价</span><b className="c-gold">{marketPricing(current)}</b></div>
                        <div><span>判定阈值</span><b>{thresholdText(current)}</b></div>
                      </>
                    )}
                  </div>
                </div>
                <div className="br-wait">
                  <b>预案未写</b>
                  <span>{current.primaryMeasure.title}</span>
                </div>
              </div>
            )}
          </div>
        </>
      ) : null}
    </>
  )
}
