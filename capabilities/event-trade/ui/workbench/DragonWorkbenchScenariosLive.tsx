import { useEffect, useRef, useState, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { Tabs } from '@platform/ui/components/tabs'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import type { MacroReleaseFactValueState, MacroReleaseRow } from '@capabilities/event-watch/browser'
import { policyPathReadingClient, usePolicyPathReading } from '@capabilities/macro-research/ui'

import type { EventTradePlanBranch, EventTradePlanView } from '../../contracts/eventTradePlan'
import type { TradeCondition } from '../../contracts/tradeCondition'
import { actionVerb, allocationLabel, policyOutcomeLabel, stopSummary } from '../format/eventTradePresentation'
import { eventTradeClient } from '../read/eventTradeClient'
import { useMacroReleaseWindow, useNextKnownRelease } from './useMacroReleaseWindow'
import { DragonWorkbenchEmpty } from './DragonWorkbenchEmpty'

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

type PlanCall = Readonly<{
  instrument: string
  action: 'buy' | 'sell' | 'no-op'
  allocation: 'less' | 'normal' | 'more' | null
  stop: readonly TradeCondition[]
}>

type ActionablePlanCall = Omit<PlanCall, 'action'> & Readonly<{ action: 'buy' | 'sell' }>

/** 预案分支里的 call 只按事件交易契约的形状读；形状不合的项不渲染（入库前已校验）。 */
function planCallOf(raw: Readonly<Record<string, unknown>>): PlanCall | undefined {
  const instrument = typeof raw.instrument === 'string' ? raw.instrument : undefined
  const action = raw.action === 'buy' || raw.action === 'sell' || raw.action === 'no-op' ? raw.action : undefined
  if (instrument === undefined || action === undefined) return undefined
  const allocation = raw.allocation === 'less' || raw.allocation === 'normal' || raw.allocation === 'more' ? raw.allocation : null
  const stop = Array.isArray(raw.stop) ? raw.stop as readonly TradeCondition[] : []
  return { instrument, action, allocation, stop }
}

function planInstrumentName(instrument: string): string {
  if (instrument === 'btc') return 'BTC'
  if (instrument === 'eth') return 'ETH'
  return `${instrument} 美股`
}

function branchToneClass(branch: EventTradePlanBranch): string {
  if (branch.tone === 'high') return 'br-hi'
  if (branch.tone === 'low') return 'br-lo'
  return 'br-mid mid'
}

/**
 * 接下来事件与情景预案（B4a 真实日程）：只放丑牛一级 12 码 + FOMC。
 * 预案未写的场次不展示（用户 2026-12-25：没预案就没有意义）；全部没有预案时整张卡隐藏。
 */
export function DragonWorkbenchScenariosLive(): ReactElement {
  const formatTime = useShellTimeFormat()
  const { view, reload } = useMacroReleaseWindow(14)
  const policy = usePolicyPathReading(policyPathReadingClient, true)
  const reading = policy.result?.state === 'available' ? policy.result.reading : undefined
  const headerRef = useRef<HTMLDivElement | null>(null)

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
  const candidateKeys = shownEvents.map(row => `bull:${row.releaseKey}`)
  const planKeySignature = candidateKeys.join('|')
  const [plans, setPlans] = useState<Readonly<Record<string, EventTradePlanView>> | undefined>(undefined)
  const [planReload, setPlanReload] = useState(0)
  useEffect(() => {
    if (candidateKeys.length === 0) {
      setPlans({})
      return undefined
    }
    let active = true
    setPlans(undefined)
    const load = async (): Promise<void> => {
      const asOf = new Date().toISOString()
      const entries = await Promise.all(candidateKeys.map(async key => [key, await eventTradeClient.queryPlan({ eventKey: key, asOf })] as const))
      if (active) setPlans(Object.fromEntries(entries))
    }
    void load()
    const timer = setInterval(() => { void load() }, 60_000)
    return () => {
      active = false
      clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKeySignature, planReload])
  // 读不到（unavailable）照常显示错误，不能当成「没有」藏起来；只有确认 empty 的场次才不进卡片。
  const visibleEvents = plans === undefined
    ? shownEvents
    : shownEvents.filter(row => {
        const view = plans[`bull:${row.releaseKey}`]
        return view === undefined || view.state !== 'empty'
      })
  // 旧版曾在没有事件时给 #scen 加 hidden 并给根节点加 is-no-scen；挂载时清掉残留，
  // 卡片始终保留（没有可展示的预案时只留页头 0 / 0，不改网格、不让队列跨列）。
  useEffect(() => {
    const section = headerRef.current?.closest<HTMLElement>('#scen')
    if (section == null) return
    section.removeAttribute('hidden')
    section.closest('.dragon-wb')?.classList.remove('is-no-scen')
  }, [])
  const at = visibleEvents.length === 0 ? 0 : Math.min(index, visibleEvents.length - 1)
  const current = visibleEvents[at]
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

  // 预案按事件读取（持续刷新：每 60s 重新读最新版）；选中的是哪一场就读哪一场。
  const currentEventKey = current === undefined ? undefined : `bull:${current.releaseKey}`
  const plan = currentEventKey === undefined ? undefined : plans?.[currentEventKey]
  const planStateLabel = plan === undefined
    ? '· 预案读取中'
    : plan.state === 'available'
      ? `· 预案已写 · ${plan.record.plan.branches.length} 条`
      : '· 预案读不到'
  const planBranches = plan?.state === 'available' ? plan.record.plan.branches : []

  return (
    <>
      <div className="panel-h" ref={headerRef}>
        <h2>接下来事件与情景预案 <span>按发布先后</span></h2>
        <span className="h-right scen-nav">
          <button aria-label="上一场事件" className="scen-arrow" data-scen-prev="" type="button" onClick={() => setIndex((at - 1 + visibleEvents.length) % Math.max(1, visibleEvents.length))}>‹</button>
          <span className="scen-idx" id="scenIdx">{visibleEvents.length === 0 ? '0 / 0' : `${at + 1} / ${visibleEvents.length}`}</span>
          <button aria-label="下一场事件" className="scen-arrow" data-scen-next="" type="button" onClick={() => setIndex((at + 1) % Math.max(1, visibleEvents.length))}>›</button>
        </span>
      </div>
      {view.state === 'loading' ? <LoadingState label="读取中" minHeight={80} /> : null}
      {view.state === 'unavailable' ? (
        <p className="now-empty">
          日程事件拿不到（{view.failureCode}）
          <button className="go" type="button" onClick={reload}>再试一次</button>
        </p>
      ) : null}
      {plans !== undefined && visibleEvents.length === 0 ? <DragonWorkbenchEmpty message="现在没有可展示的预案" /> : null}
      {visibleEvents.length > 0 ? (
        <Tabs
          ariaLabelKey="接下来事件"
          items={visibleEvents.map((row) => ({ value: row.releaseKey, labelKey: tabLabel(row, formatTime) }))}
          onChange={(value) => {
            const next = visibleEvents.findIndex((row) => row.releaseKey === value)
            if (next >= 0) setIndex(next)
          }}
          panels={Object.fromEntries(visibleEvents.map((row) => [
            row.releaseKey,
            current?.releaseKey === row.releaseKey ? (
              <div className="scen-body" id="scenBody">
                <div className="scen-slide" data-slide={at}>
                <div className="scen-head">
                  <div className="scen-title">
                    <b>{current.title}</b>
                    <span className="tag gold">{current.eligibility.tier === 2 ? '二级' : '一级'}</span>
                    <span className="scen-when"><em>{whenText(current, formatTime)}</em><span className="scen-state-inline">{planStateLabel}</span></span>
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
                {plan === undefined ? <LoadingState label="读取中" minHeight={40} /> : null}
                {plan?.state === 'unavailable' ? (
                  <p className="now-empty">
                    预案读不到（{plan.reason}）
                    <button className="go" type="button" onClick={() => setPlanReload((value) => value + 1)}>再试一次</button>
                  </p>
                ) : null}
                {planBranches.length > 0 ? (
                  <div className="branches" data-count={planBranches.length}>
                    {planBranches.map((branch) => {
                      const calls = branch.calls.map(planCallOf).filter((call): call is ActionablePlanCall => call !== undefined && call.action !== 'no-op')
                      return (
                        <div key={branch.id} className={`br branch ${branchToneClass(branch)}${branch.primary || branch.base ? ' on' : ''}`}>
                          <div className="br-h">
                            <div><span>{branch.label}</span><b>{branch.condition}</b></div>
                            <strong>{branch.probability}%</strong>
                          </div>
                          <div className="br-bar"><i style={{ width: `${branch.probability}%` }} /></div>
                          {calls.length === 0 ? (
                            <div className="br-wait"><b>不操作 · 等定价</b><span>窗口 60 分钟</span></div>
                          ) : (
                            <div className="br-list">
                              {calls.map((call) => {
                                const stops = stopSummary(call.stop, 1).join('；')
                                return (
                                  <div className="bi" key={call.instrument}>
                                    <b className={call.action === 'buy' ? 'c-bull' : 'c-bear'}>{`${actionVerb(call.action)} · ${planInstrumentName(call.instrument)}`}</b>
                                    <span>{call.allocation === null ? '' : allocationLabel(call.allocation)}</span>
                                    {stops === '' ? null : <em>{stops}</em>}
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : null}
                </div>
              </div>
            ) : null
          ] as const))}
          resolveText={(key) => key}
          value={current?.releaseKey ?? ''}
        />
      ) : null}
    </>
  )
}
