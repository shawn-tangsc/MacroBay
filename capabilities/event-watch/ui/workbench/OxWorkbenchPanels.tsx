import type { ReactElement } from 'react'

import { useOxWorkbenchText } from './oxWorkbenchTextRuntime'
import { oxWorkbenchCalendarCorners, oxWorkbenchCalendarEvents, oxWorkbenchEventGroups } from './oxWorkbenchData'

export function OxWorkbenchQueuePanel(props: Readonly<{ onOpen: () => void }>): ReactElement {
  const t = useOxWorkbenchText()
  const q = t.queue
  return (
    <section className="panel queue-panel" id="queuePanel">
      <div className="panel-h">
        <h2>{q.title}</h2>
        <div className="meta hint-meta">{q.hint}</div>
      </div>
      <div className="queue-body" id="queueBody">
        {q.rows.map((r) => (
          <div className="q-row" key={r.day + r.t + r.nm}>
            <div className="t">{r.day ? <small>{q.tomorrow}</small> : null}{r.t}</div>
            <div className="reg">{r.reg}</div>
            <div className="nm" title={r.nm}>{r.nm}</div>
            <div className={`pri ${r.pri}`}>{q.priority[r.pri]}</div>
            <div className={`st ${r.st}`}>{q.status[r.st]}</div>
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

export function OxWorkbenchCalendarPanel(): ReactElement {
  const t = useOxWorkbenchText()
  const c = t.calendar
  const legendTones = ['pub', 'pend', 'tod', 'hol', 'p1', 'struct', 'exp'] as const
  const days: ReactElement[] = []
  c.dows.forEach((d) => days.push(<div className="cal-dow" key={`dow-${d}`}>{d}</div>))
  days.push(<div className="cal-cell out" key="prev-30"><div className="d">30</div></div>)
  for (let day = 1; day <= 31; day += 1) {
    const ev = oxWorkbenchCalendarEvents[day] ?? []
    const corner = oxWorkbenchCalendarCorners[day]
    days.push(
      <div className={`cal-cell${day === c.todayDay ? ' today' : ''}`} key={day}>
        <div className="d">{day}</div>
        {corner ? <span className="corner">{corner}</span> : null}
        <ul>{ev.map((item) => <li className={item.cls ?? ''} key={item.text}>{item.text}</li>)}</ul>
      </div>
    )
  }
  for (let d = 1; d <= 3; d += 1) days.push(<div className="cal-cell out" key={`next-${d}`}><div className="d">{d}</div></div>)
  return (
    <section className="panel cal-panel" id="calPanel">
      <div className="cal-head">
        <div className="cal-title">
          <h2>{c.title}</h2>
          <div className="cal-legend">
            {c.legend.map((label, index) => <span key={label}><i className={legendTones[index]} />{label}</span>)}
          </div>
        </div>
        <div className="cal-nav">
          <button type="button" className="sq">{c.nav[0]}</button>
          <button type="button" className="sq">{c.nav[1]}</button>
          <button type="button" className="btn">{c.nav[2]}</button>
          <button type="button" className="btn">{c.nav[3]}</button>
          <button type="button" className="btn">{c.nav[4]}</button>
          <button type="button" className="btn hi">{c.nav[5]}</button>
        </div>
      </div>
      <div className="cal-regions">
        <span className="rg-l">{c.regionLabel}</span>
        <div className="regions" id="regions">
          <button type="button" className="on">{c.regionAll}</button>
          {c.regions.map((r) => <button type="button" key={r}>{r}</button>)}
        </div>
      </div>
      <div className="cal-grid" id="calGrid">{days}</div>
    </section>
  )
}

export function OxWorkbenchEventsPanel(props: Readonly<{ onOpen: () => void }>): ReactElement {
  const t = useOxWorkbenchText()
  const e = t.events
  const sideA = oxWorkbenchEventGroups.filter((g) => g.side === 'a')
  const sideB = oxWorkbenchEventGroups.filter((g) => g.side === 'b')
  const renderRow = (row: (typeof oxWorkbenchEventGroups)[number]['rows'][number], key: string): ReactElement => (
    <button className="evd-row" type="button" key={key} onClick={props.onOpen}>
      <span className="t">{row.t}</span>
      <span className="c">{row.c}</span>
      <span className="n">
        <i className={`dot ${row.muted ? 'o' : 'g'}`} />
        <b className={row.muted ? 'o' : ''}>{row.n}</b>
        {row.extra === 'market' ? <em>{e.marketUnverified}</em> : null}
      </span>
      <span className="k">{row.k}</span>
      <span className="s">{row.queue ? <><i className="spin" />{e.queued}</> : null}</span>
    </button>
  )
  return (
    <section className="panel ev-panel" id="evPanel">
      <div className="panel-h"><h2>{e.title}</h2></div>
      <div className="tabs"><button type="button" className="on">{e.tabs.standard}</button><button type="button">{e.tabs.unmapped}</button></div>
      <div className="ev-detail">
        <div className="evd-col">
          <div className="evd-struct evd-a">{e.structure}</div>
          {sideA.map((g) => (
            <div className={`evd-group evd-${g.side}`} key={g.title}>
              <div className="evd-h">{g.title}</div>
              {g.rows.map((row, i) => renderRow(row, `${g.title}-${i}`))}
            </div>
          ))}
        </div>
        <div className="evd-col">
          {sideB.map((g) => (
            <div className={`evd-group evd-${g.side}`} key={g.title}>
              <div className="evd-h">{g.title}</div>
              {g.rows.map((row, i) => renderRow(row, `${g.title}-${i}`))}
            </div>
          ))}
          <div className="evd-more evd-b"><span>{e.more}</span><span className="r">39 <i>⌃</i></span></div>
          <div className="evd-group evd-rest evd-b">
            {(oxWorkbenchEventGroups.at(-1)?.rows ?? []).map((row, i) => renderRow(row, `rest-${i}`))}
          </div>
        </div>
      </div>
      <div className="ev-body">
        <div className="ev-row"><span className="k">{e.body.structureKey}</span><span className="v">{e.structure}</span></div>
        <div className="ev-row"><span className="k">{e.body.expiryKey}</span><span className="v">{e.body.expiry}</span></div>
        <div className="ev-more">{e.body.more}</div>
      </div>
    </section>
  )
}
