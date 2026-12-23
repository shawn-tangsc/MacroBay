import { useEffect, useState, type ReactElement } from 'react'

import { policyPathReadingClient, usePolicyPathReading } from '@capabilities/macro-research/ui'

import { eventTradeClient } from '../read/eventTradeClient'
import { policyOutcomeLabel } from '../format/eventTradePresentation'
import type { MacroReleaseRow } from '@capabilities/event-watch/browser'
import { useMacroReleaseWindow, useNextKnownRelease } from './useMacroReleaseWindow'

type TradeCount = Readonly<{ state: 'loading' }> | Readonly<{ state: 'ready'; count: number }> | Readonly<{ state: 'unavailable' }>

function eventTimeMs(row: MacroReleaseRow): number | undefined {
  if (row.scheduledAt !== undefined) {
    const ms = Date.parse(row.scheduledAt)
    return Number.isFinite(ms) ? ms : undefined
  }
  if (row.scheduledDate !== undefined) {
    const ms = Date.parse(`${row.scheduledDate}T00:00:00.000Z`)
    return Number.isFinite(ms) ? ms : undefined
  }
  return undefined
}

function countdownText(targetMs: number, nowMs: number): string {
  const diff = targetMs - nowMs
  if (diff <= 0) return '已到'
  const totalSeconds = Math.floor(diff / 1000)
  const days = Math.floor(totalSeconds / 86_400)
  const hours = Math.floor((totalSeconds % 86_400) / 3_600)
  const minutes = Math.floor((totalSeconds % 3_600) / 60)
  const seconds = totalSeconds % 60
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  return `${minutes} 分 ${seconds} 秒`
}

/** 舞台底部三格：现在 N 条纸面建议 / 下一场事件倒计时 / 市场定价（都用真实读口）。 */
export function DragonWorkbenchStageLive(): ReactElement {
  const [trades, setTrades] = useState<TradeCount>({ state: 'loading' })
  const [nowMs, setNowMs] = useState(() => Date.now())
  const releases = useMacroReleaseWindow(7)
  const policy = usePolicyPathReading(policyPathReadingClient, true)
  const reading = policy.result?.state === 'available' ? policy.result.reading : undefined

  useEffect(() => {
    let active = true
    const run = async (): Promise<void> => {
      const next = await eventTradeClient.queryCurrentTrades(new Date().toISOString())
      if (!active) return
      setTrades(next.state === 'available' ? { state: 'ready', count: next.items.length } : next.state === 'empty' ? { state: 'ready', count: 0 } : { state: 'unavailable' })
    }
    void run()
    const timer = setInterval(() => { void run() }, 60_000)
    return () => { active = false; clearInterval(timer) }
  }, [])

  useEffect(() => {
    const timer = setInterval(() => { setNowMs(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [])

  const upcoming = releases.view.state === 'available'
    ? releases.view.releases.filter((row) => row.eligibility.eligible)
      .filter((row) => { const ms = eventTimeMs(row); return ms !== undefined && ms >= nowMs })
      .sort((left, right) => (eventTimeMs(left) ?? 0) - (eventTimeMs(right) ?? 0))
    : []
  // D6：7 天窗口没有下一场时，向更宽窗口取下一个已知日程（如 FOMC 日期行），不让「下一场」停在暂无。
  const wideView = useNextKnownRelease(400, releases.view.state === 'available' && upcoming.length === 0)
  const wideNext = wideView?.state === 'available'
    ? wideView.releases.filter((row) => row.eligibility.eligible)
      .filter((row) => { const ms = eventTimeMs(row); return ms !== undefined && ms >= nowMs })
      .sort((left, right) => (eventTimeMs(left) ?? 0) - (eventTimeMs(right) ?? 0))
      .slice(0, 1)
    : []
  const nextEvent = upcoming[0] ?? wideNext[0]
  const nextMs = nextEvent === undefined ? undefined : eventTimeMs(nextEvent)
  const nextValue = releases.view.state === 'loading'
    ? '…'
    : releases.view.state === 'unavailable'
      ? '拿不到'
      : nextEvent !== undefined
        ? nextEvent.title
        : wideView === undefined
          ? '…'
          : wideView.state === 'unavailable'
            ? '拿不到'
            : '暂无'
  const nextSub = nextEvent === undefined
    ? ''
    : nextEvent.scheduledAt !== undefined && nextMs !== undefined
      ? countdownText(nextMs, nowMs)
      : nextEvent.scheduledDate !== undefined
        ? `${nextEvent.scheduledDate} · 待排时刻`
        : ''

  const probability = reading?.probability
  const marketValue = policy.result === undefined
    ? '…'
    : reading === undefined || probability === undefined
      ? '拿不到'
      : `${(probability.value * 100).toFixed(1)}%`
  const marketSub = probability === undefined ? '' : policyOutcomeLabel(probability.outcome)

  return (
    <>
      <div className="kpi"><span>现在</span><b>{trades.state === 'ready' ? `${trades.count} 条` : trades.state === 'loading' ? '…' : '拿不到'}</b><em>纸面建议</em></div>
      <div className="kpi"><span>下一场</span><b>{nextValue}</b><em>{nextSub}</em></div>
      <div className="kpi"><span>市场定价</span><b className="c-gold">{marketValue}</b><em>{marketSub}</em></div>
    </>
  )
}
