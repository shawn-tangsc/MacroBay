import { useState, type ReactElement } from 'react'

import { Tabs } from '@platform/ui/components/tabs'

import { macroEconomicCalendarClient } from '../read/macroEconomicCalendarClient'

import { useOxWorkbenchText } from './oxWorkbenchTextRuntime'
import { calendarItemVisible, dayGroupsOf, dayTitleOf, eventsOfDay, monthCells, monthTitleOf } from './oxWorkbenchModel'
import type { OxQueueRow } from './oxWorkbenchModel'
import type { OxWorkbenchEvent, OxWorkbenchLive, OxWorkbenchUnmapped } from './useOxWorkbenchLive'

export function OxWorkbenchQueuePanel(props: Readonly<{ rows: readonly OxQueueRow[]; state: OxWorkbenchLive['state']; onOpen: () => void }>): ReactElement {
  const t = useOxWorkbenchText()
  const q = t.queue
  return (
    <section className="panel queue-panel" id="queuePanel">
      <div className="panel-h">
        <h2>{q.title}</h2>
        <div className="meta hint-meta">{q.hint}</div>
      </div>
      <div className="queue-body" id="queueBody">
        {props.state === 'error' ? <div className="ox-wb-empty">{q.unreadable}</div> : null}
        {props.state === 'loading' && props.rows.length === 0 ? <div className="ox-wb-empty">{q.loading}</div> : null}
        {props.state === 'ready' && props.rows.length === 0 ? <div className="ox-wb-empty">{q.empty}</div> : null}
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
  const resolveTabText = (key: string): string => {
    if (key === 'oxWorkbench.events.tabStandard') return e.tabs.standard
    if (key === 'oxWorkbench.events.tabUnmapped') return e.tabs.unmapped
    if (key === 'oxWorkbench.events.tabsAria') return e.tabsAria
    return key
  }
  const standardPanel = (
    <div className="ev-detail">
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
      <div className="panel-h"><h2>{dayTitleOf(props.day, e.titleTemplate)}</h2></div>
      <Tabs
        items={[
          { value: 'standard', labelKey: 'oxWorkbench.events.tabStandard', labelParams: { count: String(count) } },
          { value: 'unmapped', labelKey: 'oxWorkbench.events.tabUnmapped', labelParams: { count: String(unmappedDay.length) } }
        ]}
        value={tab}
        onChange={(value) => setTab(value === 'unmapped' ? 'unmapped' : 'standard')}
        ariaLabelKey="oxWorkbench.events.tabsAria"
        resolveText={resolveTabText}
        panels={{ standard: standardPanel, unmapped: unmappedPanel }}
      />
    </section>
  )
}
