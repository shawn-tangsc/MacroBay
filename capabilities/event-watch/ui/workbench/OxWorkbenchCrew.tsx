import { useState, type ReactElement } from 'react'

import { Tabs } from '@platform/ui/components/tabs'

import { useOxWorkbenchText } from './oxWorkbenchTextRuntime'
import { OxWorkbenchAvatar } from './OxWorkbenchAvatar'

type CrewMode = 'land' | 'sq' | 'port'
type CrewView = 'crew' | 'log'

export function OxWorkbenchCrew(props: Readonly<{ animate: boolean; reducedMotion: boolean; mode?: CrewMode }>): ReactElement {
  const t = useOxWorkbenchText()
  const [view, setView] = useState<CrewView>('crew')
  const { animate, reducedMotion, mode = 'sq' } = props
  const c = t.crew
  const showLog = view === 'log'

  const crewBody = <div className="crew-body">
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

  const logPanel = <section className="panel log-panel" id="logPanel">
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

  const header = <div className="panel-h">
    <h2>{c.title} <span>{c.suffix}</span></h2>
    <div className="crew-live"><i />{c.live}</div>
  </div>

  if (mode === 'sq') {
    return (
      <section className={`panel crew${showLog ? ' show-log' : ''}`} id="crew">
        {header}
        {crewBody}
        {logPanel}
      </section>
    )
  }

  const resolveCrewText = (key: string): string => {
    if (key === 'oxWorkbench.crew.tabCrew') return c.tabCrew
    if (key === 'oxWorkbench.crew.tabLog') return c.tabLog
    if (key === 'oxWorkbench.crew.title') return c.title
    return key
  }

  return (
    <section className={`panel crew${showLog ? ' show-log' : ''}`} id="crew">
      {header}
      <Tabs
        items={[
          { value: 'crew', labelKey: 'oxWorkbench.crew.tabCrew' },
          { value: 'log', labelKey: 'oxWorkbench.crew.tabLog' }
        ]}
        value={view}
        onChange={(value) => setView(value === 'log' ? 'log' : 'crew')}
        ariaLabelKey="oxWorkbench.crew.title"
        resolveText={resolveCrewText}
        panels={{ crew: crewBody, log: logPanel }}
      />
    </section>
  )
}
