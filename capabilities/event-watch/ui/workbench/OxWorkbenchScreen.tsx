import { useLayoutEffect, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react'

import { EVENT_WATCH_AGENT_AVATAR_URL } from '../agentAvatar'
import heroUrl from './assets/ox-hero.png'
import { OxWorkbenchClock } from './OxWorkbenchClock'
import { OxWorkbenchCrew } from './OxWorkbenchCrew'
import { OxWorkbenchEventDrawer } from './OxWorkbenchEventDrawer'
import { OxWorkbenchStageCanvas } from './OxWorkbenchStageCanvas'
import { OxWorkbenchCalendarPanel, OxWorkbenchEventsPanel, OxWorkbenchQueuePanel } from './OxWorkbenchPanels'
import { useOxWorkbenchActive, useOxWorkbenchReducedMotion } from './oxWorkbenchMotion'
import { queueRowsOf } from './oxWorkbenchModel'
import { intelligenceReminderClient } from '../read/intelligenceReminderClient'
import { useOxWorkbenchLive } from './useOxWorkbenchLive'
import { useOxWorkbenchText } from './oxWorkbenchTextRuntime'

import './oxWorkbench.css'
import './oxWorkbenchClock.css'
import '../economic-calendar/economicCalendar.css'

type Mode = 'land' | 'sq' | 'port'
type Fit = Readonly<{ mode: Mode; dw: number; dh: number; s: number; w: number; h: number }>

function fitOf(width: number, height: number): Fit {
  const land = width / height >= 1.25 && width >= 1100
  const sq = !land && width / height >= 0.8
  const mode: Mode = land ? 'land' : sq ? 'sq' : 'port'
  let dw = land ? 1728 : (sq ? 1440 : 1080)
  const dh = land ? 1080 : (sq ? 1420 : 1895)
  let s = Math.min(width / dw, height / dh)
  if (land) {
    s = height / dh
    if (width / s < 1728) { s = width / 1728; dw = 1728 } else { dw = width / s }
  }
  return { mode, dw, dh, s, w: width, h: height }
}

/** 丑牛 · 事件工作台（页签页与殿里 full 抽屉共用同一份内容）。 */
export function OxWorkbenchScreen(props: Readonly<{ onOpenClock?: () => void }>): ReactElement {
  const t = useOxWorkbenchText()
  const live = useOxWorkbenchLive()
  const active = useOxWorkbenchActive()
  const reducedMotion = useOxWorkbenchReducedMotion()
  const animate = active && !reducedMotion
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [fit, setFit] = useState<Fit | undefined>(undefined)
  const [statusIndex, setStatusIndex] = useState(0)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const triggerRef = useRef<HTMLElement | null>(null)
  const [enabled, setEnabled] = useState<boolean | undefined>(undefined)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let live = true
    void intelligenceReminderClient.read().then((view) => { if (live) setEnabled(view.enabled) }).catch(() => { if (live) setEnabled(false) })
    return () => { live = false }
  }, [])

  const toggleEnabled = (next: boolean): void => {
    if (saving || enabled === undefined) return
    const previous = enabled
    setSaving(true)
    setEnabled(next)
    void intelligenceReminderClient.write({ enabled: next }).then((outcome) => {
      if (outcome.state === 'saved') setEnabled(outcome.settings.enabled)
      else if (outcome.reason === 'write-failed') setEnabled(outcome.settings.enabled)
      else setEnabled(previous)
    }).catch(() => { setEnabled(previous) }).finally(() => { setSaving(false) })
  }

  useLayoutEffect(() => {
    const host = hostRef.current
    if (host === null) return undefined
    const measure = (): void => {
      const w = Math.max(1, host.clientWidth)
      const h = Math.max(1, host.clientHeight)
      setFit(fitOf(w, h))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    return () => { observer.disconnect() }
  }, [])

  useEffect(() => {
    if (!animate) return undefined
    const timer = setInterval(() => { setStatusIndex((i) => (i + 1) % t.stage.status.length) }, 4200)
    return () => { clearInterval(timer) }
  }, [animate, t.stage.status.length])

  const mode = fit?.mode ?? 'sq'
  const vars = {
    '--dw': `${fit?.dw ?? 1440}px`,
    '--dh': `${fit?.dh ?? 1420}px`,
    '--s': String(fit?.s ?? 1)
  } as CSSProperties
  const appStyle: CSSProperties = fit === undefined ? {} : {
    left: `${Math.max(0, (fit.w - fit.dw * fit.s) / 2)}px`,
    top: `${Math.max(0, (fit.h - fit.dh * fit.s) / 2)}px`
  }

  const queueRows = useMemo(() => queueRowsOf(live.events, live.asOf, live.timeZone, t), [live.events, live.asOf, live.timeZone, t])
  const openEvent = (trigger?: HTMLElement | null): void => {
    triggerRef.current = trigger ?? null
    setDrawerOpen(true)
  }

  return (
    <div
      ref={hostRef}
      className={`ox-workbench ox-wb-${mode}${active ? '' : ' ox-wb-paused'}`}
      data-mode={mode}
      data-paused={active ? 'false' : 'true'}
      style={vars}
    >
      <div className="app" style={appStyle}>
        <header className="top">
          <div className="brand">
            <img className="mark" src={EVENT_WATCH_AGENT_AVATAR_URL} alt={t.stage.name} />
            <div className="brand-txt">
              <h1>{t.brand.title} <em>{t.brand.em}</em></h1>
              <div className="sub">{t.brand.sub}</div>
            </div>
          </div>
          <div className="top-right">
            <div className="ox-wb-seg" role="group" aria-label={t.top.toggle}>
              <button type="button" className={enabled === true ? 'on' : ''} aria-pressed={enabled === true} disabled={enabled === undefined || saving} onClick={() => toggleEnabled(true)}>{t.top.toggle}</button>
              <button type="button" className={enabled === false ? 'on' : ''} aria-pressed={enabled === false} disabled={enabled === undefined || saving} onClick={() => toggleEnabled(false)}>{t.top.disable}</button>
            </div>
            <div className="last-act">{t.top.lastAction} <b>{t.top.lastTime}</b></div>
          </div>
        </header>
        <main className="main">
          <aside className="stage-panel" id="stage">
            <OxWorkbenchStageCanvas animate={animate} reducedMotion={reducedMotion} />
            <div className="scene">
              <img className="hero" src={heroUrl} alt={t.stage.name} />
              <div className="scene-fade" />
              <div className="holo" aria-hidden="true">
                <i className="ring r1" /><i className="ring r2" /><i className="ring r3" /><i className="sweep" /><i className="beam" />
              </div>
              <div className="scene-id">
                <div className="scene-id-name">{t.stage.name}</div>
                <div className="scene-id-duty">{t.stage.duty}</div>
              </div>
              <div className="scene-tag"><span className="dot" />{t.stage.tag}</div>
            </div>
            <div className="ox-status"><span className="dot" /><span className="who-mini">{t.clock.name}</span><span id="oxStatus">{t.stage.status[statusIndex]}</span></div>
          </aside>
          <OxWorkbenchCrew animate={animate} reducedMotion={reducedMotion} />
          <OxWorkbenchClock text={t.clock} {...(props.onOpenClock === undefined ? {} : { onOpen: props.onOpenClock })} />
          <OxWorkbenchQueuePanel rows={queueRows} state={live.state} onOpen={() => openEvent()} />
          <OxWorkbenchCalendarPanel
            month={live.month}
            selectedDay={live.selectedDay}
            today={live.today}
            events={live.events}
            onSelectDay={live.selectDay}
            onPrev={live.prevMonth}
            onNext={live.nextMonth}
            onThisMonth={live.thisMonth}
            onRefresh={live.refresh}
          />
          <OxWorkbenchEventsPanel day={live.selectedDay} events={live.events} state={live.state} timeZone={live.timeZone} unmapped={live.unmapped} onOpen={(e) => openEvent(e)} />
        </main>
      </div>
      {drawerOpen ? <OxWorkbenchEventDrawer onClose={() => setDrawerOpen(false)} returnFocusTo={() => triggerRef.current} /> : null}
    </div>
  )
}
