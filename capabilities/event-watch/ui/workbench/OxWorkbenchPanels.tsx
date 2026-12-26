import { useState, type ReactElement } from 'react'

import { macroEconomicCalendarClient } from '../read/macroEconomicCalendarClient'

import { useOxWorkbenchText } from './oxWorkbenchTextRuntime'
import './oxWorkbenchQueueEmpty.css'
import { calendarItemVisible, dayGroupsOf, dayTitleOf, eventsOfDay, monthCells, monthTitleOf } from './oxWorkbenchModel'
import type { OxQueueRow } from './oxWorkbenchModel'
import type { OxWorkbenchEvent, OxWorkbenchLive, OxWorkbenchUnmapped } from './useOxWorkbenchLive'

export function OxWorkbenchQueuePanel(props: Readonly<{ rows: readonly OxQueueRow[]; state: OxWorkbenchLive['state']; onOpen: () => void }>): ReactElement {
  const t = useOxWorkbenchText()
  const q = t.queue
  const empty = props.state === 'ready' && props.rows.length === 0
  return (
    <section className="panel queue-panel" id="queuePanel">
      <div className="panel-h">
        <h2>{q.title}</h2>
        <div className="meta hint-meta">{q.hint}</div>
      </div>
      <div className={empty ? 'queue-body is-empty' : 'queue-body'} id="queueBody">
        {/* state-ternary: reviewed — 错误/加载句只是附注；队列行始终按 props.rows 映射渲染，不按状态位隐藏内容。 */}
        {props.state === 'error' ? <div className="ox-wb-empty">{q.unreadable}</div> : null}
        {props.state === 'loading' && props.rows.length === 0 ? <div className="ox-wb-empty">{q.loading}</div> : null}
        {empty ? <QueueEmpty message={q.empty} /> : null}
        {props.rows.map((r) => (
          <div className="q-row" key={r.key}>
            <div className="t">{r.dayLabel ? <small>{r.dayLabel}</small> : null}{r.time}</div>
            <div className="reg">{r.region}</div>
            <div className="nm" title={r.name}>{r.name}</div>
            <div className={`pri${r.priority === null ? ' pri-empty' : ' ' + r.priority}`}>{r.priority === null ? '' : q.priority[r.priority]}</div>
            <div className={`st ${r.status}`}>{q.status[r.status]}</div>
            <div className="note" title={r.note}>{r.note}</div>
            {r.link ? <button className="link" type="button" onClick={props.onOpen}>{q.link}</button> : null}
          </div>
        ))}
      </div>
      <div className="q-foot">
        <div className="deps">
          <span><i className="d-amber" />{q.deps[0]}</span>
          <span><i className="d-green" />{q.deps[1]}</span>
        </div>
        <div className="q-tip">{q.tip}</div>
      </div>
    </section>
  )
}

/** 空状态：24 小时细线圆环（虚线轨道 + 24 刻度 + 顶部起点）与空时间轴，文案在圆环下方。 */
function QueueEmpty({ message }: Readonly<{ message: string }>): ReactElement {
  const ticks = []
  for (let i = 0; i < 24; i += 1) {
    const a = (i / 24) * Math.PI * 2 - Math.PI / 2
    const major = i % 6 === 0
    const r1 = major ? 38 : 40.5
    const r2 = 44
    ticks.push(
      <line
        key={i}
        className={major ? 'qe-tick major' : 'qe-tick'}
        x1={(60 + r1 * Math.cos(a)).toFixed(2)}
        y1={(60 + r1 * Math.sin(a)).toFixed(2)}
        x2={(60 + r2 * Math.cos(a)).toFixed(2)}
        y2={(60 + r2 * Math.sin(a)).toFixed(2)}
      />
    )
  }
  return (
    <div className="q-empty" role="status">
      <svg className="qe-ring" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="qeGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#b48cff" stopOpacity=".85" />
            <stop offset="1" stopColor="#3dfff0" stopOpacity=".75" />
          </linearGradient>
        </defs>
        <circle className="qe-glow" cx="60" cy="60" r="50" />
        <circle className="qe-outer" cx="60" cy="60" r="50" />
        <circle className="qe-track" cx="60" cy="60" r="46" />
        <g className="qe-ticks">{ticks}</g>
        <circle className="qe-inner" cx="60" cy="60" r="31" />
        <circle className="qe-start" cx="60" cy="14" r="2.4" />
        <line className="qe-axis" x1="44" y1="60" x2="76" y2="60" />
        <circle className="qe-end" cx="44" cy="60" r="2" />
        <circle className="qe-end" cx="76" cy="60" r="2" />
      </svg>
      <div className="q-empty-msg">{message}</div>
    </div>
  )
}

