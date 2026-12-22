import { useState, type ReactElement } from 'react'

import { useOxWorkbenchText } from './oxWorkbenchTextRuntime'
import { OxWorkbenchAvatar } from './OxWorkbenchAvatar'

export function OxWorkbenchCrew(props: Readonly<{ animate: boolean; reducedMotion: boolean }>): ReactElement {
  const t = useOxWorkbenchText()
  const [showLog, setShowLog] = useState(false)
  const { animate, reducedMotion } = props
  const c = t.crew
  return (
    <section className={`panel crew${showLog ? ' show-log' : ''}`} id="crew">
      <div className="panel-h">
        <h2>{c.title} <span>{c.suffix}</span></h2>
        <div className="crew-tabs" id="crewTabs" role="tablist">
          <button type="button" className={showLog ? '' : 'on'} data-tab="crew" onClick={() => setShowLog(false)}>{c.tabCrew}</button>
          <button type="button" className={showLog ? 'on' : ''} data-tab="log" onClick={() => setShowLog(true)}>{c.tabLog}</button>
        </div>
        <div className="crew-live"><i />{c.live}</div>
      </div>
      <div className="crew-body">
        <div className="crew-note">{c.note}</div>
        <div className="crew-grid">
          {(['tiejiao', 'wanjiao'] as const).map((tone, index) => {
            const working = index === 0
            return (
              <div className={`member${working ? ' working' : ''}`} key={tone}>
                <div className={`av av-${tone}`} role="img" aria-label={c.memberNames[index]}>
                  <OxWorkbenchAvatar tone={tone} animate={animate} reducedMotion={reducedMotion} slot={index} />
                </div>
                <div className="m-main">
                  <div className="nm">{c.memberNames[index]} <span className="role">{c.resident}</span></div>
                  <div className="duty">{c.memberDuties[index]}</div>
                </div>
                <span className={`st ${working ? 'working' : 'idle'}`}>{c.memberStates[index]}</span>
                <div className="last">{c.memberLast[index]}</div>
              </div>
            )
          })}
        </div>
        <div className="crew-flow" aria-hidden="true">
          <span>{c.flow[0]}</span><b>→</b><span>{c.flow[1]}</span><b>→</b><span>{c.flow[2]}</span>
        </div>
        <div className="duty-cats">
          <div className="dc-h">{c.dutyTitle}</div>
          {c.duties.map((duty) => <span key={duty}>{duty}</span>)}
        </div>
      </div>
      <section className="panel log-panel" id="logPanel">
        <div className="panel-h"><h2>{t.log.title}</h2></div>
        <div className="log-body" id="logBody">
          {t.logRows.map((row) => (
            <div className="log-row" key={row.t + row.msg}>
              <div className="t">{row.t}</div>
              <div className="msg" title={row.msg}>{row.msg}</div>
              <div className={`st ${row.c}`}>{row.st}</div>
            </div>
          ))}
        </div>
      </section>
    </section>
  )
}