export function OxWorkbenchCalendarPanel(props: Readonly<{
  month: string
  selectedDay: string
  today: string
  events: readonly OxWorkbenchEvent[]
  onSelectDay: (day: string) => void
  onPrev: () => void
  onNext: () => void
  onThisMonth: () => void
  onRefresh: () => void
}>): ReactElement {
  const t = useOxWorkbenchText()
  const c = t.calendar
  const legendTones = ['pub', 'pend', 'tod', 'hol', 'p1', 'struct', 'exp'] as const
  const [pushState, setPushState] = useState<'idle' | 'busy' | 'sent' | 'empty' | 'failed'>('idle')
  const pushUpcoming = (): void => {
    if (pushState === 'busy') return
    setPushState('busy')
    void macroEconomicCalendarClient.pushUpcomingToPhone().then((result) => {
      setPushState(result.state === 'sent' ? 'sent' : result.state === 'empty' ? 'empty' : 'failed')
    }).catch(() => { setPushState('failed') })
  }
  const pushLabel = pushState === 'busy' ? c.pushBusy : pushState === 'sent' ? c.pushSent : pushState === 'empty' ? c.pushEmpty : pushState === 'failed' ? c.pushFailed : c.nav[4]
  const cells = monthCells(props.month)
  const visible = props.events.filter(calendarItemVisible)
  return (
    <section className="panel cal-panel" id="calPanel">
      <div className="cal-head">
        <div className="cal-title">
          <h2>{monthTitleOf(props.month, c.titleTemplate)}</h2>
          <div className="cal-legend">
            {c.legend.map((label, index) => <span key={label}><i className={legendTones[index]} />{label}</span>)}
          </div>
        </div>
        <div className="cal-nav">
          <button type="button" className="sq" onClick={props.onPrev} aria-label={c.nav[0]}>{c.nav[0]}</button>
          <button type="button" className="sq" onClick={props.onNext} aria-label={c.nav[1]}>{c.nav[1]}</button>
          <button type="button" className="btn" onClick={props.onThisMonth}>{c.nav[2]}</button>
          <button type="button" className="btn" onClick={props.onRefresh}>{c.nav[3]}</button>
          <button type="button" className="btn hi" onClick={pushUpcoming} disabled={pushState === 'busy'}>{pushLabel}</button>
        </div>
      </div>
      <div className="cal-regions">
        <span className="rg-l">{c.regionLabel}</span>
        <div className="regions" id="regions">
          <button type="button" className="on">{c.regionAll}</button>
          {c.regions.map((r) => <button type="button" key={r}>{r}</button>)}
        </div>
      </div>
      <div className="cal-grid" id="calGrid">
        {c.dows.map((d) => <div className="cal-dow" key={`dow-${d}`}>{d}</div>)}
        {cells.map((cell) => {
          const dayEvents = visible.filter((event) => event.day === cell.day)
          const cls = `cal-cell${cell.inMonth ? '' : ' out'}${cell.day === props.today ? ' today' : ''}${cell.day === props.selectedDay ? ' sel' : ''}`
          if (!cell.inMonth) return <div className={cls} key={cell.day}><div className="d">{Number(cell.dayNumber)}</div></div>
          return (
            <button
              type="button"
              className={cls}
              key={cell.day}
              aria-pressed={cell.day === props.selectedDay}
              onClick={() => props.onSelectDay(cell.day)}
            >
              <div className="d">{Number(cell.dayNumber)}</div>
              <ul>
                {dayEvents.map((event) => (
                  <li className={event.lifecycleState === 'released' || event.actual !== undefined ? '' : 'pend'} key={event.key}>{event.title}</li>
                ))}
              </ul>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export function OxWorkbenchEventsPanel(props: Readonly<{
  day: string
  events: readonly OxWorkbenchEvent[]
  state: OxWorkbenchLive['state']
  timeZone: string
  unmapped: readonly OxWorkbenchUnmapped[]
  onOpen: (trigger?: HTMLElement | null) => void
}>): ReactElement {
  const t = useOxWorkbenchText()
  const e = t.events
  const [tab, setTab] = useState<'standard' | 'unmapped'>('standard')
  const count = eventsOfDay(props.events, props.day).length
  const unmappedDay = props.unmapped.filter((item) => item.day === props.day)
  const groups = dayGroupsOf(props.events, props.day, props.timeZone, t)
  const fill = (template: string, n: number): string => template.replace('{count}', String(n))
  const standardPanel = (
    <div className="ev-detail">
      {/* state-ternary: reviewed — 加载/错误/空句只在 count === 0 时做附注；事件内容由 count > 0 按数据长度渲染。 */}
      {props.state === 'loading' && count === 0 ? <div className="evd-col evd-col-only"><div className="ox-wb-empty">{e.loading}</div></div> : null}
      {props.state === 'error' && count === 0 ? <div className="evd-col evd-col-only"><div className="ox-wb-empty">{e.unreadable}</div></div> : null}
      {props.state === 'ready' && count === 0 ? <div className="evd-col evd-col-only"><div className="ox-wb-empty">{e.empty}</div></div> : null}
      {count > 0 ? (
        <>
          <div className="evd-col evd-col-a">
            {groups.filter((group) => group.key === 'tier1' || group.key === 'tier2').map((group) => (
              <div className="evd-group" key={group.key}>
                <div className="evd-h">{group.title}</div>
                {group.rows.map((row) => (
                  <button className="evd-row" type="button" key={row.key} onClick={(event) => props.onOpen(event.currentTarget)}>
                    <span className="t">{row.time}</span>
                    <span className="c">{row.region}</span>
                    {/* state-ternary: reviewed — row.status 只选择已渲染行的圆点色与状态词，不决定行或整块内容是否出现。 */}
                    <span className="n"><i className={`dot ${row.status === 'released' ? 'g' : 'o'}`} /><b>{row.name}</b></span>
                    <span className="k">{row.kind}</span>
                    <span className="s">{row.status === 'released' ? e.statusReleased : e.statusScheduled}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="evd-col evd-col-b">
            {groups.filter((group) => group.key === 'high' || group.key === 'rest').map((group) => (
              <div className="evd-group" key={group.key}>
                <div className="evd-h">{group.title}</div>
                {group.rows.map((row) => (
                  <button className="evd-row" type="button" key={row.key} onClick={(event) => props.onOpen(event.currentTarget)}>
                    <span className="t">{row.time}</span>
                    <span className="c">{row.region}</span>
                    {/* state-ternary: reviewed — row.status 只选择已渲染行的圆点色与状态词，不决定行或整块内容是否出现。 */}
                    <span className="n"><i className={`dot ${row.status === 'released' ? 'g' : 'o'}`} /><b>{row.name}</b></span>
                    <span className="k">{row.kind}</span>
                    <span className="s">{row.status === 'released' ? e.statusReleased : e.statusScheduled}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  )
  const unmappedPanel = (
    <div className="ev-detail">
      <div className="evd-col evd-col-only">
        {unmappedDay.length === 0 ? <div className="ox-wb-empty">{e.empty}</div> : unmappedDay.map((row) => (
          <button className="evd-row" type="button" key={row.key} onClick={(event) => props.onOpen(event.currentTarget)}>
            <span className="t">{row.time ?? e.timeUnknown}</span>
            <span className="c">{row.countryName ?? t.queue.unknownRegion}</span>
            <span className="n"><i className="dot o" /><b>{row.title}</b></span>
            <span className="k">{row.kind === 'financial-event' ? e.kind.financial : row.kind === 'central-bank-activity' ? e.kind.centralBank : row.kind === 'economic-indicator' ? e.kind.economic : row.kind}</span>
            <span className="s" />
          </button>
        ))}
      </div>
    </div>
  )
  return (
    <section className="panel ev-panel" id="evPanel">
      <div className="panel-h">
        <h2>{dayTitleOf(props.day, e.titleTemplate)}</h2>
        <div className="ox-wb-seg ox-wb-seg-tabs" role="group" aria-label={e.tabsAria}>
          <button
            type="button"
            className={tab === 'standard' ? 'on' : ''}
            aria-pressed={tab === 'standard'}
            onClick={() => setTab('standard')}
          >{fill(e.tabs.standard, count)}</button>
          <button
            type="button"
            className={tab === 'unmapped' ? 'on' : ''}
            aria-pressed={tab === 'unmapped'}
            onClick={() => setTab('unmapped')}
          >{fill(e.tabs.unmapped, unmappedDay.length)}</button>
        </div>
      </div>
      {tab === 'standard' ? standardPanel : unmappedPanel}
    </section>
  )
}
